export interface User {
  id: number;
  email: string;
  name: string;
  role: 'ADMIN' | 'RESEARCHER' | 'VIEWER';
  organization: string;
  security_pledged: boolean;
  is_active: boolean;
}

export interface EvidenceChecklist {
  homepage_product: boolean;
  patent_recent_3y: boolean;
  rnd_recent_3y: boolean;
  association_or_exhibition: boolean;
  active_business_status: boolean;
}

export interface DiscoverySourceRecord {
  channel: string;
  label: string;
  url?: string;
  note?: string;
}

export interface PatentRecord {
  application_number: string;
  application_date: string;
  title: string;
  status: string;
  ipc: string;
  is_sleeptech: boolean;
  is_recent_3y: boolean;
  link: string;
}

export interface RndRecord {
  project_no: string;
  year: string;
  ministry: string;
  title: string;
  is_sleeptech: boolean;
  is_recent_3y: boolean;
  link: string;
}

export interface CompanyProduct {
  id: number;
  company_id: number;
  product_name: string;
  category: string;
  description: string;
  cert_status: string;
  stage: string;
}

export interface MatchingNote {
  id: number;
  company_id: number;
  partner_type: string;
  title: string;
  content: string;
  status: string;
  created_by: string;
  created_at: string;
}

export interface SurveyResponseData {
  id: number;
  invitation_id: number;
  respondent_name: string;
  respondent_position: string;
  respondent_phone: string;
  respondent_email: string;
  confirmed_category: string;
  confirmed_stage: string;
  core_products_text: string;
  pain_points: string[];
  pain_point_scores: Record<string, number>;
  pain_point_detail: string;
  cert_clinical_issues: string;
  has_global_exp: boolean;
  global_exp_detail: string;
  target_regions: string[];
  global_demands: string[];
  program_interest: string;
  needed_supports: string;
  sleeptech_activity_confirmed: boolean;
  answers_json?: Record<string, any>;
  submitted_channel: string;
  submitted_at: string;
}

export interface CompanySurveySummary {
  invitation_id: number | null;
  survey_id: number | null;
  survey_title: string;
  token: string;
  survey_url: string;
  status: 'NONE' | 'PENDING' | 'IN_PROGRESS' | 'SUBMITTED';
  submitted_at: string | null;
  email_status?: string;
  phone_called?: boolean;
  receipt_confirmed?: boolean;
  progress_memo?: string;
  progress_updated_by?: string;
  progress_updated_at?: string | null;
  response: SurveyResponseData | null;
}

export interface FinancialYearRecord {
  year: number;
  revenue_krw_million?: number | null;
  operating_profit_krw_million?: number | null;
  revenue_range?: string;
  employee_count?: number | null;
  sleeptech_employee_count?: number | null;
  source?: string;
}

export interface Company {
  id: number;
  seq_no: number | null;
  name: string;
  business_reg_no: string | null;
  ceo_name: string;
  region_sido: string;
  region_sigungu: string;
  address: string;
  founded_year: number | null;
  company_size: string;
  employee_count: number | null;
  sleeptech_employee_count?: number | null;
  revenue_krw_million: number | null;
  tax_status?: string;
  tax_type?: string;
  nts_checked_at?: string | null;
  corp_cls?: string;
  financial_history?: FinancialYearRecord[];
  website: string;
  company_phone: string;
  company_email: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  primary_category: string;
  related_industries: string;
  business_features: string;
  core_tech: string;
  main_products: string;
  business_stage: string;
  patent_count: number;
  patent_highlights: string;
  patent_records?: PatentRecord[];
  rnd_track_record: string;
  rnd_records?: RndRecord[];
  certifications: string;
  domestic_revenue_note: string;
  has_global_exp: boolean;
  global_exp_countries: string;
  target_countries: string;
  international_interest: string;
  global_fit_score: number;
  data_source: string;
  discovery_sources: DiscoverySourceRecord[];
  source_urls: string[];
  ai_summary: string;
  sleeptech_relevance_score: number;
  activity_status: 'ACTIVE_SLEEPTECH' | 'NEEDS_REVIEW' | 'UNVERIFIED' | 'NON_SLEEPTECH' | 'INACTIVE';
  evidence_checklist: EvidenceChecklist;
  activity_evidence_note: string;
  exclusion_reason: string;
  survey_excluded?: boolean;
  survey_exclude_reason?: string;
  verify_status: 'DRAFT' | 'VERIFIED';
  verified_by: string;
  verified_at: string | null;
  products: CompanyProduct[];
  matching_notes: MatchingNote[];
  survey_summary: CompanySurveySummary;
}

