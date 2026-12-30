import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FlaskConical,
  Globe,
  Landmark,
  Loader2,
  Mail,
  MapPin,
  Phone,
  PhoneCall,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import {
  ACTIVITY_META,
  CATEGORY_LABELS,
  CHANNEL_BADGE_STYLES,
  Company,
  EvidenceChecklist,
  FinancialYearRecord,
  PAIN_POINT_LABELS,
  SIZE_LABELS,
  STAGE_LABELS,
  SURVEY_EXCLUDE_REASONS,
  getAutoSurveyExcludeReason,
} from '../types';

const DEFAULT_FIN_YEARS = [2023, 2024, 2025];

const QUICK_MEMO_CHIPS = [
  '담당자 통화 완료 (메일 접수 확인)',
  '부재중 (재통화 필요)',
  '이메일 주소 변경·재발송 요청',
  '이번 주 내 설문 참여 예정',
  '담당자 부서 전달 완료',
  '참여 보류/거절',
];

function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function buildEditableFinancialRows(records?: FinancialYearRecord[]): FinancialYearRecord[] {
  const byYear = new Map<number, FinancialYearRecord>();
  for (const y of DEFAULT_FIN_YEARS) {
    byYear.set(y, {
      year: y,
      revenue_krw_million: null,
      operating_profit_krw_million: null,
      revenue_range: '',
      employee_count: null,
      sleeptech_employee_count: null,
      source: '',
    });
  }
  for (const r of records || []) {
    if (!r || !r.year) continue;
    const y = Number(r.year);
    if (!Number.isFinite(y)) continue;
    byYear.set(y, {
      year: y,
      revenue_krw_million: r.revenue_krw_million ?? null,
      operating_profit_krw_million: r.operating_profit_krw_million ?? null,
      revenue_range: r.revenue_range || '',
      employee_count: r.employee_count ?? null,
      sleeptech_employee_count: r.sleeptech_employee_count ?? null,
      source: r.source || '',
    });
  }
  return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
}

const DEFAULT_CHECKLIST: EvidenceChecklist = {
  homepage_product: false,
  patent_recent_3y: false,
  rnd_recent_3y: false,
  association_or_exhibition: false,
  active_business_status: true,
};

