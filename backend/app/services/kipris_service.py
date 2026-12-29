import html
import re
import urllib.parse
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime
from typing import Any

import httpx

from app.core.config import get_settings

KIPRIS_BASE = "http://plus.kipris.or.kr/kipo-api/kipi/patUtiModInfoSearchSevice"

# 기업 법인 판별 및 비기업(대학·연구소·개인) 필터용 키워드
CORP_MARKERS = ("주식회사", "(주)", "㈜", "유한회사", "(유)", "합자회사", "inc", "corp", "co.,", "ltd", "llc", "랩", "테크", "바이오", "메드", "헬스")
NON_CORP_MARKERS = ("대학교", "학교", "산학협력단", "연구원", "재단법인", "사단법인", "병원", "학회", "의학회", "협회", "센터", "사업단", "대한민국", "국방과학", "한국전자통신", "한국과학기술")

SLEEP_FILTER_TERMS = (
    "수면", "슬립", "코골이", "무호흡", "불면", "양압", "매트리스", "베개", "취침", "숙면",
    "침구", "수면다원", "뇌파", "생체신호", "호흡", "sleep", "snor", "apnea", "insomnia", "cpap",
)


def _xml_text(elem: ET.Element, tag: str) -> str:
    node = elem.find(tag)
    if node is None:
        return ""
    raw = "".join(node.itertext())
    s = html.unescape(raw)
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _normalize_applicant_name(raw_name: str) -> str:
    name = re.sub(r"<[^>]+>", "", html.unescape(raw_name or ""))
    name = re.sub(r"\s+", " ", name).strip()
    name = re.sub(r"\([^)]*국적[^)]*\)", "", name).strip()
    return name


def _clean_corp_display_name(name: str) -> str:
    s = re.sub(r"\(\s*주\s*\)|㈜|주식회사", "", name or "")
    return re.sub(r"\s{2,}", " ", s).strip()


def _is_likely_company(name: str) -> bool:
    if not name or len(name) < 2:
        return False
    lower = name.lower()
    if any(m in name for m in NON_CORP_MARKERS):
        return False
    if any(m in lower for m in CORP_MARKERS):
        return True
    # 한글 2~4글자 순수 개인명 제외 (예: 홍길동)
    if re.fullmatch(r"[가-힣]{2,4}", name):
        return False
    return len(name) >= 4


def _is_recent_3y(date_str: str) -> bool:
    digits = re.sub(r"\D", "", date_str or "")
    if len(digits) < 4:
        return False
    try:
        year = int(digits[:4])
        return year >= datetime.now().year - 3
    except ValueError:
        return False


def _call_kipris(operation: str, params: dict[str, Any]) -> tuple[list[dict[str, str]], int, str | None]:
    settings = get_settings()
    if not settings.kipris_api_key:
        return [], 0, "KIPRIS_API_KEY가 설정되지 않았습니다."

    encoded_key = urllib.parse.quote(settings.kipris_api_key.strip(), safe="")
    query_parts = [
        f"{k}={urllib.parse.quote(str(v), safe='')}"
        for k, v in params.items()
        if v is not None and str(v) != ""
    ]
    query_parts.append(f"ServiceKey={encoded_key}")
    url = f"{KIPRIS_BASE}/{operation}?{'&'.join(query_parts)}"

    try:
        resp = httpx.get(url, timeout=15.0)
        if resp.status_code != 200:
            return [], 0, f"KIPRIS HTTP {resp.status_code}"
        root = ET.fromstring(resp.text)
    except Exception as exc:
        return [], 0, f"KIPRIS 호출 오류: {exc}"

    result_code = _xml_text(root.find("header") or root, "resultCode")
    result_msg = _xml_text(root.find("header") or root, "resultMsg")
    if result_code and result_code != "00":
        return [], 0, f"KIPRIS 오류({result_code}): {result_msg}"

    items: list[dict[str, str]] = []
    for item in root.findall(".//body/items/item"):
        items.append(
            {
                "applicantName": _xml_text(item, "applicantName"),
                "applicationDate": _xml_text(item, "applicationDate"),
                "applicationNumber": _xml_text(item, "applicationNumber"),
                "inventionTitle": _xml_text(item, "inventionTitle"),
                "astrtCont": _xml_text(item, "astrtCont"),
                "registerStatus": _xml_text(item, "registerStatus"),
                "ipcNumber": _xml_text(item, "ipcNumber"),
            }
        )

    total_str = _xml_text(root.find(".//body/count") or root, "totalCount")
    total_count = int(total_str) if total_str.isdigit() else len(items)
    return items, total_count, None


