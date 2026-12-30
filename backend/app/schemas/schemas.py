from datetime import datetime
from typing import Any
from pydantic import BaseModel, ConfigDict, Field


# --- Auth ---
class LoginRequest(BaseModel):
    email: str
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: str
    name: str
    role: str
    organization: str
    security_pledged: bool
    is_active: bool
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class UserCreate(BaseModel):
    email: str
    name: str
    password: str = Field(min_length=8)
    role: str = "RESEARCHER"
    organization: str = "창원산업진흥원"
    security_pledged: bool = True


class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


class UserStatusUpdate(BaseModel):
    is_active: bool


class AdminResetPasswordRequest(BaseModel):
    new_password: str = Field(min_length=8)


# --- Taxonomy ---
class TaxonomyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    group_code: str
    code: str
    label: str
    description: str
    sort_order: int
    is_active: bool


class TaxonomyCreate(BaseModel):
    group_code: str
    code: str
    label: str
    description: str = ""
    sort_order: int = 0


# --- Company & Products ---
class ProductCreate(BaseModel):
    product_name: str
    category: str = ""
    description: str = ""
    cert_status: str = ""
    stage: str = "COMMERCIAL"


class ProductOut(ProductCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    company_id: int


class MatchingNoteCreate(BaseModel):
    partner_type: str = "GLOBAL"
    title: str
    content: str = ""
    status: str = "CANDIDATE"


class MatchingNoteOut(MatchingNoteCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    company_id: int
    created_by: str
    created_at: datetime


class DiscoverySourceRecord(BaseModel):
    channel: str  # 협회 | 박람회 | KIPRIS 특허 | NTIS R&D | 보도/문헌 | 홈페이지 | 기타
    label: str
    url: str = ""
    note: str = ""


class CompanyBase(BaseModel):
    seq_no: int | None = None
    name: str
    business_reg_no: str | None = None
    ceo_name: str = ""
    region_sido: str = ""
    region_sigungu: str = ""
    address: str = ""
    founded_year: int | None = None
    company_size: str = "SME"
    employee_count: int | None = None
    sleeptech_employee_count: int | None = None
    revenue_krw_million: int | None = None
    tax_status: str = ""
    tax_type: str = ""
    nts_checked_at: datetime | None = None
    corp_cls: str = ""
    financial_history: list[dict[str, Any]] = Field(default_factory=list)
    website: str = ""
    company_phone: str = ""
    company_email: str = ""
    contact_name: str = ""
    contact_email: str = ""
    contact_phone: str = ""
    primary_category: str = "SLEEP_MONITORING"
    related_industries: str = ""
    business_features: str = ""
    core_tech: str = ""
    main_products: str = ""
    business_stage: str = "COMMERCIAL"
    patent_count: int = 0
    patent_highlights: str = ""
    patent_records: list[dict[str, Any]] = Field(default_factory=list)
    rnd_track_record: str = ""
    rnd_records: list[dict[str, Any]] = Field(default_factory=list)
    certifications: str = ""
    domestic_revenue_note: str = ""
    has_global_exp: bool = False
    global_exp_countries: str = ""
    target_countries: str = ""
    international_interest: str = "MEDIUM"
    data_source: str = "수기등록"
    discovery_sources: list[dict[str, Any]] = Field(default_factory=list)
    source_urls: list[str] = Field(default_factory=list)
    ai_summary: str = ""
    sleeptech_relevance_score: int = 0
    activity_status: str = "UNVERIFIED"
    evidence_checklist: dict[str, bool] = Field(
        default_factory=lambda: {
            "homepage_product": False,
            "patent_recent_3y": False,
            "rnd_recent_3y": False,
            "association_or_exhibition": False,
            "active_business_status": False,
        }
    )
    activity_evidence_note: str = ""
    exclusion_reason: str = ""
    survey_excluded: bool = False
    survey_exclude_reason: str = ""
    verify_status: str = "DRAFT"


class CompanyCreate(CompanyBase):
    pass


class CompanyUpdate(BaseModel):
    name: str | None = None
    business_reg_no: str | None = None
    ceo_name: str | None = None
    region_sido: str | None = None
    region_sigungu: str | None = None
    address: str | None = None
    founded_year: int | None = None
    company_size: str | None = None
    employee_count: int | None = None
    sleeptech_employee_count: int | None = None
    revenue_krw_million: int | None = None
    tax_status: str | None = None
    tax_type: str | None = None
    corp_cls: str | None = None
    financial_history: list[dict[str, Any]] | None = None
    website: str | None = None
    company_phone: str | None = None
    company_email: str | None = None
    contact_name: str | None = None
    contact_email: str | None = None
    contact_phone: str | None = None
    primary_category: str | None = None
    related_industries: str | None = None
    business_features: str | None = None
    core_tech: str | None = None
    main_products: str | None = None
    business_stage: str | None = None
    patent_count: int | None = None
    patent_highlights: str | None = None
    patent_records: list[dict[str, Any]] | None = None
    rnd_track_record: str | None = None
    rnd_records: list[dict[str, Any]] | None = None
    certifications: str | None = None
    domestic_revenue_note: str | None = None
    has_global_exp: bool | None = None
    global_exp_countries: str | None = None
    target_countries: str | None = None
    international_interest: str | None = None
    data_source: str | None = None
    discovery_sources: list[dict[str, Any]] | None = None
    source_urls: list[str] | None = None
    ai_summary: str | None = None
    sleeptech_relevance_score: int | None = None
    activity_status: str | None = None
    evidence_checklist: dict[str, bool] | None = None
    activity_evidence_note: str | None = None
    exclusion_reason: str | None = None
    survey_excluded: bool | None = None
    survey_exclude_reason: str | None = None
    verify_status: str | None = None


class SurveyExclusionItem(BaseModel):
    company_id: int
    survey_excluded: bool
    survey_exclude_reason: str = ""


class SurveyExclusionSaveRequest(BaseModel):
    items: list[SurveyExclusionItem] = Field(default_factory=list)


class ActivityVerifyRequest(BaseModel):
    activity_status: str  # ACTIVE_SLEEPTECH | NEEDS_REVIEW | NON_SLEEPTECH | INACTIVE
    evidence_checklist: dict[str, bool]
    activity_evidence_note: str = ""
    exclusion_reason: str = ""
    verify_status: str = "VERIFIED"


class CompanySurveySummary(BaseModel):
    invitation_id: int | None = None
    survey_id: int | None = None
    survey_title: str = ""
    token: str = ""
    survey_url: str = ""
    status: str = "NONE"  # NONE | PENDING | IN_PROGRESS | SUBMITTED
    submitted_at: datetime | None = None
    email_status: str = "NOT_SENT"
    phone_called: bool = False
    receipt_confirmed: bool = False
    progress_memo: str = ""
    progress_updated_by: str = ""
    progress_updated_at: datetime | None = None
    response: dict[str, Any] | None = None


class CompanyOut(CompanyBase):
    model_config = ConfigDict(from_attributes=True)
    id: int
    global_fit_score: int
    verified_by: str
    verified_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    products: list[ProductOut] = Field(default_factory=list)
    matching_notes: list[MatchingNoteOut] = Field(default_factory=list)
    survey_summary: CompanySurveySummary = Field(default_factory=CompanySurveySummary)


# --- AI Discovery ---
class DiscoveryRunRequest(BaseModel):
    source_type: str = "MULTI"  # HOMEPAGE | PATENT | RND | ASSOCIATION | EXHIBITION | MULTI
    query_keyword: str = "슬립테크"
    urls: list[str] = Field(default_factory=list)
    raw_entries: str = ""  # 협회 회원사/전시박람회 기업목록 붙여넣기 텍스트
    use_live_fetch: bool = True


class DiscoveryCandidateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    job_id: int
    company_name: str
    business_reg_no: str
    website: str
    region_sido: str
    source_type: str
    source_label: str
    source_url: str
    raw_snippet: str
    ai_summary: str
    predicted_category: str
    predicted_stage: str
    extracted_tech: str
    extracted_products: str
    patent_count_found: int
    rnd_projects_found: str
    relevance_score: int
    predicted_activity: str
    activity_rationale: str
    evidence_checklist: dict[str, Any]
    matched_keywords: list[str]
    is_duplicate: bool
    duplicate_company_id: int | None = None
    review_status: str
    rejection_reason: str
    promoted_company_id: int | None = None
    created_at: datetime


class DiscoveryJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    source_type: str
    query_keyword: str
    status: str
    engine_used: str
    found_count: int
    active_count: int
    created_by: str
    created_at: datetime
    candidates: list[DiscoveryCandidateOut] = Field(default_factory=list)


class CandidateReviewRequest(BaseModel):
    action: str  # APPROVE | REJECT
    activity_status: str | None = None
    primary_category: str | None = None
    rejection_reason: str = ""


# --- Surveys ---
class SurveyCreate(BaseModel):
    title: str
    description: str = ""
    status: str = "ACTIVE"


class SurveyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    title: str
    description: str
    status: str
    opens_at: datetime
    closes_at: datetime | None = None
    created_at: datetime
    invitation_count: int = 0
    submitted_count: int = 0


class InvitationBatchCreate(BaseModel):
    company_ids: list[int]


class SurveyResponseIn(BaseModel):
    respondent_name: str = ""
    respondent_position: str = ""
    respondent_phone: str = ""
    respondent_email: str = ""
    confirmed_category: str = ""
    confirmed_stage: str = ""
    core_products_text: str = ""
    pain_points: list[str] = Field(default_factory=list)
    pain_point_scores: dict[str, int] = Field(default_factory=dict)
    pain_point_detail: str = ""
    cert_clinical_issues: str = ""
    has_global_exp: bool = False
    global_exp_detail: str = ""
    target_regions: list[str] = Field(default_factory=list)
    global_demands: list[str] = Field(default_factory=list)
    program_interest: str = "MEDIUM"
    needed_supports: str = ""
    sleeptech_activity_confirmed: bool = True
    answers_json: dict[str, Any] = Field(default_factory=dict)
    submitted_channel: str = "ONLINE"
    # 공개 설문 다층 봇 방어 필드 (DB 비저장)
    hp_website: str | None = None
    form_elapsed_ms: int | None = None


class SurveyResponseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    invitation_id: int
    respondent_name: str = ""
    respondent_position: str = ""
    respondent_phone: str = ""
    respondent_email: str = ""
    confirmed_category: str = ""
    confirmed_stage: str = ""
    core_products_text: str = ""
    pain_points: list[str] = Field(default_factory=list)
    pain_point_scores: dict[str, int] = Field(default_factory=dict)
    pain_point_detail: str = ""
    cert_clinical_issues: str = ""
    has_global_exp: bool = False
    global_exp_detail: str = ""
    target_regions: list[str] = Field(default_factory=list)
    global_demands: list[str] = Field(default_factory=list)
    program_interest: str = "MEDIUM"
    needed_supports: str = ""
    sleeptech_activity_confirmed: bool = True
    answers_json: dict[str, Any] = Field(default_factory=dict)
    submitted_channel: str = "ONLINE"
    submitted_at: datetime


class InvitationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    survey_id: int
    company_id: int
    company_name: str = ""
    company_phone: str = ""
    token: str
    survey_url: str = ""
    respondent_name: str
    respondent_email: str
    company_email: str = ""
    has_valid_email: bool = False
    status: str
    submitted_at: datetime | None = None
    email_status: str = "NOT_SENT"
    email_send_count: int = 0
    last_sent_at: datetime | None = None
    last_sent_to: str = ""
    last_email_error: str = ""
    phone_called: bool = False
    phone_called_at: datetime | None = None
    receipt_confirmed: bool = False
    receipt_confirmed_at: datetime | None = None
    progress_memo: str = ""
    progress_updated_by: str = ""
    progress_updated_at: datetime | None = None
    progress_stage: str = "NOT_STARTED"  # NOT_STARTED | EMAIL_SENT | PHONE_CALLED | RECEIPT_CONFIRMED | SUBMITTED
    survey_excluded: bool = False
    survey_exclude_reason: str = ""
    response: SurveyResponseOut | None = None


class InvitationProgressUpdate(BaseModel):
    phone_called: bool | None = None
    receipt_confirmed: bool | None = None
    progress_memo: str | None = None


class SurveyEmailTestRequest(BaseModel):
    to_email: str
    subject: str = ""
    body: str = ""
    company_id: int | None = None


class SurveyEmailDispatchRequest(BaseModel):
    mode: str = "BATCH_UNSENT"  # BATCH_UNSENT | SELECTED | REMIND | RETRY_FAILED
    invitation_ids: list[int] = Field(default_factory=list)
    subject: str = ""
    body: str = ""
    skip_submitted: bool = True
    run_async: bool = True


class SurveyEmailLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    survey_id: int
    invitation_id: int | None = None
    company_id: int | None = None
    company_name: str = ""
    dispatch_type: str
    batch_id: str = ""
    recipient_email: str = ""
    subject: str = ""
    status: str
    error_message: str = ""
    sent_by: str = ""
    created_at: datetime


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    user_email: str
    action: str
    target_type: str
    target_id: str
    detail: str
    ip_address: str
    created_at: datetime
