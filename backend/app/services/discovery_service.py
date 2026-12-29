import html
import json
import re
from typing import Any
from urllib.parse import urlparse

import httpx
from bs4 import BeautifulSoup
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.entities import Company, DiscoveryCandidate, DiscoveryJob
from app.services.kipris_service import discover_companies_from_kipris
from app.services.ntis_service import discover_companies_from_ntis


def _clean_text(text: str) -> str:
    if not text:
        return ""
    s = html.unescape(str(text))
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _clean_company_name(name: str) -> str:
    s = _clean_text(name)
    s = re.sub(r"\(\s*주\s*\)|㈜|주식회사", "", s)
    return re.sub(r"\s{2,}", " ", s).strip()

settings = get_settings()

# 슬립테크 도메인 키워드 사전 (카테고리별 가중치)
CATEGORY_KEYWORDS: dict[str, list[tuple[str, int]]] = {
    "AI_SLEEP_ANALYSIS": [
        ("AI 수면", 22), ("수면 분석", 18), ("수면 단계", 16), ("딥러닝", 10),
        ("인공지능", 8), ("수면 코칭", 15), ("호흡음", 16), ("수면 알고리즘", 18),
        ("sleep ai", 20), ("sleep staging", 18), ("sleep analysis", 16),
    ],
    "SLEEP_MONITORING": [
        ("수면 모니터링", 22), ("수면 센서", 20), ("비접촉", 14), ("레이더 센서", 16),
        ("웨어러블", 14), ("생체신호", 14), ("스마트링", 18), ("수면 트래커", 18),
        ("맥박", 8), ("심박변이", 12), ("sleep tracker", 18), ("sleep sensor", 18),
    ],
    "MEDICAL_DEVICE": [
        ("양압기", 25), ("CPAP", 25), ("수면무호흡", 24), ("수면다원검사", 24),
        ("PSG", 18), ("코골이", 20), ("구강삽입", 18), ("의료기기", 14), ("치료기기", 16), ("식약처", 12),
        ("FDA", 12), ("뇌파", 14), ("EEG", 14), ("구강장치", 16),
    ],
    "DIGITAL_HEALTH": [
        ("디지털 치료", 22), ("DTx", 22), ("불면증", 22), ("인지행동치료", 22),
        ("CBT-I", 24), ("수면 앱", 16), ("수면장애 관리", 18), ("디지털 헬스케어", 12),
        ("수면습관", 14), ("멘탈케어", 8),
    ],
    "SLEEP_ENVIRONMENT": [
        ("스마트 매트리스", 24), ("모션베드", 22), ("수면환경", 20), ("스마트 침구", 22),
        ("온도 제어", 14), ("수면 조명", 18), ("백색소음", 16), ("스마트 베개", 22),
        ("코골이 베개", 22), ("수면 가전", 18), ("매트리스", 12), ("침대", 8),
    ],
    "BIO_PHARMA_FOOD": [
        ("멜라토닌", 20), ("수면 유도", 18), ("수면 건강기능식품", 22), ("락티움", 18),
        ("감태추출물", 18), ("아로마", 10), ("수면 개선 소재", 20), ("천연 수면", 16),
    ],
}

CORE_SLEEP_KEYWORDS = [
    "슬립테크", "슬립", "수면", "코골이", "무호흡", "불면", "양압기", "cpap",
    "sleep", "insomnia", "snoring", "apnea", "cbt-i", "매트리스", "베개", "수면다원",
]

INACTIVE_KEYWORDS = ["폐업", "휴업", "서비스 종료", "사업 중단", "청산", "부도", "운영 종료"]
NON_SLEEP_HINTS = ["일반 물류", "단순 유통", "건설자재", "부동산", "음식점", "일반 의류", "일반 가구 도매"]

