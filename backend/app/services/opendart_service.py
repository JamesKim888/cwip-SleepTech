"""금융감독원 OpenDART 전자공시 API 연동 모듈 (기업개황 + 최근 매출액 자동 보강).

- corpCode.xml ZIP을 1회 내려받아 로컬 캐시(.cache/opendart_corp_codes.json, 7일 유효)에 보관
- 정규화 기업명/사업자등록번호 매칭으로 대표자, 사업자등록번호, 본사주소, 홈페이지, 전화번호, 설립연도, 최근 매출액 자동 최신화
"""

from __future__ import annotations

from datetime import datetime
import html
from io import BytesIO
import json
from pathlib import Path
import re
import threading
import time
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

import httpx

from app.core.config import get_settings
from app.models.entities import Company
from app.services.master_import_service import merge_discovery_sources, normalize_company_name, parse_region
from app.services.public_data_service import (
    merge_financial_history,
    sync_company_latest_metrics_from_history,
)
from app.services.scoring_service import compute_global_fit_score

OPENDART_BASE = "https://opendart.fss.or.kr/api"
_CACHE_DIR = Path(__file__).resolve().parents[2] / ".cache"
_CORP_CACHE_FILE = _CACHE_DIR / "opendart_corp_codes.json"
_CACHE_TTL_SECONDS = 7 * 86400

_cache_lock = threading.Lock()
_mem_corp_index: dict[str, dict[str, str]] | None = None


def _format_brn(raw: str | None) -> str | None:
    d = re.sub(r"\D", "", str(raw or ""))
    if len(d) == 10:
        return f"{d[:3]}-{d[3:5]}-{d[5:]}"
    return None


def _normalize_url(raw: str | None) -> str:
    s = (raw or "").strip()
    if not s or s in ("-", "없음"):
        return ""
    if not s.startswith(("http://", "https://")):
        s = f"https://{s}"
    return s


