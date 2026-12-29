"""공공데이터포털(data.go.kr) 기업정보·국민연금 가입자수·금융위 재무정보 및 홈페이지 전체주소 자동 추출 모듈.

지원 기능:
1. merge_financial_history(): 3개년 매출액·영업이익·인원 표 병합 및 최신값 동기화
2. sync_financials_from_survey_answers(): 설문 Q2-5(3개년 매출구간)·Q2-6(총인원/슬립테크 인원) 자동 반영
3. fetch_nps_workplace_info(): 국민연금 가입 사업장 내역 V2 (인원수 + 도로명 전체주소, data.go.kr 활용신청 시 자동 활성)
4. fetch_fsc_corp_info(): 금융위원회 기업기본정보/재무정보 V2 (비상장 외감법인 3개년 매출·인원·주소, 활용신청 시 자동 활성)
5. extract_address_from_homepage(): 기업 홈페이지 푸터/본문에서 한국 도로명·지번 전체주소 자동 추출
6. is_detailed_address(): 시/도명만 있는 불완전 주소 vs 상세 전체주소 판별
"""

from __future__ import annotations

from datetime import datetime
import html
import re
from typing import Any

from bs4 import BeautifulSoup
import httpx

from app.core.config import get_settings
from app.models.entities import Company
from app.services.master_import_service import normalize_company_name, parse_region

NPS_V2_SEARCH_URL = "https://apis.data.go.kr/B552015/NpsBplcInfoInqireServiceV2/getBassInfoSearchV2"
NPS_V2_DETAIL_URL = "https://apis.data.go.kr/B552015/NpsBplcInfoInqireServiceV2/getDetailInfoSearchV2"
FSC_OUTLINE_V2_URL = "https://apis.data.go.kr/1160100/service/GetCorpBasicInfoService_V2/getCorpOutline_V2"
FSC_SUMM_FINA_V2_URL = "https://apis.data.go.kr/1160100/service/GetFinaStatInfoService_V2/getSummFinaStat_V2"

SIDO_PATTERN = (
    r"(?:서울특별시|서울시|서울|부산광역시|부산시|부산|대구광역시|대구시|대구|"
    r"인천광역시|인천시|인천|광주광역시|광주시|광주|대전광역시|대전시|대전|"
    r"울산광역시|울산시|울산|세종특별자치시|세종시|세종|"
    r"경기도|경기|강원특별자치도|강원도|강원|충청북도|충북|충청남도|충남|"
    r"전북특별자치도|전라북도|전북|전라남도|전남|경상북도|경북|경상남도|경남|"
    r"제주특별자치도|제주도|제주)"
)

ADDRESS_REGEX = re.compile(
    rf"({SIDO_PATTERN}\s+"
    r"(?:[가-힣]{1,6}(?:시|군|구)\s+){1,2}"
    r"[가-힣0-9·\-]{1,20}(?:대로|로|길|읍|면|동|리|가)\s*"
    r"[0-9가-힣\-\s,()]{1,45})"
)

ADDR_STOP_REGEX = re.compile(
    r"(?:\bTEL\b|\bFAX\b|\bE-?mail\b|\bCopyright\b|전화|팩스|대표이사|대표자|사업자등록번호|사업자번호|통신판매|고객센터|이메일|개인정보|\||｜|©)",
    re.IGNORECASE,
)


def is_detailed_address(address: str | None) -> bool:
    """시/도명만 들어 있는 주소가 아니라 시군구·도로명/번지가 포함된 실제 전체주소인지 판별."""
    s = (address or "").strip()
    if len(s) < 10:
        return False
    # 시/도 + 공백 + 세부 토큰(구/군/시/로/길/동/읍/면 등) 존재 여부
    return bool(re.search(r"(?:시|군|구|읍|면|동|로|길)\s*[가-힣0-9]", s)) and (" " in s)