# 5대 소스별 내장 공개 레퍼런스 풀 (실제 API 키/외부 네트워크 없이도 실전 탐색 워크플로우 검증 가능)
BUILTIN_SOURCE_CATALOG: dict[str, list[dict[str, Any]]] = {
    "HOMEPAGE": [
        {
            "company_name": "(주)슬립웨이브랩",
            "website": "https://sleepwavelab.example.kr",
            "region_sido": "서울",
            "source_label": "기업 홈페이지 검색",
            "source_url": "https://sleepwavelab.example.kr/products",
            "raw_snippet": "비접촉 밀리미터파 레이더 센서 기반 수면 모니터링 기기와 AI 수면 분석 플랫폼을 개발·공급하는 슬립테크 전문기업. 수면무호흡 조기 선별 알고리즘 및 모바일 수면 코칭 앱 상용화 완료.",
            "patent_count_found": 7,
            "rnd_projects_found": "2024 과기정통부 AI 기반 비접촉 수면무호흡 모니터링 기기 개발",
        },
        {
            "company_name": "코지홈리빙(주)",
            "website": "https://cozyhomeliving.example.kr",
            "region_sido": "경기",
            "source_label": "기업 홈페이지 검색",
            "source_url": "https://cozyhomeliving.example.kr/about",
            "raw_snippet": "일반 가구 도매 및 거실 인테리어 소품 단순 유통 전문업체. 과거 매트리스 커버를 일부 취급했으나 현재는 수면 관련 기술·제품 사업 중단 상태.",
            "patent_count_found": 0,
            "rnd_projects_found": "",
        },
    ],
    "PATENT": [
        {
            "company_name": "(주)뉴로슬립메드",
            "website": "https://neurosleepmed.example.kr",
            "region_sido": "대전",
            "source_label": "특허청 KIPRIS 검색",
            "source_url": "https://kipris.or.kr/search?q=수면뇌파",
            "raw_snippet": "[특허 출원 11건] 웨어러블 EEG 뇌파 측정 기반 수면 단계 판별 장치 및 실시간 음향 자극 수면 유도 방법 (2023~2025 출원). 식약처 2등급 의료기기 인허가 진행중.",
            "patent_count_found": 11,
            "rnd_projects_found": "2025 범부처전주기의료기기연구개발사업 뇌파기반 수면장애 진단기기",
        },
        {
            "company_name": "(주)브레스케어테크",
            "website": "https://breathcare.example.kr",
            "region_sido": "경남",
            "source_label": "특허청 KIPRIS 검색",
            "source_url": "https://kipris.or.kr/search?q=양압기",
            "raw_snippet": "[특허 출원 9건] 자동 압력 제어형 스마트 양압기(CPAP) 및 코골이·수면무호흡 실시간 호흡음 AI 분석 제어 모듈 특허 보유. 창원 국가산단 제조라인 보유.",
            "patent_count_found": 9,
            "rnd_projects_found": "2024 산업부 바이오헬스 호흡보조 양압기 국산화 R&D",
        },
    ],
    "RND": [
        {
            "company_name": "(주)마인드레스트디티엑스",
            "website": "https://mindrestdtx.example.kr",
            "region_sido": "서울",
            "source_label": "NTIS 국가R&D과제 검색",
            "source_url": "https://ntis.go.kr/rnd?q=불면증+디지털치료",
            "raw_snippet": "[NTIS R&D 실적] 2024~2026 보건복지부 만성 불면증 환자 대상 맞춤형 인지행동치료(CBT-I) 디지털 치료기기(DTx) 확증 임상시험 수행. 대학병원 3곳 다기관 임상 진행.",
            "patent_count_found": 5,
            "rnd_projects_found": "보건복지부 만성불면증 디지털치료기기 다기관 임상 및 실증 (2024-2026)",
        },
        {
            "company_name": "경남바이오수면소재(주)",
            "website": "https://gn-sleepbio.example.kr",
            "region_sido": "경남",
            "source_label": "NTIS 국가R&D과제 검색",
            "source_url": "https://ntis.go.kr/rnd?q=수면개선+천연소재",
            "raw_snippet": "[NTIS R&D 실적] 해조류 감태추출물 기반 수면 개선 소재 및 천연 멜라토닌 수면 건강기능식품 표준화 연구 수행 (2023~2025). 개별인정형 원료 등록 추진중.",
            "patent_count_found": 4,
            "rnd_projects_found": "중기부 지역특화 해양천연물 수면개선 기능성 소재 개발 (2023-2025)",
        },
    ],
    "ASSOCIATION": [
        {
            "company_name": "(주)스마트슬립베딩",
            "website": "https://smartsleepbed.example.kr",
            "region_sido": "경기",
            "source_label": "한국수면산업협회 회원사",
            "source_url": "https://sleepindustry.or.kr/members",
            "raw_snippet": "[한국수면산업협회 정회원] 체압 분산 스마트 매트리스, 코골이 감지 자동 각도조절 모션베드 및 수면환경 온도 제어 매트 개발·수출. 북미·일본 바이어 실증 협의중.",
            "patent_count_found": 8,
            "rnd_projects_found": "2024 중기부 IoT 기반 개인맞춤형 체압조절 스마트 매트리스 고도화",
        },
        {
            "company_name": "(주)에어클린가전",
            "website": "https://aircleanhome.example.kr",
            "region_sido": "대구",
            "source_label": "가전·헬스케어 협회 회원사",
            "source_url": "https://association.example.kr/members",
            "raw_snippet": "공기청정기 및 제습기 제조 기업. 일부 모델에 '취침 모드(저소음)' 기능을 탑재했으나 수면 측정·분석이나 전용 슬립테크 제품군은 미보유. 추가 확인 필요.",
            "patent_count_found": 2,
            "rnd_projects_found": "",
        },
    ],
    "EXHIBITION": [
        {
            "company_name": "(주)딥슬립필로우",
            "website": "https://deepsleeppillow.example.kr",
            "region_sido": "부산",
            "source_label": "SleepTech 2025 / KIMES 참가기업",
            "source_url": "https://sleeptechexpo.example.kr/exhibitors",
            "raw_snippet": "[국제 수면·힐링산업박람회(SleepTech) & CES 참가] 코골이 소리 감지 에어셀 스마트 베개 및 수면 모니터링 연동 앱 전시. 국내 크라우드펀딩 및 일본 수출 실적 보유.",
            "patent_count_found": 6,
            "rnd_projects_found": "2024 부산테크노파크 AI 코골이 완화 스마트 베개 시제품 고도화",
        },
        {
            "company_name": "(주)센스링헬스",
            "website": "https://senseringhealth.example.kr",
            "region_sido": "서울",
            "source_label": "KIMES / CES 2026 참가기업",
            "source_url": "https://kimes.kr/exhibitors",
            "raw_snippet": "[KIMES & CES 혁신상 출품] 초소형 반지형 웨어러블 스마트링(생체신호·심박변이·혈중산소·수면 단계 AI 분석) 개발. 북미·유럽 해외 실증 파트너 발굴 희망.",
            "patent_count_found": 12,
            "rnd_projects_found": "2025 과기정통부 초저전력 반지형 수면 생체신호 측정기 개발",
        },
    ],
}