def discover_companies_from_kipris(
    keyword: str,
    max_patents: int = 40,
    max_companies: int = 12,
) -> tuple[list[dict[str, Any]], str | None]:
    """KIPRIS Plus 실제 REST API로 슬립테크 관련 특허 출원 기업을 발굴·집계."""
    # '슬립테크'처럼 특허 명세서에 잘 안 쓰이는 신조어가 들어오면 '수면'으로 자동 보정
    search_kw = keyword.strip() or "수면"
    if search_kw in ("슬립테크", "슬립", "sleeptech"):
        search_kw = "수면"

    items, _, err = _call_kipris(
        "getAdvancedSearch",
        {
            "inventionTitle": search_kw,
            "numOfRows": max_patents,
            "pageNo": 1,
        },
    )
    if err or not items:
        items_w, _, err_w = _call_kipris(
            "getWordSearch",
            {
                "word": search_kw,
                "year": 3,
                "patent": "true",
                "utility": "true",
                "numOfRows": max_patents,
                "pageNo": 1,
            },
        )
        if items_w:
            items, err = items_w, None
        elif err:
            return [], err or err_w

    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for pt in items:
        raw_apps = pt.get("applicantName", "")
        for part in re.split(r"[|;,]", raw_apps):
            name = _normalize_applicant_name(part)
            if _is_likely_company(name):
                display_name = _clean_corp_display_name(name)
                if display_name and len(display_name) >= 2:
                    grouped[display_name].append(pt)

    discovered: list[dict[str, Any]] = []
    sorted_groups = sorted(grouped.items(), key=lambda kv: len(kv[1]), reverse=True)
    for comp_name, pt_list in sorted_groups[:max_companies]:
        titles = []
        abstracts = []
        recent_cnt = 0
        latest_date = ""
        for p in pt_list[:5]:
            if p["inventionTitle"] and p["inventionTitle"] not in titles:
                titles.append(p["inventionTitle"])
            if p["astrtCont"]:
                abstracts.append(p["astrtCont"][:220])
            if _is_recent_3y(p["applicationDate"]):
                recent_cnt += 1
            if p["applicationDate"] > latest_date:
                latest_date = p["applicationDate"]

        snippet = (
            f"[KIPRIS 실시간 특허 검색 '{search_kw}' · 출원 {len(pt_list)}건(최근3년 {recent_cnt}건, 최근출원 {latest_date or '-'})] "
            f"대표특허: {' / '.join(titles[:3])}. "
            f"요약: {(abstracts[0] if abstracts else '')}"
        )
        first_app_no = pt_list[0].get("applicationNumber", "")
        discovered.append(
            {
                "company_name": comp_name,
                "website": "",
                "region_sido": "",
                "source_type": "PATENT",
                "source_label": f"KIPRIS Plus 실시간 API ({search_kw})",
                "source_url": f"https://kpat.kipris.or.kr/kpat/biblioa.do?method=biblioFrame&applno={first_app_no}"
                if first_app_no
                else "https://plus.kipris.or.kr/",
                "raw_snippet": snippet,
                "patent_count_found": len(pt_list),
                "rnd_projects_found": "",
            }
        )

    return discovered, None


def verify_company_patents_via_kipris(company_name: str) -> dict[str, Any]:
    """특정 기업의 실제 KIPRIS 특허 현황을 조회하여 슬립테크 관련 특허·최근 3년 출원 여부 검증."""
    clean_name = re.sub(r"\(주\)|주식회사|㈜", "", company_name).strip() or company_name
    items, total_count, err = _call_kipris(
        "getAdvancedSearch",
        {
            "applicant": clean_name,
            "numOfRows": 30,
            "pageNo": 1,
        },
    )
    if err:
        return {
            "success": False,
            "error": err,
            "query_applicant": clean_name,
            "total_patents": 0,
            "sleeptech_patents": 0,
            "recent_3y_sleeptech_patents": 0,
            "highlights": [],
        }

    sleep_items = []
    other_items = []
    recent_sleep = 0
    for p in items:
        combined = f"{p['inventionTitle']} {p['astrtCont']}".lower()
        is_sleep = any(term in combined for term in SLEEP_FILTER_TERMS)
        is_recent = _is_recent_3y(p["applicationDate"])
        app_no = (p.get("applicationNumber") or "").strip()
        raw_date = re.sub(r"\D", "", p.get("applicationDate") or "")
        fmt_date = (
            f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}"
            if len(raw_date) >= 8
            else (p.get("applicationDate") or "")
        )
        link = (
            f"https://kpat.kipris.or.kr/kpat/biblioa.do?method=biblioFrame&applno={urllib.parse.quote(app_no)}"
            if app_no
            else f"https://www.kipris.or.kr/khome/search/searchResult.do?query={urllib.parse.quote(p['inventionTitle'] or clean_name)}"
        )
        rec = {
            "application_number": app_no,
            "application_date": fmt_date,
            "title": p["inventionTitle"],
            "status": p["registerStatus"],
            "ipc": p.get("ipcNumber", ""),
            "is_sleeptech": is_sleep,
            "is_recent_3y": is_recent,
            "link": link,
        }
        if is_sleep:
            sleep_items.append(rec)
            if is_recent:
                recent_sleep += 1
        else:
            other_items.append(rec)

    # 슬립테크 관련 특허 우선 + 최신 출원일 순으로 최대 20건 건별 저장
    sleep_items.sort(key=lambda r: r["application_date"], reverse=True)
    other_items.sort(key=lambda r: r["application_date"], reverse=True)
    records = (sleep_items + other_items)[:20]
    highlights = records[:6]

    return {
        "success": True,
        "error": None,
        "query_applicant": clean_name,
        "total_patents": total_count,
        "sleeptech_patents": len(sleep_items),
        "recent_3y_sleeptech_patents": recent_sleep,
        "highlights": highlights,
        "records": records,
    }