def _load_corp_code_index(api_key: str) -> tuple[dict[str, dict[str, str]], str | None]:
    """OpenDART 전체 법인 고유번호(corpCode.xml) 인덱스 반환 (메모리 + 7일 디스크 캐시)."""
    global _mem_corp_index
    with _cache_lock:
        if _mem_corp_index is not None:
            return _mem_corp_index, None

        if _CORP_CACHE_FILE.is_file():
            age = time.time() - _CORP_CACHE_FILE.stat().st_mtime
            if age < _CACHE_TTL_SECONDS:
                try:
                    data = json.loads(_CORP_CACHE_FILE.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and len(data) > 1000:
                        _mem_corp_index = data
                        return _mem_corp_index, None
                except Exception:
                    pass

        try:
            resp = httpx.get(
                f"{OPENDART_BASE}/corpCode.xml",
                params={"crtfc_key": api_key},
                timeout=30.0,
            )
            if resp.status_code != 200:
                return {}, f"OpenDART corpCode.xml HTTP {resp.status_code}"
            with zipfile.ZipFile(BytesIO(resp.content)) as zf:
                xml_name = zf.namelist()[0]
                xml_bytes = zf.read(xml_name)
            root = ET.fromstring(xml_bytes)
        except Exception as exc:
            return {}, f"OpenDART 고유번호 목록 다운로드 실패: {exc}"

        index: dict[str, dict[str, str]] = {}
        for item in root.findall("list"):
            code = (item.findtext("corp_code") or "").strip()
            name = (item.findtext("corp_name") or "").strip()
            stock_code = (item.findtext("stock_code") or "").strip()
            if not code or not name:
                continue
            norm = normalize_company_name(name)
            if not norm:
                continue
            # 상장사(stock_code 존재)를 비상장 동명 법인보다 우선
            prev = index.get(norm)
            if prev is None or (stock_code and not prev.get("stock_code")):
                index[norm] = {
                    "corp_code": code,
                    "corp_name": name,
                    "stock_code": stock_code,
                }

        try:
            _CACHE_DIR.mkdir(parents=True, exist_ok=True)
            _CORP_CACHE_FILE.write_text(json.dumps(index, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

        _mem_corp_index = index
        return _mem_corp_index, None


def fetch_opendart_company_info(company_name: str) -> dict[str, Any]:
    """OpenDART 기업개황(company.json) 및 최근 연도 매출액(fnlttSinglAcnt.json) 실시간 조회."""
    settings = get_settings()
    api_key = settings.effective_opendart_key
    if not api_key:
        return {"success": False, "found": False, "error": "OPENDART_API_KEY가 설정되지 않았습니다."}

    index, err = _load_corp_code_index(api_key)
    if err:
        return {"success": False, "found": False, "error": err}

    norm = normalize_company_name(company_name)
    entry = index.get(norm)
    if not entry:
        return {
            "success": True,
            "found": False,
            "error": None,
            "message": f"OpenDART 공시대상 법인 목록에 '{company_name}'이(가) 없습니다. (비외감 중소·스타트업일 수 있음)",
        }

    corp_code = entry["corp_code"]
    try:
        r = httpx.get(
            f"{OPENDART_BASE}/company.json",
            params={"crtfc_key": api_key, "corp_code": corp_code},
            timeout=15.0,
        )
        data = r.json()
    except Exception as exc:
        return {"success": False, "found": False, "error": f"OpenDART 기업개황 조회 오류: {exc}"}

    if data.get("status") != "000":
        return {
            "success": False,
            "found": False,
            "error": f"OpenDART 오류({data.get('status')}): {data.get('message')}",
        }

    # 최근 사업보고서 3개년 매출액·영업이익 조회 (당기/전기/전전기) + 연도별 직원수(empSttus)
    revenue_krw_million: int | None = None
    revenue_year = ""
    employee_count: int | None = None
    fin_by_year: dict[int, dict[str, Any]] = {}
    curr_year = datetime.now().year

    def _parse_amount_million(val: Any) -> int | None:
        raw_amt = re.sub(r"[^0-9\-]", "", str(val or ""))
        if raw_amt and raw_amt != "-":
            return round(int(raw_amt) / 1_000_000)
        return None

    def _year_from_dt(dt_str: Any, fallback_year: int) -> int:
        m = re.search(r"(20\d{2})", str(dt_str or ""))
        return int(m.group(1)) if m else fallback_year

    for bsns_year in (curr_year - 1, curr_year - 2):
        try:
            fr = httpx.get(
                f"{OPENDART_BASE}/fnlttSinglAcnt.json",
                params={
                    "crtfc_key": api_key,
                    "corp_code": corp_code,
                    "bsns_year": str(bsns_year),
                    "reprt_code": "11011",
                },
                timeout=12.0,
            )
            fdata = fr.json()
            if fdata.get("status") == "000":
                rows = fdata.get("list") or []
                has_cfs = any(x.get("fs_div") == "CFS" for x in rows)
                preferred_rows = [x for x in rows if x.get("fs_div") == "CFS"] if has_cfs else rows

                rev_row = next(
                    (x for x in preferred_rows if "매출액" in str(x.get("account_nm", "")) or "영업수익" in str(x.get("account_nm", ""))),
                    None,
                )
                op_row = next(
                    (x for x in preferred_rows if "영업이익" in str(x.get("account_nm", ""))),
                    None,
                )

                periods = [
                    ("thstrm_amount", "thstrm_dt", bsns_year),
                    ("frmtrm_amount", "frmtrm_dt", bsns_year - 1),
                    ("bfefrmtrm_amount", "bfefrmtrm_dt", bsns_year - 2),
                ]
                for amt_key, dt_key, fb_year in periods:
                    rev_m = _parse_amount_million(rev_row.get(amt_key)) if rev_row else None
                    op_m = _parse_amount_million(op_row.get(amt_key)) if op_row else None
                    if rev_m is None and op_m is None:
                        continue
                    dt_val = (rev_row or op_row or {}).get(dt_key)
                    y = _year_from_dt(dt_val, fb_year)
                    entry_y = fin_by_year.setdefault(
                        y,
                        {
                            "year": y,
                            "revenue_krw_million": None,
                            "operating_profit_krw_million": None,
                            "employee_count": None,
                            "source": "OpenDART",
                        },
                    )
                    if rev_m is not None:
                        entry_y["revenue_krw_million"] = rev_m
                    if op_m is not None:
                        entry_y["operating_profit_krw_million"] = op_m

                if fin_by_year:
                    latest_y = max(fin_by_year.keys())
                    revenue_krw_million = fin_by_year[latest_y].get("revenue_krw_million")
                    revenue_year = str(latest_y)
                    break
        except Exception:
            continue

    # 연도별 직원 현황 조회 (상장사 및 사업보고서 제출 법인 대상, 최근 3개년)
    target_emp_years = sorted(fin_by_year.keys(), reverse=True)[:3] if fin_by_year else [curr_year - 1, curr_year - 2]
    if entry.get("stock_code") or fin_by_year:
        for ey in target_emp_years:
            try:
                er = httpx.get(
                    f"{OPENDART_BASE}/empSttus.json",
                    params={
                        "crtfc_key": api_key,
                        "corp_code": corp_code,
                        "bsns_year": str(ey),
                        "reprt_code": "11011",
                    },
                    timeout=10.0,
                )
                edata = er.json()
                if edata.get("status") == "000":
                    total_emp = 0
                    for erow in edata.get("list") or []:
                        sm = re.sub(r"[^0-9]", "", str(erow.get("sm") or ""))
                        if sm.isdigit():
                            total_emp += int(sm)
                    if total_emp > 0:
                        entry_y = fin_by_year.setdefault(
                            ey,
                            {
                                "year": ey,
                                "revenue_krw_million": None,
                                "operating_profit_krw_million": None,
                                "employee_count": None,
                                "source": "OpenDART",
                            },
                        )
                        entry_y["employee_count"] = total_emp
                        if employee_count is None:
                            employee_count = total_emp
            except Exception:
                continue

    financial_history = [fin_by_year[y] for y in sorted(fin_by_year.keys())]

    def _clean(val: Any) -> str:
        s = html.unescape(str(val or "")).replace("\xa0", " ")
        return re.sub(r"\s+", " ", s).strip()

    corp_cls_map = {"Y": "유가증권(KOSPI)", "K": "코스닥(KOSDAQ)", "N": "코넥스(KONEX)", "E": "외감·기타법인"}
    dart_url = f"https://dart.fss.or.kr/dsab007/main.do?option=corp&textCrpNm={urllib.parse.quote(entry['corp_name'])}"

    return {
        "success": True,
        "found": True,
        "error": None,
        "corp_code": corp_code,
        "corp_name": _clean(data.get("corp_name") or entry["corp_name"]),
        "corp_cls": corp_cls_map.get(data.get("corp_cls", ""), data.get("corp_cls", "")),
        "stock_code": _clean(data.get("stock_code")),
        "ceo_nm": _clean(data.get("ceo_nm")),
        "bizr_no": _format_brn(data.get("bizr_no")),
        "adres": _clean(data.get("adres")),
        "hm_url": _normalize_url(data.get("hm_url")),
        "phn_no": _clean(data.get("phn_no")),
        "est_dt": _clean(data.get("est_dt")),
        "revenue_krw_million": revenue_krw_million,
        "revenue_year": revenue_year,
        "employee_count": employee_count,
        "financial_history": financial_history,
        "dart_url": dart_url,
    }


def apply_opendart_to_company(company: Company, info: dict[str, Any], db: Any = None) -> dict[str, Any]:
    """OpenDART 조회 결과를 Company 레코드에 최신화 반영.

    동일 사업자등록번호가 다른 기업에 이미 등록된 경우 UNIQUE 충돌을 방지하고
    duplicate_company 정보를 반환해 관리자가 중복 기업을 정리할 수 있도록 안내합니다.
    """
    if not info.get("found"):
        return {"applied": False, "duplicate_company": None}

    def _clean(val: Any) -> str:
        s = html.unescape(str(val or "")).replace("\xa0", " ")
        return re.sub(r"\s+", " ", s).strip()

    duplicate_company: dict[str, Any] | None = None
    ceo_nm = _clean(info.get("ceo_nm"))
    adres = _clean(info.get("adres"))
    phn_no = _clean(info.get("phn_no"))
    bizr_no = _clean(info.get("bizr_no"))

    if ceo_nm:
        company.ceo_name = ceo_nm
    if bizr_no and not company.business_reg_no:
        dup = None
        if db is not None:
            q = db.query(Company).filter(Company.business_reg_no == bizr_no)
            if company.id is not None:
                q = q.filter(Company.id != company.id)
            dup = q.first()
        if dup is not None:
            duplicate_company = {"id": dup.id, "name": dup.name, "brn": bizr_no}
        else:
            company.business_reg_no = bizr_no
    if adres:
        company.address = adres
        sido, sigungu, _ = parse_region(adres)
        if sido and sido != "미확인":
            company.region_sido = sido
            if sigungu:
                company.region_sigungu = sigungu
    if info.get("hm_url") and not company.website:
        company.website = info["hm_url"]
    if phn_no and not company.company_phone:
        company.company_phone = phn_no
    if info.get("corp_cls"):
        company.corp_cls = str(info["corp_cls"]).strip()
    if info.get("est_dt") and len(info["est_dt"]) >= 4 and info["est_dt"][:4].isdigit():
        company.founded_year = int(info["est_dt"][:4])
    if info.get("financial_history"):
        company.financial_history = merge_financial_history(
            company.financial_history,
            info["financial_history"],
        )
        sync_company_latest_metrics_from_history(company)
    if info.get("employee_count") is not None:
        company.employee_count = int(info["employee_count"])
    if info.get("revenue_krw_million") is not None:
        company.revenue_krw_million = info["revenue_krw_million"]
        rev_eok = round(info["revenue_krw_million"] / 100, 1)
        company.domestic_revenue_note = f"OpenDART {info.get('revenue_year', '')}년 공시 매출액 약 {rev_eok:,}억 원"

    # 상장사·외감법인 규모 보정
    if info.get("corp_cls") in ("유가증권(KOSPI)", "코스닥(KOSDAQ)") and company.company_size == "STARTUP":
        company.company_size = "MID"

    company.discovery_sources = merge_discovery_sources(
        company.discovery_sources or [],
        [
            {
                "channel": "공시(DART)",
                "label": f"OpenDART 전자공시 ({info.get('corp_cls', '공시법인')})",
                "url": info.get("dart_url", ""),
                "note": f"고유번호 {info.get('corp_code', '')}",
            }
        ],
    )

    today = datetime.now().strftime("%Y-%m-%d")
    rev_txt = f", {info['revenue_year']}년 매출 약 {round(info['revenue_krw_million']/100, 1):,}억" if info.get("revenue_krw_million") is not None else ""
    dup_txt = f" [중복주의: {duplicate_company['name']}(#{duplicate_company['id']})와 사업자번호 {duplicate_company['brn']} 동일]" if duplicate_company else ""
    note_line = f"[OpenDART 공시 {today}] {info.get('corp_cls', '')} · 대표 {ceo_nm or '-'}{rev_txt}{dup_txt}"
    prev_lines = [
        ln for ln in (company.activity_evidence_note or "").splitlines()
        if not ln.strip().startswith("[OpenDART 공시")
    ]
    company.activity_evidence_note = "\n".join([note_line, *prev_lines]).strip()
    company.global_fit_score = compute_global_fit_score(company)
    return {"applied": True, "duplicate_company": duplicate_company}