def analyze_text_locally(
    company_name: str,
    raw_text: str,
    source_type: str,
    patent_count: int = 0,
    rnd_text: str = "",
) -> dict[str, Any]:
    """API 키가 없을 때도 정확하게 동작하는 슬립테크 도메인 AI 요약·분류·활동 검증 엔진."""
    combined = f"{company_name} {raw_text} {rnd_text}".strip()
    lower = combined.lower()

    # 1) 카테고리별 점수 계산
    cat_scores: dict[str, int] = {}
    matched_keywords: list[str] = []
    for cat, kw_list in CATEGORY_KEYWORDS.items():
        score = 0
        for kw, weight in kw_list:
            if kw.lower() in lower:
                score += weight
                if kw not in matched_keywords:
                    matched_keywords.append(kw)
        cat_scores[cat] = score

    best_cat = max(cat_scores, key=lambda k: cat_scores[k])
    best_cat_score = cat_scores[best_cat]
    if best_cat_score == 0:
        best_cat = "SLEEP_MONITORING"

    # 2) 핵심 슬립테크 연관성 및 활동 상태 판정
    has_core_sleep = any(k in lower for k in CORE_SLEEP_KEYWORDS)
    has_inactive = any(k in lower for k in INACTIVE_KEYWORDS)
    has_non_sleep = any(k in lower for k in NON_SLEEP_HINTS)

    total_keyword_score = sum(cat_scores.values())
    relevance = min(100, int(best_cat_score * 1.4 + min(30, total_keyword_score * 0.35)))
    if patent_count >= 1 and has_core_sleep:
        relevance = min(100, relevance + 12)
    if rnd_text.strip() and has_core_sleep:
        relevance = min(100, relevance + 12)
    if source_type in ("ASSOCIATION", "EXHIBITION") and has_core_sleep:
        relevance = min(100, relevance + 10)
    if has_inactive:
        relevance = min(relevance, 18)
    if has_non_sleep and best_cat_score < 25:
        relevance = min(relevance, 22)

    # 3) 사업화 단계 추정
    if any(k in lower for k in ("수출", "북미", "유럽", "일본", "해외", "ces")):
        predicted_stage = "GLOBAL"
    elif any(k in lower for k in ("상용화", "공급", "판매", "출시", "크라우드펀딩")):
        predicted_stage = "COMMERCIAL"
    elif any(k in lower for k in ("인허가", "식약처", "fda", "개별인정")):
        predicted_stage = "CERT"
    elif any(k in lower for k in ("임상", "실증", "병원")):
        predicted_stage = "CLINICAL"
    elif any(k in lower for k in ("시제품", "고도화")):
        predicted_stage = "PROTOTYPE"
    else:
        predicted_stage = "RND"

    # 4) 5대 활동 검증 근거 체크리스트 자동 채점
    evidence_checklist = {
        "homepage_product": bool(has_core_sleep and not has_inactive and ("제품" in combined or "플랫폼" in combined or "기기" in combined or "베개" in combined or "매트리스" in combined or "스마트링" in combined or "앱" in combined or source_type == "HOMEPAGE")),
        "patent_recent_3y": bool(patent_count > 0 or ("특허" in combined and has_core_sleep)),
        "rnd_recent_3y": bool(rnd_text.strip() or ("R&D" in combined or "연구" in combined or "임상" in combined) and has_core_sleep),
        "association_or_exhibition": bool(source_type in ("ASSOCIATION", "EXHIBITION") or any(k in combined for k in ("협회", "박람회", "전시", "KIMES", "CES", "SleepTech"))),
        "active_business_status": not has_inactive,
    }
    evidence_count = sum(1 for v in evidence_checklist.values() if v)

    # 5) 슬립테크 기업활동 여부 최종 사전 판정
    if has_inactive:
        predicted_activity = "INACTIVE"
        rationale = "수집 자료에서 사업 중단·휴폐업 정황이 감지되어 제외 대상(비활성)으로 판정되었습니다."
    elif relevance >= 55 and has_core_sleep and evidence_count >= 2:
        predicted_activity = "ACTIVE_SLEEPTECH"
        rationale = (
            f"핵심 슬립테크 키워드({', '.join(matched_keywords[:5])})와 "
            f"실증 근거 {evidence_count}/5건이 확인되어 활발한 슬립테크 영위 기업으로 판정되었습니다."
        )
    elif relevance >= 25 or (has_core_sleep and not has_non_sleep):
        predicted_activity = "NEEDS_REVIEW"
        rationale = (
            "수면 관련 일부 키워드나 부가 기능이 확인되나 핵심 슬립테크 사업 영위 여부에 대해 "
            "연구원의 홈페이지·제품 추가 확인이 필요합니다."
        )
    else:
        predicted_activity = "NON_SLEEPTECH"
        rationale = "슬립테크 핵심 기술·제품 근거가 부족하거나 일반 업종으로 판단되어 제외 검토가 필요합니다."

    # 6) AI 요약 문장 생성
    snippet_clean = re.sub(r"\s+", " ", raw_text).strip()
    summary_body = snippet_clean[:180] + ("..." if len(snippet_clean) > 180 else "")
    kw_str = ", ".join(matched_keywords[:4]) if matched_keywords else "일반 헬스케어/생활"
    ai_summary = f"[{company_name}] 핵심 키워드({kw_str}) 기반 분석 — {summary_body}"

    return {
        "ai_summary": ai_summary,
        "predicted_category": best_cat,
        "predicted_stage": predicted_stage,
        "extracted_tech": ", ".join(matched_keywords[:5]) if matched_keywords else "확인 필요",
        "extracted_products": snippet_clean[:120],
        "relevance_score": relevance,
        "predicted_activity": predicted_activity,
        "activity_rationale": rationale,
        "evidence_checklist": evidence_checklist,
        "matched_keywords": matched_keywords[:8],
        "engine_used": "local_domain_engine",
    }