def merge_financial_history(
    existing: list[dict[str, Any]] | None,
    incoming: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    """연도별 재무·인원 레코드를 year 기준으로 병합(기존 값 보존, 신규 유효값 보강)."""
    by_year: dict[int, dict[str, Any]] = {}

    def _upsert(row: dict[str, Any], overwrite_numeric: bool) -> None:
        raw_y = row.get("year")
        try:
            y = int(str(raw_y).strip()[:4])
        except Exception:
            return
        if y < 2000 or y > 2035:
            return

        cur = by_year.get(y) or {
            "year": y,
            "revenue_krw_million": None,
            "operating_profit_krw_million": None,
            "revenue_range": "",
            "employee_count": None,
            "sleeptech_employee_count": None,
            "source": "",
        }
        for num_key in ("revenue_krw_million", "operating_profit_krw_million", "employee_count", "sleeptech_employee_count"):
            val = row.get(num_key)
            if val is not None and str(val).strip() != "":
                try:
                    ival = int(round(float(str(val).replace(",", "").strip())))
                except Exception:
                    continue
                if overwrite_numeric or cur.get(num_key) is None:
                    cur[num_key] = ival

        for str_key in ("revenue_range", "source"):
            val = str(row.get(str_key) or "").strip()
            if val:
                if str_key == "source" and cur.get("source") and val not in cur["source"]:
                    parts = [p.strip() for p in cur["source"].split("/") if p.strip()]
                    if val not in parts:
                        parts.append(val)
                    cur["source"] = " / ".join(parts[:3])
                elif overwrite_numeric or not cur.get(str_key):
                    cur[str_key] = val

        by_year[y] = cur

    for r in existing or []:
        if isinstance(r, dict):
            _upsert(r, overwrite_numeric=True)
    for r in incoming or []:
        if isinstance(r, dict):
            _upsert(r, overwrite_numeric=True)

    return [by_year[y] for y in sorted(by_year.keys())]


def sync_company_latest_metrics_from_history(company: Company) -> None:
    """financial_history의 최신 연도 수치로 company.revenue_krw_million / employee_count / sleeptech_employee_count 동기화."""
    hist = sorted(
        [r for r in (company.financial_history or []) if isinstance(r, dict) and r.get("year")],
        key=lambda x: int(x["year"]),
        reverse=True,
    )
    for row in hist:
        if row.get("revenue_krw_million") is not None:
            company.revenue_krw_million = int(row["revenue_krw_million"])
            break
    for row in hist:
        if row.get("employee_count") is not None:
            company.employee_count = int(row["employee_count"])
            break
    for row in hist:
        if row.get("sleeptech_employee_count") is not None:
            company.sleeptech_employee_count = int(row["sleeptech_employee_count"])
            break


def _parse_staff_range_midpoint(label: str | None) -> int | None:
    s = (label or "").strip()
    if not s:
        return None
    mapping = {
        "10명 이하": 10,
        "11명~30명": 20,
        "31명~50명": 40,
        "51명~100명": 75,
        "101명~300명": 200,
        "301명~499명": 400,
        "500명 이상": 500,
    }
    return mapping.get(s)


def sync_financials_from_survey_answers(company: Company, answers: dict[str, Any]) -> bool:
    """설문 Q2-5(3개년 매출액 구간) 및 Q2-6(총 인원·슬립테크 종사 인원)을 financial_history에 반영."""
    rev_grid = answers.get("q1_4_revenue_grid") or {}
    staff_grid = answers.get("q1_5_staff_grid") or {}
    if not isinstance(rev_grid, dict) and not isinstance(staff_grid, dict):
        return False

    incoming: list[dict[str, Any]] = []
    if isinstance(rev_grid, dict):
        for row_label, range_val in rev_grid.items():
            if not range_val:
                continue
            m = re.search(r"(20\d{2})", str(row_label))
            if not m:
                continue
            y = int(m.group(1))
            incoming.append({
                "year": y,
                "revenue_range": str(range_val).strip(),
                "source": "설문응답",
            })

    total_staff = _parse_staff_range_midpoint(staff_grid.get("총 인원")) if isinstance(staff_grid, dict) else None
    sleep_staff = _parse_staff_range_midpoint(staff_grid.get("슬립테크 종사 인원")) if isinstance(staff_grid, dict) else None
    if total_staff is not None or sleep_staff is not None:
        curr_year = datetime.now().year - 1
        target_row = next((r for r in incoming if r["year"] == curr_year), None)
        if target_row is None:
            target_row = {"year": curr_year, "source": "설문응답"}
            incoming.append(target_row)
        if total_staff is not None and company.employee_count is None:
            target_row["employee_count"] = total_staff
        if sleep_staff is not None:
            target_row["sleeptech_employee_count"] = sleep_staff
            company.sleeptech_employee_count = sleep_staff

    if not incoming:
        return False

    company.financial_history = merge_financial_history(company.financial_history, incoming)
    sync_company_latest_metrics_from_history(company)
    return True


def _clean_extracted_address(raw: str) -> str:
    s = html.unescape(raw or "").replace("\xa0", " ")
    s = re.sub(r"\s+", " ", s).strip()
    m = ADDR_STOP_REGEX.search(s)
    if m:
        s = s[: m.start()].strip()
    # 꼬리 특수문자·열린괄호 정리
    s = s.rstrip(" ,./;:-·•")
    if s.count("(") > s.count(")"):
        s = s.rsplit("(", 1)[0].strip()
    return s[:160].strip()


def extract_address_from_homepage(website: str | None) -> dict[str, Any]:
    """기업 홈페이지 하단(Footer) 및 본문에서 한국 도로명·지번 전체주소를 자동 추출."""
    url = (website or "").strip()
    if not url:
        return {"found": False, "address": "", "error": "홈페이지 미등록"}
    if not url.startswith(("http://", "https://")):
        url = f"https://{url}"

    try:
        resp = httpx.get(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
                ),
                "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.6",
            },
            follow_redirects=True,
            timeout=8.0,
        )
        if resp.status_code >= 400:
            return {"found": False, "address": "", "error": f"HTTP {resp.status_code}"}
        soup = BeautifulSoup(resp.text[:250000], "html.parser")
        for tag in soup(["script", "style", "noscript", "svg"]):
            tag.decompose()

        # 1순위: footer 영역 텍스트에서 우선 탐색
        candidates_text: list[str] = []
        for footer in soup.find_all(["footer", "address"]):
            txt = footer.get_text(" ", strip=True)
            if txt:
                candidates_text.append(txt)
        full_txt = soup.get_text(" ", strip=True)
        if full_txt:
            candidates_text.append(full_txt[-4000:])
            candidates_text.append(full_txt[:4000])

        for chunk in candidates_text:
            for match in ADDRESS_REGEX.finditer(chunk):
                cleaned = _clean_extracted_address(match.group(1))
                if is_detailed_address(cleaned):
                    sido, sigungu, _ = parse_region(cleaned)
                    if sido and sido != "미확인":
                        return {
                            "found": True,
                            "address": cleaned,
                            "region_sido": sido,
                            "region_sigungu": sigungu,
                            "source": "홈페이지",
                        }
        return {"found": False, "address": "", "error": "홈페이지에서 도로명/지번 주소 미검출"}
    except Exception as exc:
        return {"found": False, "address": "", "error": str(exc)[:180]}