export interface DiscoveryCandidate {
  id: number;
  job_id: number;
  company_name: string;
  website: string;
  region_sido: string;
  source_type: string;
  source_label: string;
  source_url: string;
  raw_snippet: string;
  ai_summary: string;
  predicted_category: string;
  predicted_stage: string;
  extracted_tech: string;
  extracted_products: string;
  patent_count_found: number;
  rnd_projects_found: string;
  relevance_score: number;
  predicted_activity: string;
  activity_rationale: string;
  evidence_checklist: Record<string, boolean>;
  matched_keywords: string[];
  is_duplicate: boolean;
  duplicate_company_id: number | null;
  review_status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejection_reason: string;
  promoted_company_id: number | null;
}

export interface DiscoveryJob {
  id: number;
  source_type: string;
  query_keyword: string;
  status: string;
  engine_used: string;
  found_count: number;
  active_count: number;
  created_by: string;
  created_at: string;
  candidates: DiscoveryCandidate[];
}

export interface Survey {
  id: number;
  title: string;
  description: string;
  status: string;
  invitation_count: number;
  submitted_count: number;
}

export type SurveyProgressStage =
  | 'NOT_STARTED'
  | 'EMAIL_SENT'
  | 'PHONE_CALLED'
  | 'RECEIPT_CONFIRMED'
  | 'SUBMITTED';

export interface SurveyInvitation {
  id: number;
  survey_id: number;
  company_id: number;
  company_name: string;
  company_phone: string;
  token: string;
  survey_url: string;
  respondent_name: string;
  respondent_email: string;
  company_email: string;
  has_valid_email: boolean;
  status: string;
  submitted_at: string | null;
  email_status: 'NOT_SENT' | 'SENT' | 'FAILED' | string;
  email_send_count: number;
  last_sent_at: string | null;
  last_sent_to: string;
  last_email_error: string;
  phone_called: boolean;
  phone_called_at: string | null;
  receipt_confirmed: boolean;
  receipt_confirmed_at: string | null;
  progress_memo: string;
  progress_updated_by: string;
  progress_updated_at: string | null;
  progress_stage: SurveyProgressStage | string;
  survey_excluded?: boolean;
  survey_exclude_reason?: string;
  response?: SurveyResponseData | null;
}

export interface EmailDispatchJob {
  batch_id: string;
  survey_id: number;
  dispatch_type: string;
  status: 'RUNNING' | 'COMPLETED' | 'CANCELLED' | 'FAILED' | string;
  total: number;
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
  current_company: string;
  started_by: string;
  started_at: string;
  finished_at: string | null;
  cancel_requested: boolean;
}

export interface SurveyEmailStatus {
  survey_id: number;
  survey_title: string;
  public_base_url: string;
  smtp: {
    configured: boolean;
    host: string;
    port: number;
    use_ssl: boolean;
    use_tls: boolean;
    from_name: string;
    from_email: string;
    reply_to: string;
    send_delay_seconds: number;
  };
  templates: {
    default_subject: string;
    default_body: string;
    remind_subject: string;
    remind_body: string;
  };
  summary: {
    total_invitations: number;
    excluded_count?: number;
    with_email: number;
    without_email: number;
    not_sent_eligible: number;
    sent_count: number;
    failed_count: number;
    remind_eligible: number;
    submitted_count: number;
    phone_called_count?: number;
    receipt_confirmed_count?: number;
  };
  active_job: EmailDispatchJob | null;
}