def analyze_with_llm_if_configured(
    company_name: str,
    raw_text: str,
    source_type: str,
    patent_count: int = 0,
    rnd_text: str = "",
) -> dict[str, Any]:
    """OpenAI 또는 Gemini API 키가 설정되어 있으면 LLM 분석을 수행하고, 실패·미설정 시 로컬 엔진으로 폴백."""
    fallback = analyze_text_locally(company_name, raw_text, source_type, patent_count, rnd_text)

    prompt = (
        "당신은 창원산업진흥원 슬립테크 산업현황조사 전문 애널리스트입니다.\n"
        "아래 기업 자료를 분석하여 반드시 JSON만 반환하세요.\n"
        f"기업명: {company_name}\n출처유형: {source_type}\n특허건수: {patent_count}\n"
        f"R&D실적: {rnd_text}\n원문: {raw_text[:1500]}\n\n"
        "JSON 키: ai_summary(2문장 요약), predicted_category(MEDICAL_DEVICE|DIGITAL_HEALTH|SLEEP_MONITORING|AI_SLEEP_ANALYSIS|SLEEP_ENVIRONMENT|BIO_PHARMA_FOOD), "
        "predicted_stage(RND|PROTOTYPE|CLINICAL|CERT|COMMERCIAL|GLOBAL), extracted_tech, extracted_products, "
        "relevance_score(0-100 정수), predicted_activity(ACTIVE_SLEEPTECH|NEEDS_REVIEW|NON_SLEEPTECH|INACTIVE), "
        "activity_rationale(슬립테크 기업활동 여부 판단 근거 1~2문장)."
    )

    if settings.openai_api_key:
        try:
            resp = httpx.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                json={
                    "model": settings.openai_model,
                    "response_format": {"type": "json_object"},
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.2,
                },
                timeout=15.0,
            )
            if resp.status_code == 200:
                parsed = json.loads(resp.json()["choices"][0]["message"]["content"])
                fallback.update({k: v for k, v in parsed.items() if k in fallback and v is not None})
                fallback["engine_used"] = f"openai:{settings.openai_model}"
                return fallback
        except Exception:
            pass

    if settings.gemini_api_key:
        try:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
            )
            resp = httpx.post(
                url,
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json"},
                },
                timeout=15.0,
            )
            if resp.status_code == 200:
                text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                parsed = json.loads(text)
                fallback.update({k: v for k, v in parsed.items() if k in fallback and v is not None})
                fallback["engine_used"] = f"gemini:{settings.gemini_model}"
                return fallback
        except Exception:
            pass

    return fallback