def fetch_nps_workplace_info(company_name: str, brn: str | None = None) -> dict[str, Any]:
    """공공데이터포털 국민연금 가입 사업장 내역 V2 조회 (인원수 + 도로명 전체주소).

    data.go.kr에서 '국민연금공단_국민연금 가입 사업장 내역' 활용신청 완료 시 자동 동작합니다.
    """
    key = get_settings().effective_data_go_kr_key
    if not key:
        return {"available": False, "found": False, "error": "DATA_GO_KR_API_KEY 미설정"}

    brn_digits = re.sub(r"\D", "", str(brn or ""))
    brn_prefix6 = brn_digits[:6] if len(brn_digits) >= 6 else ""

    def _query_nps(use_brn: bool) -> tuple[bool, list[dict[str, Any]], str]:
        params: dict[str, Any] = {
            "serviceKey": key,
            "wkplNm": company_name.strip(),
            "pageNo": 1,
            "numOfRows": 30,
            "dataType": "json",
        }
        if use_brn and brn_prefix6:
            params["bzowrRgstNo"] = brn_prefix6
        r = httpx.get(NPS_V2_SEARCH_URL, params=params, timeout=12.0)
        if r.status_code == 403 or "SERVICE_KEY_IS_NOT_REGISTERED_ERROR" in r.text:
            return False, [], "data.go.kr 국민연금 V2 활용신청 필요"
        if r.status_code != 200:
            return True, [], f"HTTP {r.status_code}"
        body = r.json()
        raw_items = (
            body.get("response", {}).get("body", {}).get("items", {}).get("item")
            if isinstance(body, dict)
            else None
        )
        if isinstance(raw_items, dict):
            raw_items = [raw_items]
        return True, raw_items or [], ""

    try:
        available, items, err = _query_nps(use_brn=bool(brn_prefix6))
        if not available:
            return {"available": False, "found": False, "error": err}
        if not items and brn_prefix6:
            available, items, err = _query_nps(use_brn=False)
            if not available:
                return {"available": False, "found": False, "error": err}
        if not items:
            return {"available": True, "found": False, "error": err}

        # 정상 등록 사업장(wkplJnngStcd == "1") 우선 + 최신 기준년월(dataCrtYm) + 기업명 정확일치 우선
        active_items = [x for x in items if str(x.get("wkplJnngStcd")) == "1"] or items
        norm_target = normalize_company_name(company_name)

        def _score_item(it: dict[str, Any]) -> tuple[int, int, int, str]:
            nm = str(it.get("wkplNm") or "")
            nm_clean = re.sub(r"[\u3000\s]+", " ", nm).strip()
            exact_nm = 1 if normalize_company_name(nm_clean) == norm_target else 0
            brn_match = 1 if (brn_prefix6 and str(it.get("bzowrRgstNo") or "").startswith(brn_prefix6)) else 0
            not_branch = 0 if any(k in nm_clean for k in ("지점", "공장", "일용", "영업소", "물류")) else 1
            ym = str(it.get("dataCrtYm") or "")
            return (brn_match, exact_nm, not_branch, ym)

        active_items.sort(key=_score_item, reverse=True)
        best = active_items[0]

        seq = best.get("seq")
        addr = str(best.get("wkplRoadNmDtlAddr") or best.get("wkplLotnoDtlAddr") or "").strip()
        jnngp_cnt: int | None = None
        data_ym = str(best.get("dataCrtYm") or "")

        if seq:
            dr = httpx.get(
                NPS_V2_DETAIL_URL,
                params={"serviceKey": key, "seq": seq, "dataType": "json"},
                timeout=12.0,
            )
            if dr.status_code == 200:
                dbody = dr.json()
                d_raw = dbody.get("response", {}).get("body", {}).get("items", {}).get("item")
                if isinstance(d_raw, list) and d_raw:
                    ditem = d_raw[0]
                elif isinstance(d_raw, dict):
                    ditem = d_raw
                else:
                    ditem = {}
                raw_cnt = str(ditem.get("jnngpCnt") or "").replace(",", "").strip()
                if raw_cnt.isdigit() and int(raw_cnt) > 0:
                    jnngp_cnt = int(raw_cnt)
                d_addr = str(ditem.get("wkplRoadNmDtlAddr") or ditem.get("wkplLotnoDtlAddr") or "").strip()
                if is_detailed_address(d_addr):
                    addr = d_addr

        year = int(data_ym[:4]) if len(data_ym) >= 4 and data_ym[:4].isdigit() else datetime.now().year
        return {
            "available": True,
            "found": True,
            "employee_count": jnngp_cnt,
            "year": year,
            "address": addr if is_detailed_address(addr) else "",
            "source": "국민연금",
        }
    except Exception as exc:
        return {"available": True, "found": False, "error": str(exc)[:180]}


