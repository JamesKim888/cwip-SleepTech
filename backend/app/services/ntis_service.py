import html
import re
import urllib.parse
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime
from typing import Any

import httpx

from app.core.config import get_settings

# NTIS 국가R&D 과제검색 서비스(전체용) Open API 공식 엔드포인트
NTIS_PROJECT_API = "https://www.ntis.go.kr/rndopen/openApi/public_project"

NON_CORP_MARKERS = (
    "대학교", "대학", "학교", "산학협력단", "연구원", "연구소", "재단법인", "사단법인",
    "병원", "의료원", "의원", "클리닉", "치과", "한의원",
    "학회", "의학회", "협회", "진흥원", "공사", "공단", "센터", "사업단", "추진단",
    "국립", "도립", "시립", "보건소", "질병관리", "식품의약품", "농촌진흥",
    "기상청", "정부", "구청", "시청", "군청", "교육청", "위원회", "복지관",
)
SLEEP_FILTER_TERMS = (
    "수면", "슬립", "코골이", "무호흡", "불면", "양압", "매트리스", "베개", "취침",
    "숙면", "수면다원", "뇌파", "생체신호", "일주기", "생체리듬", "sleep", "insomnia", "apnea",
)


def _strip_html(text: str) -> str:
    if not text:
        return ""
    s = html.unescape(text)
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _clean_org_name(raw: str) -> str:
    s = _strip_html(raw)
    s = re.sub(r"\(\s*주\s*\)|㈜|주식회사", "", s)
    return re.sub(r"\s{2,}", " ", s).strip()


def _find_text(elem: ET.Element, paths: tuple[str, ...]) -> str:
    for path in paths:
        node = elem.find(path)
        if node is not None:
            txt = _strip_html("".join(node.itertext()))
            if txt:
                return txt
    return ""


def _is_likely_company(org_name: str) -> bool:
    name = _strip_html(org_name)
    if not name or len(name) < 2:
        return False
    if any(m in name for m in NON_CORP_MARKERS):
        return False
    return True


def _is_recent_3y(year_or_period: str) -> bool:
    years = [int(y) for y in re.findall(r"(19|20)\d{2}", year_or_period or "")]
    if not years:
        return False
    return max(years) >= datetime.now().year - 3


def _call_ntis_public_project(
    srwr: str,
    add_query: str = "",
    display_cnt: int = 30,
) -> tuple[list[dict[str, str]], int, str | None]:
    settings = get_settings()
    if not settings.ntis_api_key:
        return [], 0, "NTIS_API_KEY가 설정되지 않았습니다."

    params = {
        "apprvKey": settings.ntis_api_key.strip(),
        "collection": "project",
        "SRWR": srwr,
        "addQuery": add_query,
        "startPosition": 1,
        "displayCnt": display_cnt,
    }
    url = f"{NTIS_PROJECT_API}?{urllib.parse.urlencode(params)}"

    try:
        resp = httpx.get(url, timeout=15.0)
        if resp.status_code != 200:
            return [], 0, f"NTIS HTTP {resp.status_code}"
        root = ET.fromstring(resp.text)
    except Exception as exc:
        return [], 0, f"NTIS API 호출 오류: {exc}"

    # 오류 응답 감지 (<error>접근 허용 IP가 아닙니다.</error> 또는 <RESULT><resMsg>)
    if root.tag.lower() == "error":
        err_msg = (root.text or "").strip()
        if "접근 허용 IP" in err_msg:
            return (
                [],
                0,
                f"NTIS IP 접근 제한({err_msg}) — 운영 서버({settings.app_host_ip})에서 호출하거나 NTIS OpenAPI 관리 페이지에 현재 접속 IP를 추가 등록해 주세요.",
            )
        return [], 0, f"NTIS 오류: {err_msg}"

    err_node = root.find(".//error") or root.find(".//resMsg")
    verify_flag = _find_text(root, ("verifyFlag", ".//verifyFlag"))
    if err_node is not None and (err_node.text or "").strip() and verify_flag.upper() != "TRUE":
        msg = (err_node.text or "").strip()
        if "정상" not in msg and "NORMAL" not in msg.upper():
            return [], 0, f"NTIS 오류: {msg}"

    # HIT / item / project 노드 파싱 (NTIS 대국민/전체용 XML 스키마 호환)
    nodes = root.findall(".//HIT") or root.findall(".//item") or root.findall(".//project")
    items: list[dict[str, str]] = []
    for node in nodes:
        org = _find_text(
            node,
            (
                "ResearchAgency/Name",
                "ResearchAgency/Korean",
                "ResearchAgencyName",
                "ResearchAgency",
                "LeadAgency/Name",
                "OrganName",
                "ORG_NM",
                "rschInstNm",
            ),
        )
        title = _find_text(
            node,
            (
                "ProjectTitle/Korean",
                "ProjectTitle",
                "ProjectName",
                "PJT_NM",
                "prjNm",
            ),
        )
        year = _find_text(
            node,
            (
                "ProjectYear",
                "ProjectPeriod/End",
                "ProjectPeriod/Start",
                "StartYear",
                "STAN_YR",
                "rschPrd",
            ),
        )
        project_no = _find_text(node, ("ProjectNumber", "ProjectNo", "PJT_NO", "prjNo"))
        ministry = _find_text(node, ("OrderAgency/Name", "OrderAgencyName", "MinistryName", "mngInstNm"))
        summary = _find_text(node, ("Goal", "Abstract", "Summary", "Effect", "researchSumm"))
        keywords = _find_text(node, ("Keyword/Korean", "KoreanKeyword", "Keyword"))
        detail_url = _find_text(node, ("ProjectURL", "DetailURL", "Url", "URL"))
        items.append(
            {
                "org": org,
                "title": title,
                "year": year,
                "project_no": project_no,
                "ministry": ministry,
                "summary": summary,
                "keywords": keywords,
                "url": detail_url,
            }
        )

    total_str = _find_text(root, (".//TOTALHITS", ".//totalCount", ".//TotalCount"))
    total_count = int(total_str) if total_str.isdigit() else len(items)
    return items, total_count, None