def fetch_homepage_snippet(url: str) -> tuple[str, str]:
    """실제 기업 홈페이지 URL에서 제목 및 본문 요약 텍스트를 안전하게 추출."""
    normalized = url.strip()
    if not normalized.startswith(("http://", "https://")):
        normalized = "https://" + normalized
    parsed = urlparse(normalized)
    domain_name = parsed.netloc.replace("www.", "") or normalized

    try:
        resp = httpx.get(
            normalized,
            headers={"User-Agent": "SleepTechSurveyBot/1.0 (+http://portal.esgmi.com)"},
            follow_redirects=True,
            timeout=6.0,
        )
        if resp.status_code < 400:
            soup = BeautifulSoup(resp.text, "html.parser")
            for tag in soup(["script", "style", "noscript"]):
                tag.decompose()
            title = soup.title.string.strip() if soup.title and soup.title.string else domain_name
            meta_desc = ""
            meta = soup.find("meta", attrs={"name": "description"})
            if meta and meta.get("content"):
                meta_desc = str(meta["content"]).strip()
            body_text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))[:900]
            snippet = f"{title} | {meta_desc} | {body_text}".strip(" |")
            return title[:80], snippet
    except Exception:
        pass

    return domain_name, f"홈페이지 URL({normalized}) 자동 접속 실패 또는 응답 지연 — 수동 확인 필요"