export interface SurveyEmailLog {
  id: number;
  survey_id: number;
  invitation_id: number | null;
  company_id: number | null;
  company_name: string;
  dispatch_type: string;
  batch_id: string;
  recipient_email: string;
  subject: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED' | string;
  error_message: string;
  sent_by: string;
  created_at: string;
}

export const CATEGORY_LABELS: Record<string, string> = {
  SLEEP_ENVIRONMENT: '스마트 침구·수면환경 개선',
  AI_SLEEP_ANALYSIS: 'AI·뇌과학·수면 소프트웨어',
  MEDICAL_DEVICE: '수면장애 진단·치료 의료기기',
  BIO_PHARMA_FOOD: '수면 건기식·바이오·치유소재',
  SLEEP_MONITORING: '수면 측정·모니터링 센서/기기',
  DIGITAL_HEALTH: '디지털 헬스케어·DTx',
  OTHER_RELATED: '기타 연관 산업',
};

export const STAGE_LABELS: Record<string, string> = {
  RND: '연구개발(R&D)',
  PROTOTYPE: '시제품 제작',
  CLINICAL: '임상·실증',
  CERT: '인증·인허가',
  COMMERCIAL: '국내 상용화',
  GLOBAL: '해외 진출·수출',
};

export const SIZE_LABELS: Record<string, string> = {
  STARTUP: '스타트업',
  SME: '중소기업',
  MID: '중견기업',
  LARGE: '대기업',
};

export const SURVEY_EXCLUDE_REASONS = [
  '대기업',
  '금융·보험사',
  '제약회사',
  '식품회사',
  '화장품',
  '중복법인',
  '이메일 누락',
  '기타',
] as const;

export function getAutoSurveyExcludeReason(c: {
  company_size?: string;
  company_email?: string;
  contact_email?: string;
}): string {
  if (c.company_size === 'LARGE') return '대기업';
  if (!(c.company_email || c.contact_email || '').trim()) return '이메일 누락';
  return '';
}

export const ACTIVITY_META: Record<string, { label: string; badge: string }> = {
  ACTIVE_SLEEPTECH: { label: '슬립테크 활동 확인', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  NEEDS_REVIEW: { label: '추가 확인 필요', badge: 'bg-amber-100 text-amber-800 border-amber-200' },
  UNVERIFIED: { label: '미검증', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
  NON_SLEEPTECH: { label: '비슬립테크(제외)', badge: 'bg-rose-100 text-rose-800 border-rose-200' },
  INACTIVE: { label: '활동 중단·휴폐업', badge: 'bg-zinc-200 text-zinc-700 border-zinc-300' },
};

export const SOURCE_LABELS: Record<string, string> = {
  MULTI: '전체 5대 소스 통합',
  HOMEPAGE: '기업 홈페이지 검색',
  PATENT: '특허 검색 (KIPRIS)',
  RND: '연구개발과제 (NTIS)',
  ASSOCIATION: '협회 회원사 검색',
  EXHIBITION: '전시박람회 참가기업',
};

export const CHANNEL_BADGE_STYLES: Record<string, string> = {
  '협회': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  '박람회': 'bg-sky-50 text-sky-700 border-sky-200',
  'KIPRIS 특허': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'NTIS R&D': 'bg-purple-50 text-purple-700 border-purple-200',
  '공시(DART)': 'bg-teal-50 text-teal-700 border-teal-200',
  '보도/문헌': 'bg-amber-50 text-amber-700 border-amber-200',
  '홈페이지': 'bg-slate-100 text-slate-700 border-slate-200',
  '기타': 'bg-zinc-100 text-zinc-700 border-zinc-200',
};

export const PAIN_POINT_LABELS: Record<string, string> = {
  RND: '연구개발(R&D) 기술고도화',
  PROTOTYPE: '시제품 제작·시험평가',
  CLINICAL: '임상·실증 인프라 부족',
  DATA: '수면 데이터 확보·활용',
  CERT: '국내외 인증·인허가(식약처/FDA/CE)',
  MARKETING: '국내외 판로개척·마케팅',
  FUNDING: '사업화·해외진출 자금',
};