def discover_companies_from_ntis(
    keyword: str,
    max_rows: int = 80,
    max_companies: int = 12,
) -> tuple[list[dict[str, Any]], str | None]:
    """NTIS 국가R&D 과제검색 서비스(전체용) 실시간 호출로 슬립테크 R&D 수행기업 발굴."""
    search_kw = keyword.strip() or "수면"
    if search_kw in ("슬립테크", "슬립", "sleeptech"):
        search_kw = "수면"

    items, _, err = _call_ntis_public_project(srwr=search_kw, display_cnt=max_rows)
    if err:
        return [], err

    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for p in items:
        raw_org = _strip_html(p["org"])
        if not _is_likely_company(raw_org):
            continue
        clean_org = _clean_org_name(raw_org)
        if clean_org and len(clean_org) >= 2:
            grouped[clean_org].append(p)

    # 최근 3년 과제 보유 기업 & 과제 수 많은 기업 우선 정렬
    def _sort_key(kv: tuple[str, list[dict[str, str]]]) -> tuple[int, int]:
        plist = kv[1]
        recent = sum(1 for p in plist if _is_recent_3y(p["year"]))
        return (recent, len(plist))

    results: list[dict[str, Any]] = []
    for org, plist in sorted(grouped.items(), key=_sort_key, reverse=True)[:max_companies]:
        plist_sorted = sorted(plist, key=lambda p: p["year"][:4] if p["year"] else "0000", reverse=True)
        recent_cnt = sum(1 for p in plist_sorted if _is_recent_3y(p["year"]))
        titles = [f"[{p['year'][:4] if p['year'] else '-'}] {p['title']}" for p in plist_sorted[:3] if p["title"]]
        first = plist_sorted[0]
        results.append(
            {
                "company_name": org,
                "website": "",
                "region_sido": "",
                "source_type": "RND",
                "source_label": f"NTIS 국가R&D 실시간 API ({search_kw})",
                "source_url": "https://www.ntis.go.kr/",
                "raw_snippet": (
                    f"[NTIS 국가R&D '{search_kw}' · 과제 {len(plist_sorted)}건(최근3년 {recent_cnt}건)] "
                    f"{' / '.join(titles)}. {first['summary'][:200]}"
                ),
                "patent_count_found": 0,
                "rnd_projects_found": " / ".join(titles),
            }
        )
    return results, None


def verify_company_rnd_via_ntis(company_name: str) -> dict[str, Any]:
    """특정 기업의 실제 NTIS 국가R&D 과제 수행 이력을 실시간 조회·검증."""
    clean_name = re.sub(r"\(주\)|주식회사|㈜|\([^)]*\)", "", company_name).strip() or company_name
    items, total_count, err = _call_ntis_public_project(srwr=clean_name, display_cnt=25)
    if err:
        return {
            "success": False,
            "error": err,
            "query_org": clean_name,
            "total_projects": 0,
            "sleeptech_projects": 0,
            "recent_3y_sleeptech_projects": 0,
            "highlights": [],
        }

    # 해당 기업명과 일치하는 과제 우선 필터
    matched = [p for p in items if clean_name.lower() in p["org"].lower()] or items
    sleep_records: list[dict[str, Any]] = []
    other_records: list[dict[str, Any]] = []
    recent_sleep = 0
    for p in matched:
        haystack = f"{p['title']} {p['summary']} {p['keywords']}".lower()
        is_sleep = any(term in haystack for term in SLEEP_FILTER_TERMS)
        is_recent = _is_recent_3y(p["year"])
        pno = (p.get("project_no") or "").strip()
        raw_url = (p.get("url") or "").strip()
        if raw_url.startswith("http"):
            link = raw_url
        else:
            search_q = pno or p["title"] or clean_name
            link = f"https://www.ntis.go.kr/ThSearchTotalList.do?searchWord={urllib.parse.quote(search_q)}"

        rec = {
            "project_no": pno,
            "year": (p["year"][:4] if p["year"] else ""),
            "ministry": p["ministry"],
            "title": p["title"],
            "is_sleeptech": is_sleep,
            "is_recent_3y": is_recent,
            "link": link,
        }
        if is_sleep:
            sleep_records.append(rec)
            if is_recent:
                recent_sleep += 1
        else:
            other_records.append(rec)

    sleep_records.sort(key=lambda r: r["year"] or "0000", reverse=True)
    other_records.sort(key=lambda r: r["year"] or "0000", reverse=True)
    records = (sleep_records + other_records)[:20]
    highlights = records[:5]

    return {
        "success": True,
        "error": None,
        "query_org": clean_name,
        "total_projects": len(matched) if matched else total_count,
        "sleeptech_projects": len(sleep_records),
        "recent_3y_sleeptech_projects": recent_sleep,
        "highlights": highlights,
        "records": records,
    }
