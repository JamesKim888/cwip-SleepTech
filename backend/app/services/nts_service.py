"""국세청 사업자등록정보 진위확인 및 상태조회 서비스 (api.odcloud.kr) 연동 모듈."""

from __future__ import annotations

from datetime import datetime, timezone
import re
import urllib.parse
from typing import Any

import httpx

from app.core.config import get_settings
from app.models.entities import Company
from app.services.scoring_service import compute_global_fit_score

NTS_STATUS_API = "https://api.odcloud.kr/api/nts-businessman/v1/status"


def normalize_brn_digits(brn: str | None) -> str:
    digits = re.sub(r"\D", "", str(brn or ""))
    return digits if len(digits) == 10 else ""


def check_business_status_batch(brns: list[str]) -> tuple[dict[str, dict[str, Any]], str | None]:
    """사업자등록번호 목록(10자리 숫자)을 100건씩 청크 분할해 국세청 계속/휴업/폐업 상태를 일괄 조회."""
    settings = get_settings()
    key = (settings.nts_businessman_api_key or "").strip()
    if not key:
        return {}, "NTS_BUSINESSMAN_API_KEY가 설정되지 않았습니다."

    unique_digits: list[str] = []
    seen: set[str] = set()
    for raw in brns:
        d = normalize_brn_digits(raw)
        if d and d not in seen:
            seen.add(d)
            unique_digits.append(d)

    if not unique_digits:
        return {}, None

    encoded_key = urllib.parse.quote(key, safe="")
    url = f"{NTS_STATUS_API}?serviceKey={encoded_key}"
    results: dict[str, dict[str, Any]] = {}

    for i in range(0, len(unique_digits), 100):
        chunk = unique_digits[i : i + 100]
        try:
            resp = httpx.post(url, json={"b_no": chunk}, timeout=15.0)
            if resp.status_code != 200:
                return results, f"국세청 API HTTP {resp.status_code}: {resp.text[:200]}"
            body = resp.json()
        except Exception as exc:
            return results, f"국세청 API 호출 오류: {exc}"

        if body.get("status_code") != "OK":
            return results, f"국세청 API 오류: {body}"

        for row in body.get("data") or []:
            b_no = str(row.get("b_no", "")).strip()
            code = str(row.get("b_stt_cd", "")).strip()
            b_stt = str(row.get("b_stt", "")).strip()
            tax_type = str(row.get("tax_type", "")).strip()
            end_dt = str(row.get("end_dt", "")).strip()
            if code == "01":
                cat = "ACTIVE"
            elif code == "02":
                cat = "SUSPENDED"
            elif code == "03":
                cat = "CLOSED"
            else:
                cat = "UNREGISTERED"

            results[b_no] = {
                "b_no": b_no,
                "b_stt": b_stt or ("국세청 미등록" if cat == "UNREGISTERED" else ""),
                "b_stt_cd": code,
                "tax_type": tax_type,
                "end_dt": end_dt,
                "status_category": cat,
            }

    return results, None


def apply_nts_status_to_company(company: Company, item: dict[str, Any]) -> str:
    """국세청 조회 결과를 Company 레코드에 반영하고 상태 카테고리(ACTIVE|SUSPENDED|CLOSED|UNREGISTERED)를 반환."""
    cat = item.get("status_category", "UNREGISTERED")
    b_stt = item.get("b_stt", "")
    tax_type = item.get("tax_type", "")
    end_dt = item.get("end_dt", "")
    today = datetime.now().strftime("%Y-%m-%d")
    company.tax_status = b_stt or ("국세청 미등록" if cat == "UNREGISTERED" else "")
    company.tax_type = tax_type or ""
    company.nts_checked_at = datetime.now(timezone.utc)

    chk = dict(company.evidence_checklist or {})
    if cat == "ACTIVE":
        chk["active_business_status"] = True
        note_line = f"[국세청 상태조회 {today}] {b_stt} ({tax_type})"
    elif cat in ("SUSPENDED", "CLOSED"):
        chk["active_business_status"] = False
        company.activity_status = "INACTIVE"
        company.verify_status = "VERIFIED"
        date_txt = f"{end_dt[:4]}-{end_dt[4:6]}-{end_dt[6:8]}" if len(end_dt) == 8 else (end_dt or "일자미상")
        company.exclusion_reason = f"국세청 {b_stt} 확인 ({date_txt})"
        note_line = f"[국세청 상태조회 {today}] {b_stt} (폐업/휴업일: {date_txt})"
    else:
        note_line = f"[국세청 상태조회 {today}] 미등록 사업자번호 ({tax_type or '번호 재확인 필요'})"

    company.evidence_checklist = chk

    # 기존 [국세청 상태조회 ...] 라인이 있으면 최신 결과로 교체
    prev_lines = [
        ln for ln in (company.activity_evidence_note or "").splitlines()
        if not ln.strip().startswith("[국세청 상태조회")
    ]
    company.activity_evidence_note = "\n".join([note_line, *prev_lines]).strip()
    company.global_fit_score = compute_global_fit_score(company)
    return cat
