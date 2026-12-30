from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import relationship
from app.core.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(120), unique=True, nullable=False, index=True)
    name = Column(String(80), nullable=False)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(20), nullable=False, default="RESEARCHER")  # ADMIN | RESEARCHER | VIEWER
    organization = Column(String(120), default="창원산업진흥원")
    security_pledged = Column(Boolean, default=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class TaxonomyCode(Base):
    __tablename__ = "taxonomy_codes"

    id = Column(Integer, primary_key=True, index=True)
    group_code = Column(String(40), nullable=False, index=True)  # CATEGORY | STAGE | SIZE | CERT | REGION
    code = Column(String(60), nullable=False, index=True)
    label = Column(String(120), nullable=False)
    description = Column(Text, default="")
    sort_order = Column(Integer, default=0)
    is_active = Column(Boolean, default=True)


class Company(Base):
    __tablename__ = "companies"

    id = Column(Integer, primary_key=True, index=True)
    seq_no = Column(Integer, nullable=True, index=True)
    name = Column(String(160), nullable=False, index=True)
    business_reg_no = Column(String(40), unique=True, nullable=True, index=True)
    ceo_name = Column(String(120), default="")
    region_sido = Column(String(60), default="", index=True)
    region_sigungu = Column(String(80), default="")
    address = Column(String(255), default="")
    founded_year = Column(Integer, nullable=True)
    company_size = Column(String(30), default="SME", index=True)  # STARTUP | SME | MID | LARGE
    employee_count = Column(Integer, nullable=True)
    sleeptech_employee_count = Column(Integer, nullable=True)
    revenue_krw_million = Column(Integer, nullable=True)  # 백만원 단위
    # 세무·재무 상세 정보 (국세청 + OpenDART 3개년 + 공공데이터/설문)
    tax_status = Column(String(40), default="")  # 계속사업자 | 휴업자 | 폐업자 | 미등록
    tax_type = Column(String(120), default="")  # 부가가치세 일반과세자 등
    nts_checked_at = Column(DateTime(timezone=True), nullable=True)
    corp_cls = Column(String(60), default="")  # 유가증권(KOSPI) | 코스닥(KOSDAQ) | 외감·기타법인 | 비외감·중소
    financial_history = Column(JSON, default=list)  # [{year, revenue_krw_million, operating_profit_krw_million, revenue_range, employee_count, sleeptech_employee_count, source}]
    website = Column(String(255), default="")
    company_phone = Column(String(160), default="")
    company_email = Column(String(160), default="")
    contact_name = Column(String(80), default="")
    contact_email = Column(String(160), default="")
    contact_phone = Column(String(120), default="")

    # 슬립테크 기술·사업화 정보
    primary_category = Column(String(60), default="SLEEP_MONITORING", index=True)
    related_industries = Column(String(255), default="")  # 쉼표 구분 (의료기기, ICT 등)
    business_features = Column(Text, default="")  # 주요 기술 및 사업 특징
    core_tech = Column(Text, default="")
    main_products = Column(Text, default="")
    business_stage = Column(String(40), default="COMMERCIAL", index=True)
    patent_count = Column(Integer, default=0)
    patent_highlights = Column(Text, default="")
    patent_records = Column(JSON, default=list)  # KIPRIS 건별 특허 목록 [{application_number, application_date, title, status, ipc, is_sleeptech, is_recent_3y, link}]
    rnd_track_record = Column(Text, default="")
    rnd_records = Column(JSON, default=list)  # NTIS 건별 국가R&D 목록 [{project_no, year, ministry, title, is_sleeptech, is_recent_3y, link}]
    certifications = Column(String(255), default="")  # 식약처, FDA, CE, KC 등
    domestic_revenue_note = Column(Text, default="")

    # 해외진출 및 국제협력 역량
    has_global_exp = Column(Boolean, default=False)
    global_exp_countries = Column(String(200), default="")
    target_countries = Column(String(200), default="")
    international_interest = Column(String(20), default="MEDIUM")  # HIGH | MEDIUM | LOW
    global_fit_score = Column(Integer, default=0)

    # AI 자동 요약·분류 및 슬립테크 기업활동 여부 검증
    data_source = Column(String(255), default="수기등록")
    discovery_sources = Column(JSON, default=list)  # 발굴처별 기록 [{channel, label, url, note}]
    source_urls = Column(JSON, default=list)
    ai_summary = Column(Text, default="")
    sleeptech_relevance_score = Column(Integer, default=0)  # 0~100
    activity_status = Column(
        String(30), default="UNVERIFIED", index=True
    )  # UNVERIFIED | ACTIVE_SLEEPTECH | NEEDS_REVIEW | NON_SLEEPTECH | INACTIVE
    evidence_checklist = Column(
        JSON,
        default=lambda: {
            "homepage_product": False,
            "patent_recent_3y": False,
            "rnd_recent_3y": False,
            "association_or_exhibition": False,
            "active_business_status": False,
        },
    )
    activity_evidence_note = Column(Text, default="")
    exclusion_reason = Column(String(255), default="")
    survey_excluded = Column(Boolean, default=False, index=True)
    survey_exclude_reason = Column(String(200), default="")
    verify_status = Column(String(20), default="DRAFT", index=True)  # DRAFT | VERIFIED
    verified_by = Column(String(80), default="")
    verified_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    products = relationship("CompanyProduct", back_populates="company", cascade="all, delete-orphan")
    invitations = relationship("SurveyInvitation", back_populates="company", cascade="all, delete-orphan")
    matching_notes = relationship("MatchingNote", back_populates="company", cascade="all, delete-orphan")


class CompanyProduct(Base):
    __tablename__ = "company_products"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    product_name = Column(String(160), nullable=False)
    category = Column(String(60), default="")
    description = Column(Text, default="")
    cert_status = Column(String(120), default="")
    stage = Column(String(40), default="COMMERCIAL")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company", back_populates="products")


class DiscoveryJob(Base):
    __tablename__ = "discovery_jobs"

    id = Column(Integer, primary_key=True, index=True)
    source_type = Column(String(40), nullable=False)  # HOMEPAGE | PATENT | RND | ASSOCIATION | EXHIBITION | MULTI
    query_keyword = Column(String(255), default="")
    input_payload = Column(JSON, default=dict)
    status = Column(String(20), default="COMPLETED")  # RUNNING | COMPLETED | FAILED
    engine_used = Column(String(60), default="local_domain_engine")
    found_count = Column(Integer, default=0)
    active_count = Column(Integer, default=0)
    created_by = Column(String(80), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    candidates = relationship("DiscoveryCandidate", back_populates="job", cascade="all, delete-orphan")


class DiscoveryCandidate(Base):
    __tablename__ = "discovery_candidates"

    id = Column(Integer, primary_key=True, index=True)
    job_id = Column(Integer, ForeignKey("discovery_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    company_name = Column(String(160), nullable=False, index=True)
    business_reg_no = Column(String(40), default="")
    website = Column(String(255), default="")
    region_sido = Column(String(40), default="")
    source_type = Column(String(40), nullable=False)  # HOMEPAGE | PATENT | RND | ASSOCIATION | EXHIBITION
    source_label = Column(String(160), default="")
    source_url = Column(String(500), default="")
    raw_snippet = Column(Text, default="")

    # AI 자동 요약·분류·슬립테크 활동 여부 판정 결과
    ai_summary = Column(Text, default="")
    predicted_category = Column(String(60), default="SLEEP_MONITORING")
    predicted_stage = Column(String(40), default="COMMERCIAL")
    extracted_tech = Column(Text, default="")
    extracted_products = Column(Text, default="")
    patent_count_found = Column(Integer, default=0)
    rnd_projects_found = Column(Text, default="")
    relevance_score = Column(Integer, default=0)  # 0~100
    predicted_activity = Column(
        String(30), default="NEEDS_REVIEW"
    )  # ACTIVE_SLEEPTECH | NEEDS_REVIEW | NON_SLEEPTECH | INACTIVE
    activity_rationale = Column(Text, default="")
    evidence_checklist = Column(JSON, default=dict)
    matched_keywords = Column(JSON, default=list)

    is_duplicate = Column(Boolean, default=False)
    duplicate_company_id = Column(Integer, nullable=True)
    review_status = Column(String(20), default="PENDING", index=True)  # PENDING | APPROVED | REJECTED
    rejection_reason = Column(String(255), default="")
    promoted_company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    job = relationship("DiscoveryJob", back_populates="candidates")


class Survey(Base):
    __tablename__ = "surveys"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, default="")
    status = Column(String(20), default="ACTIVE")  # DRAFT | ACTIVE | CLOSED
    opens_at = Column(DateTime(timezone=True), default=utcnow)
    closes_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    invitations = relationship("SurveyInvitation", back_populates="survey", cascade="all, delete-orphan")


class SurveyInvitation(Base):
    __tablename__ = "survey_invitations"

    id = Column(Integer, primary_key=True, index=True)
    survey_id = Column(Integer, ForeignKey("surveys.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    token = Column(String(64), unique=True, nullable=False, index=True)
    respondent_name = Column(String(80), default="")
    respondent_email = Column(String(120), default="")
    status = Column(String(20), default="PENDING", index=True)  # PENDING | IN_PROGRESS | SUBMITTED
    submitted_at = Column(DateTime(timezone=True), nullable=True)
    email_status = Column(String(20), default="NOT_SENT", index=True)  # NOT_SENT | SENT | FAILED
    email_send_count = Column(Integer, default=0)
    last_sent_at = Column(DateTime(timezone=True), nullable=True)
    last_sent_to = Column(String(255), default="")
    last_email_error = Column(String(500), default="")
    # 설문 진행관리 (메일발송 -> 전화통화 -> 접수확인 -> 설문완료 + 진행/통화 메모)
    phone_called = Column(Boolean, default=False)
    phone_called_at = Column(DateTime(timezone=True), nullable=True)
    receipt_confirmed = Column(Boolean, default=False)
    receipt_confirmed_at = Column(DateTime(timezone=True), nullable=True)
    progress_memo = Column(Text, default="")
    progress_updated_by = Column(String(120), default="")
    progress_updated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    survey = relationship("Survey", back_populates="invitations")
    company = relationship("Company", back_populates="invitations")
    response = relationship("SurveyResponse", back_populates="invitation", uselist=False, cascade="all, delete-orphan")


class SurveyEmailLog(Base):
    __tablename__ = "survey_email_logs"

    id = Column(Integer, primary_key=True, index=True)
    survey_id = Column(Integer, ForeignKey("surveys.id", ondelete="CASCADE"), nullable=False, index=True)
    invitation_id = Column(Integer, ForeignKey("survey_invitations.id", ondelete="SET NULL"), nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    company_name = Column(String(160), default="")
    dispatch_type = Column(String(20), nullable=False, index=True)  # TEST | BATCH | SELECTED | REMIND | RETRY
    batch_id = Column(String(40), default="", index=True)
    recipient_email = Column(String(255), default="")
    subject = Column(String(255), default="")
    status = Column(String(20), nullable=False, index=True)  # SENT | FAILED | SKIPPED
    error_message = Column(String(500), default="")
    sent_by = Column(String(120), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, index=True)


class SurveyResponse(Base):
    __tablename__ = "survey_responses"

    id = Column(Integer, primary_key=True, index=True)
    invitation_id = Column(Integer, ForeignKey("survey_invitations.id", ondelete="CASCADE"), unique=True, nullable=False)
    respondent_name = Column(String(80), default="")
    respondent_position = Column(String(80), default="")
    respondent_phone = Column(String(255), default="")
    respondent_email = Column(String(255), default="")

    # 과업지시서 설문 항목
    confirmed_category = Column(String(60), default="")
    confirmed_stage = Column(String(40), default="")
    core_products_text = Column(Text, default="")
    pain_points = Column(JSON, default=list)  # ["RND", "PROTOTYPE", "CLINICAL", "DATA", "CERT", "MARKETING", "FUNDING"]
    pain_point_scores = Column(JSON, default=dict)  # {"RND": 4, "CERT": 5, ...}
    pain_point_detail = Column(Text, default="")
    cert_clinical_issues = Column(Text, default="")

    has_global_exp = Column(Boolean, default=False)
    global_exp_detail = Column(String(255), default="")
    target_regions = Column(JSON, default=list)  # ["북미", "유럽", "일본", "동남아", "중동", "중국"]
    global_demands = Column(JSON, default=list)  # ["해외파트너발굴", "현지실증", "기술협력", "판로개척", "해외인증지원"]
    program_interest = Column(String(20), default="MEDIUM")  # HIGH | MEDIUM | LOW
    needed_supports = Column(Text, default="")
    sleeptech_activity_confirmed = Column(Boolean, default=True)
    answers_json = Column(JSON, default=dict)  # 구글 설문지 Q1-1~Q19 + 개인정보동의 전 문항 원본 JSON
    submitted_channel = Column(String(20), default="ONLINE")  # ONLINE | OFFLINE_PROXY
    submitted_at = Column(DateTime(timezone=True), default=utcnow)

    invitation = relationship("SurveyInvitation", back_populates="response")


class MatchingNote(Base):
    __tablename__ = "matching_notes"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    partner_type = Column(String(30), default="GLOBAL")  # INDUSTRY | UNIV | RESEARCH | HOSPITAL | GLOBAL
    title = Column(String(160), nullable=False)
    content = Column(Text, default="")
    status = Column(String(30), default="CANDIDATE")  # CANDIDATE | CONTACTED | MATCHED | HOLD
    created_by = Column(String(80), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company", back_populates="matching_notes")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    user_email = Column(String(120), default="")
    action = Column(String(60), nullable=False, index=True)
    target_type = Column(String(60), default="")
    target_id = Column(String(60), default="")
    detail = Column(String(500), default="")
    ip_address = Column(String(64), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, index=True)