def fetch_fsc_corp_info(company_name: str, brn: str | None = None) -> dict[str, Any]:
    """공공데이터포털 금융위원회 기업기본정보/요약재무제표 V2 조회 (비상장 외감법인 3개년 매출·영업이익·인원·주소).

    data.go.kr에서 '금융위원회_기업기본정보' / '금융위원회_기업 재무정보' 활용신청 완료 시 자동 동작합니다.
    """
    key = get_settings().effective_data_go_kr_key
    if not key:
        return {"available": False, "found": False, "error": "DATA_GO_KR_API_KEY 미설정"}

    try:
        r = httpx.get(
            FSC_OUTLINE_V2_URL,
            params={
                "serviceKey": key,
                "corpNm": company_name.strip(),
                "pageNo": 1,
                "numOfRows": 50,
                "resultType": "json",
            },
            timeout=12.0,
        )
        if r.status_code == 403 or "SERVICE_KEY_IS_NOT_REGISTERED_ERROR" in r.text:
            return {"available": False, "found": False, "error": "data.go.kr 금융위원회 기업기본정보 V2 활용신청 필요"}
        if r.status_code != 200:
            return {"available": True, "found": False, "error": f"HTTP {r.status_code}"}
        body = r.json()
        items = (
            body.get("response", {}).get("body", {}).get("items", {}).get("item")
            if isinstance(body, dict)
            else None
        )
        if isinstance(items, dict):
            items = [items]
        if not items:
            return {"available": True, "found": False, "error": ""}

        brn_digits = re.sub(r"\D", "", str(brn or ""))
        norm_target = normalize_company_name(company_name)
        best = None
        for it in items:
            it_brn = re.sub(r"\D", "", str(it.get("bzno") or ""))
            if brn_digits and it_brn == brn_digits:
                best = it
                break
        if best is None:
            for it in items:
                if normalize_company_name(str(it.get("corpNm") or "")) == norm_target:
                    best = it
                    break
        if best is None:
            return {"available": True, "found": False, "error": ""}

        crno = str(best.get("crno") or "").strip()
        addr = str(best.get("enpBsadr") or "").strip()
        detail_addr = str(best.get("enpDtadr") or "").strip()
        full_addr = f"{addr} {detail_addr}".strip() if detail_addr and detail_addr not in addr else addr
        emp_raw = str(best.get("enpEmpeCnt") or "").replace(",", "").strip()
        emp_cnt = int(emp_raw) if emp_raw.isdigit() and int(emp_raw) > 0 else None
        est_dt = str(best.get("enpEstbDt") or "").strip()

        fin_rows: list[dict[str, Any]] = []
        if crno:
            fr = httpx.get(
                FSC_SUMM_FINA_V2_URL,
                params={
                    "serviceKey": key,
                    "crno": crno,
                    "pageNo": 1,
                    "numOfRows": 40,
                    "resultType": "json",
                },
                timeout=12.0,
            )
            if fr.status_code == 200 and "SERVICE_KEY_IS_NOT_REGISTERED_ERROR" not in fr.text:
                fbody = fr.json()
                fitems = fbody.get("response", {}).get("body", {}).get("items", {}).get("item") or []
                if isinstance(fitems, dict):
                    fitems = [fitems]

                by_year: dict[int, dict[str, Any]] = {}
                for row in fitems:
                    raw_y = str(row.get("bizYear") or "").strip()
                    if not raw_y.isdigit():
                        continue
                    y = int(raw_y)
                    is_cfs = str(row.get("fnclDcdNm") or "").startswith("연결")
                    if y in by_year and by_year[y].get("_is_cfs") and not is_cfs:
                        continue
                    rev_raw = re.sub(r"[^0-9\-]", "", str(row.get("enpSaleAmt") or ""))
                    op_raw = re.sub(r"[^0-9\-]", "", str(row.get("enpBzopPft") or ""))
                    rev_m = round(int(rev_raw) / 1_000_000) if rev_raw and rev_raw != "-" else None
                    op_m = round(int(op_raw) / 1_000_000) if op_raw and op_raw != "-" else None
                    if rev_m is not None or op_m is not None:
                        by_year[y] = {
                            "year": y,
                            "revenue_krw_million": rev_m,
                            "operating_profit_krw_million": op_m,
                            "source": "금융위(공공)",
                            "_is_cfs": is_cfs,
                        }

                for y in sorted(by_year.keys(), reverse=True)[:3]:
                    rec = dict(by_year[y])
                    rec.pop("_is_cfs", None)
                    fin_rows.append(rec)
                fin_rows.sort(key=lambda x: x["year"])

        return {
            "available": True,
            "found": True,
            "address": full_addr if is_detailed_address(full_addr) else "",
            "employee_count": emp_cnt,
            "founded_year": int(est_dt[:4]) if len(est_dt) >= 4 and est_dt[:4].isdigit() else None,
            "financial_history": fin_rows,
            "source": "금융위(공공)",
        }
    except Exception as exc:
        return {"available": True, "found": False, "error": str(exc)[:180]}