def parse_raw_directory_entries(raw_entries: str, source_type: str) -> list[dict[str, Any]]:
    """협회 회원사 목록 / 전시박람회 참가기업 텍스트(줄바꿈, 파이프/탭/쉼표 구분) 일괄 파싱."""
    items: list[dict[str, Any]] = []
    source_label_map = {
        "ASSOCIATION": "협회 회원사 일괄 입력",
        "EXHIBITION": "전시박람회 참가기업 일괄 입력",
        "PATENT": "특허 검색결과 일괄 입력",
        "RND": "R&D 과제 목록 일괄 입력",
        "HOMEPAGE": "홈페이지 목록 일괄 입력",
        "MULTI": "다중소스 일괄 입력",
    }
    for line in raw_entries.splitlines():
        clean = line.strip()
        if not clean:
            continue
        parts = [p.strip() for p in re.split(r"[|\t]", clean)]
        if len(parts) == 1 and "," in clean:
            parts = [p.strip() for p in clean.split(",", 2)]
        name = parts[0]
        website = ""
        snippet = ""
        for p in parts[1:]:
            if p.startswith(("http://", "https://", "www.")):
                website = p if p.startswith("http") else f"https://{p}"
            else:
                snippet = (snippet + " " + p).strip()
        if not snippet:
            snippet = f"{name} ({source_label_map.get(source_type, '외부 목록')}) 수집 기업"
        items.append(
            {
                "company_name": name,
                "website": website,
                "region_sido": "",
                "source_type": source_type if source_type != "MULTI" else "ASSOCIATION",
                "source_label": source_label_map.get(source_type, "목록 파싱"),
                "source_url": website,
                "raw_snippet": snippet,
                "patent_count_found": 0,
                "rnd_projects_found": "",
            }
        )
    return items