export default function CompanyDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);

  // 세부정보 편집 폼
  const [form, setForm] = useState<any>({});
  const [finRows, setFinRows] = useState<FinancialYearRecord[]>(buildEditableFinancialRows());
  // 설문진행 · 통화내용 메모 (설문진행 관리 화면과 양방향 동기화)
  const [progPhoneCalled, setProgPhoneCalled] = useState(false);
  const [progReceiptConfirmed, setProgReceiptConfirmed] = useState(false);
  const [progMemo, setProgMemo] = useState('');
  // 활동 검증 상태
  const [verifyStatus, setVerifyStatus] = useState('ACTIVE_SLEEPTECH');
  const [checklist, setChecklist] = useState<EvidenceChecklist>(DEFAULT_CHECKLIST);
  const [evidenceNote, setEvidenceNote] = useState('');
  const [exclusionReason, setExclusionReason] = useState('');

  // 발굴처별 기록 추가 폼
  const [srcChannel, setSrcChannel] = useState('협회');
  const [srcLabel, setSrcLabel] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcNote, setSrcNote] = useState('');

  // 매칭 노트
  const [notePartner, setNotePartner] = useState('GLOBAL');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');

  const syncState = (c: Company) => {
    setCompany(c);
    setForm({
      name: c.name || '',
      business_reg_no: c.business_reg_no || '',
      ceo_name: c.ceo_name || '',
      founded_year: c.founded_year ?? '',
      tax_status: c.tax_status || '',
      tax_type: c.tax_type || '',
      corp_cls: c.corp_cls || '',
      region_sido: c.region_sido || '',
      region_sigungu: c.region_sigungu || '',
      address: c.address || '',
      company_size: c.company_size || 'SME',
      employee_count: c.employee_count ?? '',
      sleeptech_employee_count: c.sleeptech_employee_count ?? '',
      revenue_krw_million: c.revenue_krw_million ?? '',
      website: c.website || '',
      company_phone: c.company_phone || c.contact_phone || '',
      company_email: c.company_email || c.contact_email || '',
      contact_name: c.contact_name || '',
      contact_phone: c.contact_phone || '',
      primary_category: c.primary_category || 'SLEEP_ENVIRONMENT',
      business_stage: c.business_stage || 'COMMERCIAL',
      business_features: c.business_features || '',
      core_tech: c.core_tech || '',
      main_products: c.main_products || '',
      certifications: c.certifications || '',
      rnd_track_record: c.rnd_track_record || '',
      target_countries: c.target_countries || '',
      international_interest: c.international_interest || 'MEDIUM',
      survey_excluded: Boolean(c.survey_excluded),
      survey_exclude_reason: c.survey_exclude_reason || '',
    });
    setFinRows(buildEditableFinancialRows(c.financial_history));
    setProgPhoneCalled(Boolean(c.survey_summary?.phone_called));
    setProgReceiptConfirmed(Boolean(c.survey_summary?.receipt_confirmed));
    setProgMemo(c.survey_summary?.progress_memo || '');
    setVerifyStatus(c.activity_status);
    setChecklist({ ...DEFAULT_CHECKLIST, ...(c.evidence_checklist || {}) });
    setEvidenceNote(c.activity_evidence_note || '');
    setExclusionReason(c.exclusion_reason || '');
  };

  const loadCompany = async () => {
    setLoading(true);
    try {
      const res = await api.get(`/api/companies/${id}`);
      syncState(res.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCompany();
  }, [id]);

  const parseOptionalInt = (v: any): number | null => {
    if (v === '' || v === null || v === undefined) return null;
    const cleaned = String(v).replace(/,/g, '').trim();
    if (!cleaned || cleaned === '-') return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.round(num) : null;
  };

  const updateFinRow = (idx: number, field: keyof FinancialYearRecord, rawVal: string) => {
    setFinRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        if (field === 'revenue_range' || field === 'source') {
          return { ...row, [field]: rawVal };
        }
        if (field === 'year') {
          const y = parseOptionalInt(rawVal);
          return { ...row, year: y ?? row.year };
        }
        return {
          ...row,
          [field]: parseOptionalInt(rawVal),
          source: row.source || '수기입력',
        };
      })
    );
  };

  const addFinYearRow = () => {
    const existingYears = finRows.map((r) => r.year);
    const nextYear = existingYears.length > 0 ? Math.max(...existingYears) + 1 : 2026;
    setFinRows((prev) => [
      ...prev,
      {
        year: nextYear,
        revenue_krw_million: null,
        operating_profit_krw_million: null,
        revenue_range: '',
        employee_count: null,
        sleeptech_employee_count: null,
        source: '수기입력',
      },
    ]);
  };

  const saveSurveyProgressMemo = async (silent = false) => {
    if (!company) return;
    let invId = company.survey_summary?.invitation_id;
    if (!invId) {
      const ensured = await api.post(`/api/companies/${company.id}/ensure-survey`);
      invId = ensured.data?.survey_summary?.invitation_id;
    }
    if (!invId) return;
    await api.patch(`/api/surveys/invitations/${invId}/progress`, {
      phone_called: progPhoneCalled,
      receipt_confirmed: progReceiptConfirmed,
      progress_memo: progMemo,
    });
    if (!silent) {
      const refreshed = await api.get(`/api/companies/${id}`);
      syncState(refreshed.data);
      setNotice('설문진행 상태 및 통화내용 · 진행내용 메모가 저장되었습니다.');
    }
  };

  const appendProgressQuickChip = (chip: string) => {
    const stamp = new Date().toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const line = `[${stamp}] ${chip}`;
    setProgMemo((prev) => (prev.trim() ? `${prev.trim()}\n${line}` : line));
  };

  const handleSaveBasic = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedHistory = finRows
      .filter(
        (r) =>
          r.revenue_krw_million != null ||
          r.operating_profit_krw_million != null ||
          r.employee_count != null ||
          r.sleeptech_employee_count != null ||
          Boolean((r.revenue_range || '').trim())
      )
      .map((r) => ({
        ...r,
        source: r.source || '수기입력',
      }));

    const payload = {
      ...form,
      founded_year: parseOptionalInt(form.founded_year),
      employee_count: parseOptionalInt(form.employee_count),
      sleeptech_employee_count: parseOptionalInt(form.sleeptech_employee_count),
      revenue_krw_million: parseOptionalInt(form.revenue_krw_million),
      survey_excluded: Boolean(form.survey_excluded),
      survey_exclude_reason: form.survey_excluded
        ? form.survey_exclude_reason || getAutoSurveyExcludeReason(form)
        : '',
      financial_history: cleanedHistory,
    };
    await api.patch(`/api/companies/${id}`, payload);
    await saveSurveyProgressMemo(true);
    const refreshed = await api.get(`/api/companies/${id}`);
    syncState(refreshed.data);
    setNotice('기업 기본·세무·통화메모·3개년 재무 및 전체주소 정보가 저장되었습니다.');
  };

  const handleEnrichAddressSingle = async () => {
    setBusyAction('address');
    try {
      const res = await api.post(`/api/companies/${id}/enrich-address`);
      syncState(res.data.company);
      if (res.data.found) {
        setNotice(`[전체주소 최신화 완료] ${res.data.address} (출처: ${res.data.source})`);
      } else {
        setNotice('OpenDART 및 홈페이지에서 도로명/지번 전체주소를 찾지 못했습니다. 직접 입력 후 저장해 주세요.');
      }
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '전체주소 조회 중 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcLabel.trim()) return;
    const res = await api.post(`/api/companies/${id}/discovery-sources`, {
      channel: srcChannel,
      label: srcLabel.trim(),
      url: srcUrl.trim(),
      note: srcNote.trim(),
    });
    syncState(res.data);
    setSrcLabel('');
    setSrcUrl('');
    setSrcNote('');
    setNotice('발굴처별 기록이 추가되었습니다.');
  };

  const handleVerifyActivity = async () => {
    const res = await api.post(`/api/companies/${id}/verify-activity`, {
      activity_status: verifyStatus,
      evidence_checklist: checklist,
      activity_evidence_note: evidenceNote,
      exclusion_reason: exclusionReason,
      verify_status: 'VERIFIED',
    });
    syncState(res.data);
    setNotice('슬립테크 기업활동 여부 검증이 확정 저장되었습니다.');
  };

  const handleNtsStatusVerify = async () => {
    setBusyAction('nts');
    try {
      const res = await api.post(`/api/companies/${id}/nts-status`);
      syncState(res.data.company);
      const st = res.data.nts_status;
      setNotice(
        `[국세청 상태조회 완료] ${st.b_stt || '미등록'} ${st.tax_type ? `(${st.tax_type})` : ''} ${st.end_dt ? `· 일자 ${st.end_dt}` : ''}`
      );
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '국세청 상태조회 중 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpendartVerify = async () => {
    setBusyAction('opendart');
    try {
      const res = await api.post(`/api/companies/${id}/opendart-verify`);
      syncState(res.data.company);
      const d = res.data.opendart;
      if (d.found) {
        const revTxt = d.revenue_krw_million ? ` · 매출 ${Number(d.revenue_krw_million).toLocaleString()}백만원(${d.revenue_year}년)` : '';
        setNotice(
          `[OpenDART 공시 반영 완료] ${d.corp_name} (${d.corp_cls || '공시'}) · 대표 ${d.ceo_nm || '-'} · 사업자번호 ${d.bizr_no || '-'}${revTxt}`
        );
      } else {
        setNotice(`[OpenDART 조회 완료] '${company?.name}' 공시 대상 법인이 확인되지 않았습니다 (비상장·비외감 기업).`);
      }
    } catch (err: any) {
      setNotice(err.response?.data?.detail || 'OpenDART 공시 조회 중 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleKiprisVerify = async () => {
    setBusyAction('kipris');
    try {
      const res = await api.post(`/api/companies/${id}/kipris-verify`);
      syncState(res.data.company);
      const k = res.data.kipris;
      setNotice(
        `[KIPRIS 실시간 조회 완료] '${k.query_applicant}' 전체 특허 ${k.total_patents}건 · 슬립테크 ${k.sleeptech_patents}건 (최근3년 ${k.recent_3y_sleeptech_patents}건) — 목록 ${(k.records || []).length}건 저장`
      );
    } catch (err: any) {
      setNotice(err.response?.data?.detail || 'KIPRIS 조회 중 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleNtisVerify = async () => {
    setBusyAction('ntis');
    try {
      const res = await api.post(`/api/companies/${id}/ntis-verify`);
      syncState(res.data.company);
      const n = res.data.ntis;
      setNotice(
        `[NTIS 실시간 조회 완료] '${n.query_org}' 전체 R&D ${n.total_projects}건 · 슬립테크 ${n.sleeptech_projects}건 (최근3년 ${n.recent_3y_sleeptech_projects}건) — 과제 ${(n.records || []).length}건 저장`
      );
    } catch (err: any) {
      setNotice(err.response?.data?.detail || 'NTIS 조회 중 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAiReanalyze = async () => {
    setBusyAction('ai');
    try {
      const res = await api.post(`/api/companies/${id}/ai-analyze`);
      syncState(res.data);
      setNotice('홈페이지 실시간 접속 확인 및 AI 자동 요약·슬립테크 적합도 재분석이 완료되었습니다.');
    } catch (err: any) {
      setNotice(err.response?.data?.detail || 'AI 재분석 중 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    await api.post(`/api/companies/${id}/notes`, {
      partner_type: notePartner,
      title: noteTitle,
      content: noteContent,
      status: 'CANDIDATE',
    });
    setNoteTitle('');
    setNoteContent('');
    await loadCompany();
    setNotice('산·학·연·병 협력 메모가 추가되었습니다.');
  };

  const handleDeleteCompany = async () => {
    if (!company) return;
    if (!window.confirm(`'${company.name}' 기업을 기업 DB에서 영구 삭제하시겠습니까?\n(연결된 설문 초대 및 메모도 함께 삭제됩니다.)`)) {
      return;
    }
    setBusyAction('delete');
    try {
      await api.delete(`/api/companies/${company.id}`);
      navigate('/companies');
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '기업 삭제 권한이 없거나 오류가 발생했습니다.');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading || !company) {
    return <div className="py-20 text-center text-slate-500 text-sm">기업 세부정보를 불러오는 중...</div>;
  }

  const act = ACTIVITY_META[company.activity_status] || ACTIVITY_META.UNVERIFIED;
  const surv = company.survey_summary;

  return (
    <div className="space-y-6">
      {/* 3단계 연동 내비게이션 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/companies" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">
            <ArrowLeft className="w-3.5 h-3.5" /> 1. 기업 리스트
          </Link>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="px-2.5 py-1 rounded-md bg-brand-700 text-white font-bold">2. 기업 세부정보</span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          <Link
            to={`/companies/${company.id}/survey`}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-semibold"
          >
            <ClipboardCheck className="w-3.5 h-3.5" /> 3. 설문조사 결과 ({surv?.status === 'SUBMITTED' ? '응답완료' : '응답대기'})
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleDeleteCompany}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" /> 기업 삭제
          </button>
          <Link
            to={`/companies/${company.id}/survey`}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap"
          >
            설문조사 결과 보기 / 입력 <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* 상단 기업 헤더 카드 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {company.seq_no && (
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-mono font-bold">
                  No.{company.seq_no}
                </span>
              )}
              <h1 className="text-2xl font-bold text-slate-900">{company.name}</h1>
              <span className={`px-2.5 py-0.5 rounded-full border text-xs font-semibold ${act.badge}`}>
                {act.label}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-brand-50 text-brand-700 text-xs font-semibold">
                {CATEGORY_LABELS[company.primary_category] || company.primary_category}
              </span>
              {company.survey_excluded && (
                <span className="px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-rose-800 text-xs font-bold">
                  설문대상 제외{company.survey_exclude_reason ? ` · ${company.survey_exclude_reason}` : ''}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 pt-1">
              <span className="inline-flex items-center gap-1"><Building2 className="w-3.5 h-3.5 text-slate-400" /> 사업자번호: <strong>{company.business_reg_no || '미확인'}</strong></span>
              {company.tax_status && (
                <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                  {company.tax_status}{company.tax_type ? ` · ${company.tax_type}` : ''}
                </span>
              )}
              {company.corp_cls && (
                <span className="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 font-semibold">
                  {company.corp_cls}
                </span>
              )}
              <span>대표자: <strong>{company.ceo_name || '미확인'}</strong></span>
              {company.founded_year && <span>설립: <strong>{company.founded_year}년</strong></span>}
              {company.revenue_krw_million != null && company.revenue_krw_million > 0 && (
                <span>매출액: <strong>{Number(company.revenue_krw_million).toLocaleString()}백만원</strong></span>
              )}
              {company.employee_count != null && company.employee_count > 0 && (
                <span>임직원: <strong>{Number(company.employee_count).toLocaleString()}명</strong></span>
              )}
              <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-slate-400" /> {company.address || `${company.region_sido} ${company.region_sigungu}`}</span>
              {company.company_phone && <span className="inline-flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-slate-400" /> {company.company_phone}</span>}
              {company.company_email && <span className="inline-flex items-center gap-1"><Mail className="w-3.5 h-3.5 text-slate-400" /> {company.company_email}</span>}
              {company.website && (
                <a href={company.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
                  <Globe className="w-3.5 h-3.5" /> 홈페이지 <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right px-3 py-2 rounded-lg bg-slate-50 border">
              <div className="text-[11px] text-slate-500">AI 슬립테크 적합도</div>
              <div className="text-lg font-extrabold text-emerald-700">{company.sleeptech_relevance_score}점</div>
            </div>
            <div className="text-right px-3 py-2 rounded-lg bg-blue-50 border border-blue-200">
              <div className="text-[11px] text-blue-600">해외실증 적합도</div>
              <div className="text-lg font-extrabold text-blue-700">
                {surv?.status === 'SUBMITTED' ? `${company.global_fit_score}점` : '설문 전'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 좌측 2컬럼: 기업 세부정보 & 심층 조사 + 발굴처별 기록 */}
        <div className="lg:col-span-2 space-y-6">
          {/* 1) 기업 세무/기본 정보 & 슬립테크 심층 조사 */}
          <form onSubmit={handleSaveBasic} className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="text-base font-bold text-slate-900">기업 기본·세무 정보 및 슬립테크 심층 조사</h2>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" /> 세부정보 저장
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-600">기업명 (Q1)</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">사업자등록번호 (Q1)</label>
                <input value={form.business_reg_no} onChange={(e) => setForm({ ...form, business_reg_no: e.target.value })} placeholder="000-00-00000" className="w-full mt-1 px-3 py-2 border rounded-lg font-mono" />
              </div>

              {/* 세무·법인 정보 블록 */}
              <div className="sm:col-span-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 text-teal-600" /> 세무·법인 정보 (국세청 · OpenDART 연동)
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleNtsStatusVerify}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                    >
                      {busyAction === 'nts' && <Loader2 className="w-3 h-3 animate-spin" />}
                      국세청 세무조회
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleOpendartVerify}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-600 hover:bg-teal-700 text-white font-semibold disabled:opacity-50"
                    >
                      {busyAction === 'opendart' && <Loader2 className="w-3 h-3 animate-spin" />}
                      OpenDART 3개년·인원 조회
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="font-semibold text-slate-600">사업자 상태 (국세청)</label>
                    <input
                      value={form.tax_status}
                      onChange={(e) => setForm({ ...form, tax_status: e.target.value })}
                      placeholder="계속사업자 / 휴업자 / 폐업자"
                      className="w-full mt-1 px-2.5 py-1.5 border rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-600">과세유형 (국세청)</label>
                    <input
                      value={form.tax_type}
                      onChange={(e) => setForm({ ...form, tax_type: e.target.value })}
                      placeholder="부가가치세 일반과세자"
                      className="w-full mt-1 px-2.5 py-1.5 border rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-600">법인·상장 구분</label>
                    <input
                      value={form.corp_cls}
                      onChange={(e) => setForm({ ...form, corp_cls: e.target.value })}
                      placeholder="코스닥 / 외감법인 / 비외감"
                      className="w-full mt-1 px-2.5 py-1.5 border rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-600">설립연도</label>
                    <input
                      type="number"
                      value={form.founded_year}
                      onChange={(e) => setForm({ ...form, founded_year: e.target.value })}
                      placeholder="예: 1998"
                      className="w-full mt-1 px-2.5 py-1.5 border rounded-lg bg-white font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* 설문대상 제외 설정 (상단 세부정보 저장 클릭 시 반영) */}
              <div
                className={`sm:col-span-2 p-3.5 rounded-xl border space-y-2 ${
                  form.survey_excluded
                    ? 'bg-rose-50/70 border-rose-200'
                    : 'bg-slate-50/70 border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(form.survey_excluded)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const autoReason = getAutoSurveyExcludeReason(form);
                        setForm({
                          ...form,
                          survey_excluded: checked,
                          survey_exclude_reason: checked
                            ? form.survey_exclude_reason || autoReason
                            : '',
                        });
                      }}
                      className="w-4 h-4 rounded border-slate-300 accent-rose-600"
                    />
                    <span className={`font-bold ${form.survey_excluded ? 'text-rose-800' : 'text-slate-800'}`}>
                      설문대상 제외
                    </span>
                    <span className="text-[11px] text-slate-500">
                      (체크 후 상단 &apos;세부정보 저장&apos; 클릭 시 저장)
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-600">제외 사유</span>
                    <select
                      value={
                        form.survey_excluded
                          ? form.survey_exclude_reason || ''
                          : form.survey_exclude_reason || getAutoSurveyExcludeReason(form)
                      }
                      onChange={(e) => setForm({ ...form, survey_exclude_reason: e.target.value })}
                      disabled={!form.survey_excluded}
                      className={`px-2.5 py-1.5 border rounded-lg text-xs bg-white min-w-[140px] ${
                        form.survey_excluded
                          ? 'border-rose-300 text-rose-800 font-semibold'
                          : 'border-slate-200 text-slate-500'
                      }`}
                    >
                      <option value="">사유 선택</option>
                      {SURVEY_EXCLUDE_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {reason}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500">
                  제외 시 설문 메일 발송 대상 및 응답률 모수에서 자동 제외되며, 대기업·이메일 누락 기업은 기본 사유가 자동 표시됩니다.
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-600">대표자</label>
                <input value={form.ceo_name} onChange={(e) => setForm({ ...form, ceo_name: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">기업 규모</label>
                <select value={form.company_size} onChange={(e) => setForm({ ...form, company_size: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(SIZE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">회사전화번호</label>
                <input value={form.company_phone} onChange={(e) => setForm({ ...form, company_phone: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">회사 e-mail</label>
                <input value={form.company_email} onChange={(e) => setForm({ ...form, company_email: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">실무 담당자명</label>
                <input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} placeholder="담당자 성함" className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">담당자 직통연락처</label>
                <input value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} placeholder="010-0000-0000" className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>

              {/* 소재지 + 전체주소 */}
              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-600">소재지(시/도)</label>
                  <input value={form.region_sido} onChange={(e) => setForm({ ...form, region_sido: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
                </div>
                <div className="sm:col-span-3">
                  <label className="font-semibold text-slate-600">시/군/구</label>
                  <input value={form.region_sigungu} onChange={(e) => setForm({ ...form, region_sigungu: e.target.value })} placeholder="예: 서북구, 강남구" className="w-full mt-1 px-3 py-2 border rounded-lg" />
                </div>
                <div className="sm:col-span-7">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-600">전체주소 (도로명/지번)</label>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleEnrichAddressSingle}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline font-semibold disabled:opacity-50"
                    >
                      {busyAction === 'address' && <Loader2 className="w-3 h-3 animate-spin" />}
                      전체주소 자동 조회
                    </button>
                  </div>
                  <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="예: 충청남도 천안시 서북구 성거읍 정자1길 10" className="w-full mt-1 px-3 py-2 border rounded-lg" />
                </div>
              </div>

              {/* 설문진행 · 통화내용 · 진행내용 메모 (설문진행 관리 화면과 연동) */}
              <div className="sm:col-span-2 p-4 rounded-xl bg-amber-50/40 border border-amber-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <PhoneCall className="w-4 h-4 text-amber-600" />
                    설문진행 · 통화내용 · 진행내용 메모
                  </div>
                  <div className="flex items-center gap-2">
                    {surv?.progress_updated_at && (
                      <span className="text-[11px] text-slate-400">
                        최근 수정: {surv.progress_updated_by} ({fmtShortDate(surv.progress_updated_at)})
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={async () => {
                        setBusyAction('prog_memo');
                        try {
                          await saveSurveyProgressMemo(false);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50"
                    >
                      {busyAction === 'prog_memo' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                      메모 저장
                    </button>
                  </div>
                </div>

                {/* 4단계 진행 스텝 */}
                <div className="p-2.5 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-1.5">
                  {[
                    { label: '1. 메일발송', done: surv?.email_status === 'SENT', cls: 'bg-blue-600 text-white' },
                    { label: '2. 전화통화', done: progPhoneCalled, cls: 'bg-amber-500 text-white' },
                    { label: '3. 접수확인', done: progReceiptConfirmed, cls: 'bg-purple-600 text-white' },
                    { label: '4. 설문완료', done: surv?.status === 'SUBMITTED', cls: 'bg-emerald-600 text-white' },
                  ].map((s, idx) => (
                    <div key={s.label} className="flex items-center gap-1.5">
                      <span
                        className={`px-2.5 py-1 rounded-full font-bold whitespace-nowrap ${
                          s.done ? s.cls : 'bg-slate-50 border border-slate-200 text-slate-400'
                        }`}
                      >
                        {s.label}
                      </span>
                      {idx < 3 && <ArrowRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
                    </div>
                  ))}
                </div>

                {/* 전화통화 완료 / 담당자 접수확인 체크 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2.5 p-2.5 rounded-lg border border-amber-200 bg-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={progPhoneCalled}
                      onChange={(e) => setProgPhoneCalled(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 accent-amber-500"
                    />
                    <div>
                      <div className="font-bold text-slate-900">전화통화 완료</div>
                      <div className="text-[11px] text-slate-500">담당자 또는 대표번호 통화 여부</div>
                    </div>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 rounded-lg border border-purple-200 bg-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={progReceiptConfirmed}
                      onChange={(e) => setProgReceiptConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 accent-purple-600"
                    />
                    <div>
                      <div className="font-bold text-slate-900">담당자 접수확인</div>
                      <div className="text-[11px] text-slate-500">설문 메일 수신·담당자 전달 확인</div>
                    </div>
                  </label>
                </div>

                {/* 빠른 통화결과 추가 칩 */}
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-600">빠른 통화결과 추가 (클릭 시 시간과 함께 입력)</div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_MEMO_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => appendProgressQuickChip(chip)}
                        className="px-2.5 py-1 rounded-full bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-800 text-slate-700 font-medium transition-colors"
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 통화내용 · 진행내용 메모 입력창 */}
                <div>
                  <label className="font-bold text-slate-800">통화내용 · 진행내용 메모</label>
                  <textarea
                    rows={4}
                    value={progMemo}
                    onChange={(e) => setProgMemo(e.target.value)}
                    placeholder="예: [12-30 14:20] 마케팅팀 김과장 통화, 설문 메일 정상 수신 확인. 이번 주 금요일까지 응답 예정."
                    className="w-full mt-1 px-3 py-2 border border-slate-300 rounded-lg bg-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              {/* 3개년 매출액·영업이익 및 인원 현황 표 */}
              <div className="sm:col-span-2 p-3.5 rounded-xl bg-blue-50/40 border border-blue-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">3개년 매출액·영업이익 및 인원 현황</div>
                    <div className="text-[11px] text-slate-500">
                      OpenDART 공시·공공데이터·설문 응답 자동 반영 (직접 수정 후 우측 상단 「세부정보 저장」 클릭)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addFinYearRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-blue-200 hover:bg-blue-50 text-blue-700 font-semibold"
                  >
                    <Plus className="w-3 h-3" /> 연도 추가
                  </button>
                </div>
                <div className="overflow-x-auto bg-white rounded-lg border border-slate-200">
                  <table className="w-full min-w-[640px] text-xs text-left border-collapse">
                    <thead className="bg-slate-50 text-slate-600 border-b">
                      <tr>
                        <th className="px-2.5 py-2 whitespace-nowrap w-20">연도</th>
                        <th className="px-2.5 py-2 whitespace-nowrap">매출액 (백만원)</th>
                        <th className="px-2.5 py-2 whitespace-nowrap">영업이익 (백만원)</th>
                        <th className="px-2.5 py-2 whitespace-nowrap">매출 구간 (설문)</th>
                        <th className="px-2.5 py-2 whitespace-nowrap w-24">총 인원 (명)</th>
                        <th className="px-2.5 py-2 whitespace-nowrap w-28">슬립테크 인원</th>
                        <th className="px-2.5 py-2 whitespace-nowrap w-24">출처</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {finRows.map((row, idx) => (
                        <tr key={`${row.year}-${idx}`}>
                          <td className="px-2 py-1.5 font-mono font-bold text-slate-800">
                            <input
                              type="number"
                              value={row.year}
                              onChange={(e) => updateFinRow(idx, 'year', e.target.value)}
                              className="w-16 px-1.5 py-1 border rounded text-center font-mono"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={row.revenue_krw_million ?? ''}
                              onChange={(e) => updateFinRow(idx, 'revenue_krw_million', e.target.value)}
                              placeholder="예: 584000"
                              className="w-full px-2 py-1 border rounded font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={row.operating_profit_krw_million ?? ''}
                              onChange={(e) => updateFinRow(idx, 'operating_profit_krw_million', e.target.value)}
                              placeholder="예: 42000"
                              className="w-full px-2 py-1 border rounded font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={row.revenue_range || ''}
                              onChange={(e) => updateFinRow(idx, 'revenue_range', e.target.value)}
                              placeholder="예: 100억~300억 미만"
                              className="w-full px-2 py-1 border rounded"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={row.employee_count ?? ''}
                              onChange={(e) => updateFinRow(idx, 'employee_count', e.target.value)}
                              placeholder="명"
                              className="w-full px-2 py-1 border rounded font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={row.sleeptech_employee_count ?? ''}
                              onChange={(e) => updateFinRow(idx, 'sleeptech_employee_count', e.target.value)}
                              placeholder="명"
                              className="w-full px-2 py-1 border rounded font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-[11px] text-slate-500 whitespace-nowrap">
                            {row.source ? (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                                {row.source}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="font-semibold text-slate-600">홈페이지 (Q1)</label>
                <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">슬립테크 5대 분류 (주력 1순위, Q4)</label>
                <select value={form.primary_category} onChange={(e) => setForm({ ...form, primary_category: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">사업화 단계</label>
                <select value={form.business_stage} onChange={(e) => setForm({ ...form, business_stage: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(STAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="font-semibold text-slate-600">주요 기술 및 사업 특징</label>
                <textarea rows={2} value={form.business_features} onChange={(e) => setForm({ ...form, business_features: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div className="sm:col-span-2">
                <label className="font-semibold text-slate-600">핵심기술 (슬립테크 중점)</label>
                <textarea rows={3} value={form.core_tech} onChange={(e) => setForm({ ...form, core_tech: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div className="sm:col-span-2">
                <label className="font-semibold text-slate-600">생산제품 (슬립테크 중점)</label>
                <textarea rows={3} value={form.main_products} onChange={(e) => setForm({ ...form, main_products: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">보유 인증·인허가</label>
                <input value={form.certifications} onChange={(e) => setForm({ ...form, certifications: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">진출 희망 국가·지역</label>
                <input value={form.target_countries} onChange={(e) => setForm({ ...form, target_countries: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
            </div>
          </form>

          {/* 1-B) KIPRIS 특허 보유 실적 (건별 목록 및 원문 링크) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-emerald-600" />
                <h2 className="text-base font-bold text-slate-900">
                  KIPRIS 특허 보유 실적 ({company.patent_count}건
                  {(company.patent_records || []).length > 0 ? ` · 목록 ${(company.patent_records || []).length}건` : ''})
                </h2>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleKiprisVerify}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'kipris' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                KIPRIS 특허 실시간 조회·갱신
              </button>
            </div>

            {(company.patent_records || []).length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b">
                    <tr>
                      <th className="px-2.5 py-2 whitespace-nowrap">출원일</th>
                      <th className="px-2.5 py-2">발명의 명칭 (원문 링크)</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">출원번호</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">상태</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">구분</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(company.patent_records || []).map((p, idx) => (
                      <tr key={`${p.application_number}-${idx}`} className="hover:bg-emerald-50/30">
                        <td className="px-2.5 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {p.application_date || '-'}
                        </td>
                        <td className="px-2.5 py-2 font-medium text-slate-900">
                          {p.link ? (
                            <a
                              href={p.link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                            >
                              <span>{p.title || '(명칭 없음)'}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            p.title || '(명칭 없음)'
                          )}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {p.application_number || '-'}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                            {p.status || '-'}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {p.is_sleeptech && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                슬립테크
                              </span>
                            )}
                            {p.is_recent_3y && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                                최근3년
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
                <span>
                  저장된 건별 특허 목록이 없습니다. 상단 <strong>KIPRIS 특허 실시간 조회·갱신</strong> 또는 기업 리스트의 <strong>DB 일괄 최신화</strong>를 실행하면 특허 건별 내역과 원문 링크가 자동 저장됩니다.
                </span>
              </div>
            )}
          </div>

          {/* 1-C) NTIS 국가R&D 수행 실적 (건별 목록 및 과제 링크) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-purple-600" />
                <h2 className="text-base font-bold text-slate-900">
                  NTIS 국가R&D 수행 실적 ({(company.rnd_records || []).length}건)
                </h2>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleNtisVerify}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'ntis' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                NTIS 국가R&D 실시간 조회·갱신
              </button>
            </div>

            {(company.rnd_records || []).length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b">
                    <tr>
                      <th className="px-2.5 py-2 whitespace-nowrap">연도</th>
                      <th className="px-2.5 py-2">국가R&D 과제명 (원문 링크)</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">과제번호</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">부처명</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">구분</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(company.rnd_records || []).map((r, idx) => (
                      <tr key={`${r.project_no}-${idx}`} className="hover:bg-purple-50/30">
                        <td className="px-2.5 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {r.year || '-'}
                        </td>
                        <td className="px-2.5 py-2 font-medium text-slate-900">
                          {r.link ? (
                            <a
                              href={r.link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-purple-700 hover:underline"
                            >
                              <span>{r.title || '(과제명 없음)'}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            r.title || '(과제명 없음)'
                          )}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {r.project_no || '-'}
                        </td>
                        <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap">
                          {r.ministry || '-'}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {r.is_sleeptech && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
                                슬립테크
                              </span>
                            )}
                            {r.is_recent_3y && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                                최근3년
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500 space-y-1">
                <div>
                  저장된 건별 국가R&D 과제 목록이 없습니다. 상단 <strong>NTIS 국가R&D 실시간 조회·갱신</strong> 또는 기업 리스트의 <strong>DB 일괄 최신화</strong>를 실행하면 과제 건별 내역과 NTIS 링크가 자동 저장됩니다.
                </div>
                {company.rnd_track_record && (
                  <div className="text-slate-600 pt-1">
                    <strong>기존 요약:</strong> {company.rnd_track_record}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2) 발굴처별 기록 (Discovery Sources) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="text-base font-bold text-slate-900">
                발굴처별 기록 ({(company.discovery_sources || []).length}건)
              </h2>
              <span className="text-xs text-slate-500">중복 발굴 시 출처·근거가 자동 통합됩니다</span>
            </div>

            <div className="space-y-2.5">
              {(company.discovery_sources || []).map((s, idx) => (
                <div key={idx} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded border text-xs font-bold ${
                          CHANNEL_BADGE_STYLES[s.channel] || CHANNEL_BADGE_STYLES['기타']
                        }`}
                      >
                        {s.channel}
                      </span>
                      <span className="text-sm font-bold text-slate-800">{s.label}</span>
                    </div>
                    {s.note && <p className="text-xs text-slate-600">{s.note}</p>}
                  </div>
                  {s.url && (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline font-medium"
                    >
                      근거 링크 <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ))}
            </div>

            {/* 신규 발굴처 기록 추가 */}
            <form onSubmit={handleAddSource} className="p-3.5 rounded-lg bg-blue-50/50 border border-blue-200/70 space-y-2">
              <div className="text-xs font-bold text-brand-800">발굴처 기록 추가</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <select value={srcChannel} onChange={(e) => setSrcChannel(e.target.value)} className="px-2.5 py-2 border rounded-lg bg-white">
                  <option value="협회">협회</option>
                  <option value="박람회">박람회</option>
                  <option value="KIPRIS 특허">KIPRIS 특허</option>
                  <option value="NTIS R&D">NTIS R&D</option>
                  <option value="보도/문헌">보도/문헌</option>
                  <option value="홈페이지">홈페이지</option>
                  <option value="기타">기타</option>
                </select>
                <input
                  value={srcLabel}
                  onChange={(e) => setSrcLabel(e.target.value)}
                  placeholder="세부 발굴처 (예: KIMES 2026 부스)"
                  className="sm:col-span-2 px-3 py-2 border rounded-lg bg-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <input
                  value={srcUrl}
                  onChange={(e) => setSrcUrl(e.target.value)}
                  placeholder="근거 URL (선택)"
                  className="px-3 py-2 border rounded-lg bg-white"
                />
                <input
                  value={srcNote}
                  onChange={(e) => setSrcNote(e.target.value)}
                  placeholder="근거 요약 메모 (선택)"
                  className="px-3 py-2 border rounded-lg bg-white"
                />
                <button type="submit" className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-brand-700 text-white font-semibold">
                  <Plus className="w-3.5 h-3.5" /> 발굴처 추가
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* 우측 1컬럼: 3) 설문조사 결과 연계 + AI/KIPRIS + 활동 검증 + 매칭 메모 */}
        <div className="space-y-6">
          {/* 3) 연결된 설문조사 결과 요약 카드 */}
          <div className="bg-white rounded-xl border-2 border-blue-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-brand-800 flex items-center gap-1.5">
                <ClipboardCheck className="w-4 h-4 text-blue-600" /> 3. 연결된 설문조사 결과
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                  surv?.status === 'SUBMITTED'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {surv?.status === 'SUBMITTED' ? '응답 완료' : '응답 대기'}
              </span>
            </div>

            {surv?.response ? (
              <div className="space-y-2 text-xs bg-slate-50 p-3 rounded-lg border">
                <div>
                  <span className="text-slate-500">지원사업 참여의향:</span>{' '}
                  <strong className="text-blue-700">{surv.response.program_interest}</strong>
                </div>
                <div>
                  <span className="text-slate-500">주요 애로사항:</span>{' '}
                  {(surv.response.pain_points || []).map((p) => PAIN_POINT_LABELS[p] || p).join(', ') || '-'}
                </div>
                <div>
                  <span className="text-slate-500">희망 진출지역:</span>{' '}
                  {(surv.response.target_regions || []).join(', ') || '-'}
                </div>
                <div>
                  <span className="text-slate-500">필요 지원사항:</span>{' '}
                  <p className="text-slate-700 mt-0.5">{surv.response.needed_supports || '-'}</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                아직 기업 응답이 접수되지 않았습니다. 아래 설문 링크를 전달하거나 설문결과 화면에서 대리 입력할 수 있습니다.
              </p>
            )}

            {surv?.survey_url && (
              <div className="flex items-center gap-1.5">
                <input readOnly value={surv.survey_url} className="flex-1 px-2.5 py-1.5 rounded bg-slate-100 text-[11px] font-mono text-slate-600" />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(surv.survey_url);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="p-1.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-700"
                  title="설문 링크 복사"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            )}

            <Link
              to={`/companies/${company.id}/survey`}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
            >
              설문조사 결과 상세 보기 / 입력 <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* AI 요약 & 외부 공공 API 실시간 검증 */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-blue-800 flex items-center gap-1">
                <Sparkles className="w-4 h-4" /> AI 요약 · 실시간 공공 API 검증
              </span>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed bg-blue-50/50 p-3 rounded-lg border border-blue-100">
              {company.ai_summary || 'AI 요약이 없습니다.'}
            </p>
            <div className="text-xs text-slate-600 space-y-1">
              <div>
                특허 실적: <strong>{company.patent_count}건</strong> · 국가R&D: <strong>{(company.rnd_records || []).length}건</strong>
              </div>
              {company.patent_highlights && <div className="text-[11px] text-slate-500">{company.patent_highlights}</div>}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleOpendartVerify}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'opendart' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Landmark className="w-3.5 h-3.5" />}
                OpenDART 공시 조회 (대표·사업자번호·주소·매출)
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleNtsStatusVerify}
                className="inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'nts' && <Loader2 className="w-3 h-3 animate-spin" />}
                국세청 휴·폐업 조회
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleAiReanalyze}
                className="inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'ai' && <Loader2 className="w-3 h-3 animate-spin" />}
                홈페이지·AI 재분석
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleKiprisVerify}
                className="inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'kipris' && <Loader2 className="w-3 h-3 animate-spin" />}
                KIPRIS 특허 조회
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleNtisVerify}
                className="inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'ntis' && <Loader2 className="w-3 h-3 animate-spin" />}
                NTIS R&D 조회
              </button>
            </div>
          </div>

          {/* 슬립테크 기업활동 여부 검증 체크리스트 */}
          <div className="bg-white rounded-xl border border-emerald-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-1.5 font-bold text-sm text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              슬립테크 기업활동 여부 검증
            </div>
            <div className="space-y-1.5 text-xs">
              {[
                ['homepage_product', '홈페이지·제품 라인업 실재'],
                ['patent_recent_3y', '최근 3년 슬립테크 특허 보유'],
                ['rnd_recent_3y', '최근 3년 관련 R&D 실적'],
                ['association_or_exhibition', '협회 회원사 / 전시박람회 참가'],
                ['active_business_status', '현재 정상 영업 유지 확인'],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 p-2 rounded bg-slate-50 border cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean((checklist as any)[key])}
                    onChange={(e) => setChecklist({ ...checklist, [key]: e.target.checked })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <select
              value={verifyStatus}
              onChange={(e) => setVerifyStatus(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-xs"
            >
              <option value="ACTIVE_SLEEPTECH">슬립테크 활동 확인 (적합)</option>
              <option value="NEEDS_REVIEW">추가 확인 필요</option>
              <option value="NON_SLEEPTECH">비슬립테크 (분석 대상 제외)</option>
              <option value="INACTIVE">활동 중단·휴폐업 (제외)</option>
            </select>
            <textarea
              rows={2}
              value={evidenceNote}
              onChange={(e) => setEvidenceNote(e.target.value)}
              placeholder="검증 근거 메모"
              className="w-full px-3 py-2 border rounded-lg text-xs"
            />
            <button
              type="button"
              onClick={handleVerifyActivity}
              className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
            >
              활동 여부 검증 저장
            </button>
          </div>

          {/* 산·학·연·병 협력 메모 */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">산·학·연·병 · 국제협력 메모</h3>
            <div className="space-y-2">
              {company.matching_notes.map((n) => (
                <div key={n.id} className="p-2.5 rounded-lg bg-slate-50 border text-xs">
                  <div className="font-semibold text-slate-800">[{n.partner_type}] {n.title}</div>
                  <p className="text-slate-600 mt-0.5">{n.content}</p>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddNote} className="space-y-2 text-xs">
              <div className="flex gap-1.5">
                <select value={notePartner} onChange={(e) => setNotePartner(e.target.value)} className="px-2 py-1.5 border rounded">
                  <option value="GLOBAL">해외실증</option>
                  <option value="HOSPITAL">병원</option>
                  <option value="UNIV">대학</option>
                  <option value="RESEARCH">연구기관</option>
                  <option value="INDUSTRY">기업간협력</option>
                </select>
                <input value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} placeholder="협력 제목" className="flex-1 px-2.5 py-1.5 border rounded" />
              </div>
              <div className="flex gap-1.5">
                <input value={noteContent} onChange={(e) => setNoteContent(e.target.value)} placeholder="세부 내용" className="flex-1 px-2.5 py-1.5 border rounded" />
                <button type="submit" className="px-3 py-1.5 rounded bg-brand-700 text-white font-semibold">추가</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
