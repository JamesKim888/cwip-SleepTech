from app.models.entities import Company

CATEGORY_LABELS = {
    "SLEEP_ENVIRONMENT": "스마트 침구·수면환경 개선",
    "AI_SLEEP_ANALYSIS": "AI·뇌과학·수면 소프트웨어",
    "MEDICAL_DEVICE": "수면장애 진단·치료 의료기기",
    "BIO_PHARMA_FOOD": "수면 건기식·바이오·치유소재",
    "SLEEP_MONITORING": "수면 측정·모니터링 센서/기기",
    "DIGITAL_HEALTH": "디지털 헬스케어·DTx",
    "OTHER_RELATED": "기타 연관 산업",
}

STAGE_LABELS = {
    "RND": "연구개발(R&D)",
    "PROTOTYPE": "시제품 제작",
    "CLINICAL": "임상·실증",
    "CERT": "인증·인허가 진행",
    "COMMERCIAL": "국내 상용화",
    "GLOBAL": "해외 진출·수출",
}

SIZE_LABELS = {
    "STARTUP": "스타트업",
    "SME": "중소기업",
    "MID": "중견기업",
    "LARGE": "대기업",
}

ACTIVITY_LABELS = {
    "ACTIVE_SLEEPTECH": "슬립테크 활동 확인(적합)",
    "NEEDS_REVIEW": "추가 확인 필요",
    "UNVERIFIED": "미검증",
    "NON_SLEEPTECH": "비슬립테크(제외)",
    "INACTIVE": "활동 중단·휴폐업(제외)",
}

PAIN_POINT_LABELS = {
    "RND": "연구개발(R&D) 기술고도화",
    "PROTOTYPE": "시제품 제작·시험평가",
    "CLINICAL": "임상·실증 인프라 부족",
    "DATA": "수면 데이터 확보·활용",
    "CERT": "국내외 인증·인허가(식약처/FDA/CE)",
    "MARKETING": "국내외 판로개척·마케팅",
    "FUNDING": "사업화·해외진출 자금",
}


def compute_global_fit_score(company: Company) -> int:
    """AI 기반 슬립테크 국제협력 실증 확산 지원사업 적합도 점수 (0~100)."""
    if company.activity_status in ("NON_SLEEPTECH", "INACTIVE"):
        return 0

    score = 0
    # 1) 슬립테크 활동 검증 및 적합도 (최대 25점)
    if company.activity_status == "ACTIVE_SLEEPTECH":
        score += 15
    elif company.activity_status == "NEEDS_REVIEW":
        score += 5
    score += min(10, int((company.sleeptech_relevance_score or 0) * 0.1))

    # 2) 사업화 단계 (최대 20점)
    stage_scores = {
        "GLOBAL": 20,
        "COMMERCIAL": 18,
        "CERT": 15,
        "CLINICAL": 14,
        "PROTOTYPE": 10,
        "RND": 6,
    }
    score += stage_scores.get(company.business_stage or "", 8)

    # 3) 특허·인증·R&D 역량 (최대 25점)
    patents = company.patent_count or 0
    if patents >= 10:
        score += 10
    elif patents >= 3:
        score += 7
    elif patents >= 1:
        score += 4

    certs_upper = (company.certifications or "").upper()
    cert_pts = 0
    if any(k in certs_upper for k in ("FDA", "CE", "ISO13485", "ISO 13485")):
        cert_pts += 10
    if any(k in certs_upper for k in ("식약처", "MFDS", "KC", "의료기기")):
        cert_pts += 5
    score += min(15, cert_pts)

    # 4) 해외 진출 경험 및 국제협력 참여 의향 (최대 30점)
    if company.has_global_exp:
        score += 10
    if (company.target_countries or "").strip():
        score += 5

    interest_scores = {"HIGH": 15, "MEDIUM": 8, "LOW": 2}
    score += interest_scores.get(company.international_interest or "MEDIUM", 5)

    return min(100, max(0, score))


def default_evidence_checklist() -> dict[str, bool]:
    return {
        "homepage_product": False,
        "patent_recent_3y": False,
        "rnd_recent_3y": False,
        "association_or_exhibition": False,
        "active_business_status": False,
    }