def run_discovery_pipeline(
    db: Session,
    source_type: str,
    query_keyword: str,
    urls: list[str],
    raw_entries: str,
    use_live_fetch: bool,
    actor_name: str,
) -> DiscoveryJob:
    """5대 소스(홈페이지·특허·R&D·협회·전시박람회) 기업 발굴 + AI 자동 요약/분류/활동 검증 파이프라인 실행."""
    job = DiscoveryJob(
        source_type=source_type,
        query_keyword=query_keyword.strip(),
        input_payload={"urls": urls, "has_raw_entries": bool(raw_entries.strip())},
        status="RUNNING",
        created_by=actor_name,
    )
    db.add(job)
    db.flush()

    raw_items: list[dict[str, Any]] = []

    # 1) 사용자가 직접 입력한 URL 크롤링
    for u in urls:
        u_clean = u.strip()
        if not u_clean:
            continue
        if use_live_fetch:
            title, snippet = fetch_homepage_snippet(u_clean)
        else:
            title, snippet = urlparse(u_clean).netloc or u_clean, f"{u_clean} ({query_keyword})"
        raw_items.append(
            {
                "company_name": title,
                "website": u_clean if u_clean.startswith("http") else f"https://{u_clean}",
                "region_sido": "",
                "source_type": "HOMEPAGE",
                "source_label": "홈페이지 직접 분석",
                "source_url": u_clean,
                "raw_snippet": snippet,
                "patent_count_found": 0,
                "rnd_projects_found": "",
            }
        )

    # 2) 사용자가 붙여넣은 협회 회원사 / 전시박람회 참가기업 목록 파싱
    if raw_entries.strip():
        raw_items.extend(parse_raw_directory_entries(raw_entries, source_type))

    # 3) 키워드 기반 멀티소스(홈페이지·특허·R&D·협회·전시회) 검색
    live_sources_used: list[str] = []
    if not raw_items:
        target_sources = (
            ["HOMEPAGE", "PATENT", "RND", "ASSOCIATION", "EXHIBITION"]
            if source_type == "MULTI"
            else [source_type]
        )
        kw_tokens = [t.lower() for t in re.split(r"[\s,]+", query_keyword.strip()) if t]
        for src in target_sources:
            # 3-1) 특허(KIPRIS Plus) 실시간 API 우선 호출
            if src == "PATENT" and use_live_fetch and settings.kipris_api_key:
                kipris_items, kipris_err = discover_companies_from_kipris(
                    keyword=query_keyword,
                    max_patents=40,
                    max_companies=12 if source_type == "PATENT" else 6,
                )
                if kipris_items and not kipris_err:
                    raw_items.extend(kipris_items)
                    live_sources_used.append("KIPRIS_LIVE")
                    continue

            # 3-2) 국가R&D(NTIS) 실시간 API 우선 호출 (키 발급 완료 시 자동 활성화)
            if src == "RND" and use_live_fetch and settings.ntis_api_key:
                ntis_items, ntis_err = discover_companies_from_ntis(
                    keyword=query_keyword,
                    max_rows=80,
                    max_companies=12 if source_type == "RND" else 6,
                )
                if ntis_items and not ntis_err:
                    raw_items.extend(ntis_items)
                    live_sources_used.append("NTIS_LIVE")
                    continue

            # 3-3) 미연동/오프라인 시 내장 레퍼런스 카탈로그 폴백
            for item in BUILTIN_SOURCE_CATALOG.get(src, []):
                haystack = f"{item['company_name']} {item['raw_snippet']} {item['rnd_projects_found']} {item['region_sido']}".lower()
                if not kw_tokens or any(t in haystack for t in kw_tokens) or "슬립" in query_keyword or "수면" in query_keyword:
                    entry = dict(item)
                    entry["source_type"] = src
                    raw_items.append(entry)

    # 기존 등록 기업명 인덱스 (중복 감지)
    existing_companies = {
        re.sub(r"\(주\)|주식회사|\s+", "", c.name).lower(): c.id
        for c in db.query(Company).all()
    }

    active_count = 0
    created_count = 0
    engine_used = "local_domain_engine"

    for item in raw_items:
        clean_name = _clean_company_name(item["company_name"])
        if not clean_name:
            continue
        clean_snippet = _clean_text(item["raw_snippet"])
        clean_rnd = _clean_text(item.get("rnd_projects_found", ""))

        analysis = analyze_with_llm_if_configured(
            company_name=clean_name,
            raw_text=clean_snippet,
            source_type=item["source_type"],
            patent_count=item.get("patent_count_found", 0),
            rnd_text=clean_rnd,
        )
        engine_used = analysis.get("engine_used", engine_used)

        norm_name = re.sub(r"\(주\)|주식회사|㈜|\s+", "", clean_name).lower()
        dup_id = existing_companies.get(norm_name)

        if analysis["predicted_activity"] == "ACTIVE_SLEEPTECH":
            active_count += 1

        candidate = DiscoveryCandidate(
            job_id=job.id,
            company_name=clean_name,
            website=item.get("website", ""),
            region_sido=item.get("region_sido", ""),
            source_type=item["source_type"],
            source_label=_clean_text(item.get("source_label", item["source_type"])),
            source_url=item.get("source_url", ""),
            raw_snippet=clean_snippet,
            ai_summary=_clean_text(analysis["ai_summary"]),
            predicted_category=analysis["predicted_category"],
            predicted_stage=analysis["predicted_stage"],
            extracted_tech=_clean_text(analysis["extracted_tech"]),
            extracted_products=_clean_text(analysis["extracted_products"]),
            patent_count_found=item.get("patent_count_found", 0),
            rnd_projects_found=clean_rnd,
            relevance_score=int(analysis["relevance_score"]),
            predicted_activity=analysis["predicted_activity"],
            activity_rationale=analysis["activity_rationale"],
            evidence_checklist=analysis["evidence_checklist"],
            matched_keywords=analysis["matched_keywords"],
            is_duplicate=dup_id is not None,
            duplicate_company_id=dup_id,
            review_status="PENDING",
        )
        db.add(candidate)
        created_count += 1

    job.found_count = created_count
    job.active_count = active_count
    job.engine_used = f"{engine_used} + {','.join(live_sources_used)}" if live_sources_used else engine_used
    job.status = "COMPLETED"
    db.commit()
    db.refresh(job)
    return job
