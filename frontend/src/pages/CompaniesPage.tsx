import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, downloadFile } from '../api/client';
import {
  ACTIVITY_META,
  CATEGORY_LABELS,
  CHANNEL_BADGE_STYLES,
  Company,
  getAutoSurveyExcludeReason,
  SIZE_LABELS,
  STAGE_LABELS,
  SURVEY_EXCLUDE_REASONS,
} from '../types';

const PAGE_SIZE = 30;

export default function CompaniesPage() {
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [sizeFilter, setSizeFilter] = useState('');
  const [sourceChannel, setSourceChannel] = useState('');
  const [activityStatus, setActivityStatus] = useState('');
  const [surveyStatus, setSurveyStatus] = useState('');
  const [surveyExcludedFilter, setSurveyExcludedFilter] = useState('');
  const [missingField, setMissingField] = useState('');
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // 설문대상 제외 변경 대기 상태 (체크 후 '저장' 버튼 클릭 시 일괄 저장)
  const [pendingExclusions, setPendingExclusions] = useState<
    Record<number, { survey_excluded: boolean; survey_exclude_reason: string }>
  >({});
  const [savingExclusions, setSavingExclusions] = useState(false);

  // 데이터 품질 점검 & 일괄 최신화 상태
  const [quality, setQuality] = useState<any>(null);
  const [showEnrich, setShowEnrich] = useState(false);
  const [enrichScope, setEnrichScope] = useState<'ALL' | 'NEEDS_REVIEW'>('ALL');
  const [optNts, setOptNts] = useState(true);
  const [optOpendart, setOptOpendart] = useState(false);
  const [optFinancials, setOptFinancials] = useState(false);
  const [optAddress, setOptAddress] = useState(false);
  const [optHomepage, setOptHomepage] = useState(false);
  const [optKipris, setOptKipris] = useState(false);
  const [optNtis, setOptNtis] = useState(false);
  const [optAi, setOptAi] = useState(false);
  const [enrichJob, setEnrichJob] = useState<any>(null);
  const [enrichStarting, setEnrichStarting] = useState(false);

  const [newComp, setNewComp] = useState({
    name: '',
    business_reg_no: '',
    ceo_name: '',
    region_sido: '경남',
    region_sigungu: '창원시',
    company_phone: '',
    company_email: '',
    website: '',
    primary_category: 'SLEEP_MONITORING',
    business_stage: 'COMMERCIAL',
    business_features: '',
    core_tech: '',
    main_products: '',
    data_source: '수기등록',
  });

  const loadQuality = async () => {
    try {
      const res = await api.get('/api/companies/quality-summary');
      setQuality(res.data);
    } catch {
      // ignore
    }
  };

  const loadCompanies = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/companies', {
        params: {
          q,
          category,
          size: sizeFilter,
          source_channel: sourceChannel,
          activity_status: activityStatus,
          survey_status: surveyStatus,
          survey_excluded: surveyExcludedFilter,
          missing_field: missingField,
        },
      });
      setCompanies(res.data);
      setPage(1);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCompanies();
  }, [category, sizeFilter, sourceChannel, activityStatus, surveyStatus, surveyExcludedFilter, missingField]);

  useEffect(() => {
    loadQuality();
    api
      .get('/api/companies/batch-enrich/latest')
      .then((res) => {
        if (res.data && res.data.status && res.data.status !== 'IDLE') {
          setEnrichJob(res.data);
        }
      })
      .catch(() => {});
  }, []);

  // 일괄 최신화 작업 진행률 실시간 폴링
  useEffect(() => {
    if (!enrichJob || enrichJob.status !== 'RUNNING') return;
    const timer = setInterval(async () => {
      try {
        const res = await api.get(`/api/companies/batch-enrich/${enrichJob.job_id}`);
        setEnrichJob(res.data);
        if (res.data.status !== 'RUNNING') {
          clearInterval(timer);
          await Promise.all([loadCompanies(), loadQuality()]);
        }
      } catch {
        clearInterval(timer);
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [enrichJob?.job_id, enrichJob?.status]);

  const runBatchWithOptions = async (overrideOpts?: {
    run_nts_status?: boolean;
    run_opendart?: boolean;
    run_financials?: boolean;
    run_address?: boolean;
    run_homepage?: boolean;
    run_kipris?: boolean;
    run_ntis?: boolean;
    run_ai?: boolean;
  }) => {
    const payload = {
      scope: enrichScope,
      run_nts_status: overrideOpts ? Boolean(overrideOpts.run_nts_status) : optNts,
      run_opendart: overrideOpts ? Boolean(overrideOpts.run_opendart) : optOpendart,
      run_financials: overrideOpts ? Boolean(overrideOpts.run_financials) : optFinancials,
      run_address: overrideOpts ? Boolean(overrideOpts.run_address) : optAddress,
      run_homepage: overrideOpts ? Boolean(overrideOpts.run_homepage) : optHomepage,
      run_kipris: overrideOpts ? Boolean(overrideOpts.run_kipris) : optKipris,
      run_ntis: overrideOpts ? Boolean(overrideOpts.run_ntis) : optNtis,
      run_ai: overrideOpts ? Boolean(overrideOpts.run_ai) : optAi,
    };
    if (
      !payload.run_nts_status &&
      !payload.run_opendart &&
      !payload.run_financials &&
      !payload.run_address &&
      !payload.run_homepage &&
      !payload.run_kipris &&
      !payload.run_ntis &&
      !payload.run_ai
    ) {
      setNotice('최신화할 항목을 1개 이상 선택해 주세요.');
      return;
    }
    setEnrichStarting(true);
    try {
      const res = await api.post('/api/companies/batch-enrich', payload);
      setEnrichJob(res.data);
      setShowEnrich(true);
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '일괄 최신화 실행 중 오류가 발생했습니다.');
    } finally {
      setEnrichStarting(false);
    }
  };

  const handleStartBatchEnrich = async () => {
    await runBatchWithOptions();
  };

  const totalPages = Math.max(1, Math.ceil(companies.length / PAGE_SIZE));
  const pagedCompanies = useMemo(
    () => companies.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [companies, page]
  );

  const getEffectiveExclusion = (c: Company) => {
    const pending = pendingExclusions[c.id];
    const autoReason = getAutoSurveyExcludeReason(c);
    if (pending) {
      return {
        survey_excluded: pending.survey_excluded,
        survey_exclude_reason: pending.survey_exclude_reason,
        display_reason: pending.survey_excluded
          ? pending.survey_exclude_reason
          : autoReason,
        isDirty: true,
      };
    }
    const savedExcluded = Boolean(c.survey_excluded);
    const savedReason = c.survey_exclude_reason || '';
    return {
      survey_excluded: savedExcluded,
      survey_exclude_reason: savedReason,
      display_reason: savedReason || autoReason,
      isDirty: false,
    };
  };

  const updatePendingExclusion = (
    c: Company,
    nextExcluded: boolean,
    nextReason: string
  ) => {
    const savedExcluded = Boolean(c.survey_excluded);
    const savedReason = c.survey_exclude_reason || '';
    const normalizedNextReason = nextExcluded ? nextReason : '';
    setPendingExclusions((prev) => {
      const next = { ...prev };
      if (nextExcluded === savedExcluded && normalizedNextReason === savedReason) {
        delete next[c.id];
      } else {
        next[c.id] = {
          survey_excluded: nextExcluded,
          survey_exclude_reason: normalizedNextReason,
        };
      }
      return next;
    });
  };

  const pendingExclusionIds = Object.keys(pendingExclusions).map(Number);
  const pendingExclusionCount = pendingExclusionIds.length;

  const handleSaveExclusions = async () => {
    if (pendingExclusionCount === 0) return;
    const submittedExcludedNames = companies
      .filter(
        (c) =>
          pendingExclusions[c.id]?.survey_excluded &&
          c.survey_summary?.status === 'SUBMITTED'
      )
      .map((c) => c.name);
    if (submittedExcludedNames.length > 0) {
      const ok = window.confirm(
        `이미 설문 응답이 완료된 기업(${submittedExcludedNames.join(', ')})이 제외 항목에 포함되어 있습니다.\n그래도 저장하시겠습니까?`
      );
      if (!ok) return;
    }

    setSavingExclusions(true);
    try {
      const items = pendingExclusionIds.map((cid) => ({
        company_id: cid,
        survey_excluded: pendingExclusions[cid].survey_excluded,
        survey_exclude_reason: pendingExclusions[cid].survey_exclude_reason,
      }));
      const res = await api.post('/api/companies/survey-exclusions/save', { items });
      setPendingExclusions({});
      setNotice(res.data.message || `설문대상 제외 설정 ${items.length}건이 저장되었습니다.`);
      await Promise.all([loadCompanies(), loadQuality()]);
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '설문대상 제외 저장 중 오류가 발생했습니다.');
    } finally {
      setSavingExclusions(false);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.post('/api/companies', {
      ...newComp,
      discovery_sources: [{ channel: '기타', label: newComp.data_source || '수기등록', url: newComp.website, note: '' }],
    });
    setShowCreate(false);
    setNotice(`신규 기업 '${res.data.name}'이 등록되었습니다.`);
    await loadCompanies();
  };

  const handleDeleteFlagged = async (companyId: number, companyName: string) => {
    if (!window.confirm(`'${companyName}' 기업을 기업 DB에서 삭제하시겠습니까?`)) return;
    try {
      await api.delete(`/api/companies/${companyId}`);
      setEnrichJob((prev: any) =>
        prev
          ? {
              ...prev,
              flagged: (prev.flagged || []).filter((f: any) => f.company_id !== companyId),
            }
          : prev
      );
      setNotice(`'${companyName}' 기업이 삭제되었습니다.`);
      await Promise.all([loadCompanies(), loadQuality()]);
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '기업 삭제 중 오류가 발생했습니다.');
    }
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    const res = await api.post('/api/companies/excel/import?update_existing=true', form);
    setNotice(
      `엑셀 최신화 완료: 신규 ${res.data.created}건 등록, 기존 기업 보강 ${res.data.updated ?? res.data.merged_duplicates ?? 0}건`
    );
    await Promise.all([loadCompanies(), loadQuality()]);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="space-y-5">
      {/* 3단계 연동 내비게이션 바 */}
      <div className="flex flex-wrap items-center gap-2 text-xs bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm">
        <span className="px-2.5 py-1 rounded-md bg-brand-700 text-white font-bold">1. 기업 리스트</span>
        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
        <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-500 font-medium">2. 기업 세부정보 (기업 선택)</span>
        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
        <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-500 font-medium">3. 설문조사 결과</span>
        <span className="ml-auto text-slate-500">
          검색 결과: <strong className="text-brand-800">{companies.length}개사</strong>
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">1. 슬립테크 연관 기업 리스트</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            기업을 클릭하면 <strong>2) 기업 세부정보(발굴처별 기록·기술·연락처·활동검증)</strong> 및 <strong>3) 설문조사 결과</strong>로 바로 이동합니다.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setShowEnrich((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 ${enrichJob?.status === 'RUNNING' ? 'animate-spin' : ''}`} />
            {enrichJob?.status === 'RUNNING'
              ? `DB 최신화 진행 중 (${enrichJob.processed}/${enrichJob.total})`
              : 'DB 일괄 최신화 (OpenDART·국세청·특허·R&D)'}
          </button>
          <button
            onClick={() => downloadFile('/api/companies/excel/template', 'sleeptech_company_template.xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" /> 엑셀 양식
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap"
          >
            <Upload className="w-4 h-4" /> 엑셀 보강·업로드(업서트)
          </button>
          <input ref={fileRef} type="file" accept=".xlsx" onChange={handleExcelImport} className="hidden" />
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Plus className="w-4 h-4" /> 기업 직접 등록
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* 최종 기업 DB 일괄 최신화 패널 */}
      {showEnrich && (
        <div className="bg-white rounded-xl border border-emerald-200 shadow-sm p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 font-bold text-sm text-emerald-900">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              최종 기업 DB 일괄 최신화 (OpenDART 공시 · 국세청 휴·폐업 · 홈페이지·AI · KIPRIS 특허 · NTIS R&D 건별 저장)
            </div>
            <button onClick={() => setShowEnrich(false)} className="text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">대상 범위:</span>
              <select
                value={enrichScope}
                onChange={(e) => setEnrichScope(e.target.value as any)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">전체 기업 ({quality?.total ?? companies.length}개사)</option>
                <option value="NEEDS_REVIEW">추가 확인·미검증 기업만 ({quality?.needs_review ?? 0}개사)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={optNts} onChange={(e) => setOptNts(e.target.checked)} className="accent-emerald-600" />
                국세청 휴·폐업 조회
              </label>
              <label
                className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer whitespace-nowrap ${
                  quality?.opendart_configured === false ? 'text-slate-400' : 'text-teal-800'
                }`}
                title={quality?.opendart_configured === false ? '서버 .env에 OPENDART_API_KEY 등록 시 활성화' : '대표자·사업자번호·주소·홈페이지·매출액 최신화'}
              >
                <input
                  type="checkbox"
                  checked={optOpendart}
                  onChange={(e) => setOptOpendart(e.target.checked)}
                  className="accent-teal-600"
                />
                OpenDART 공시{quality?.opendart_configured === false ? ' (키 미설정)' : ''}
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold text-blue-800 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={optFinancials}
                  onChange={(e) => setOptFinancials(e.target.checked)}
                  className="accent-blue-600"
                />
                3개년 매출·영업이익·인원
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold text-cyan-800 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={optAddress}
                  onChange={(e) => setOptAddress(e.target.checked)}
                  className="accent-cyan-600"
                />
                전체주소 보강 (공시·홈페이지)
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={optHomepage} onChange={(e) => setOptHomepage(e.target.checked)} className="accent-blue-600" />
                홈페이지 실시간 접속
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={optAi} onChange={(e) => setOptAi(e.target.checked)} className="accent-blue-600" />
                키워드·AI 재분석
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={optKipris} onChange={(e) => setOptKipris(e.target.checked)} className="accent-purple-600" />
                KIPRIS 특허 건별저장·링크
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={optNtis} onChange={(e) => setOptNtis(e.target.checked)} className="accent-indigo-600" />
                NTIS 국가R&D 건별저장·링크
              </label>
            </div>

            <button
              type="button"
              disabled={enrichStarting || enrichJob?.status === 'RUNNING'}
              onClick={handleStartBatchEnrich}
              className="ml-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50 whitespace-nowrap"
            >
              {enrichJob?.status === 'RUNNING' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {enrichJob?.status === 'RUNNING' ? '최신화 진행 중...' : '일괄 최신화 실행'}
            </button>
          </div>

          {/* 별도 단독 일괄 최신화 바로 실행 버튼 */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <span className="font-bold text-slate-600">별도 일괄 최신화 바로 실행:</span>
            <button
              type="button"
              disabled={enrichStarting || enrichJob?.status === 'RUNNING'}
              onClick={() => runBatchWithOptions({ run_financials: true })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" /> 3개년 매출·인원만 일괄 최신화
            </button>
            <button
              type="button"
              disabled={enrichStarting || enrichJob?.status === 'RUNNING'}
              onClick={() => runBatchWithOptions({ run_address: true })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white font-semibold disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" /> 전체주소만 일괄 최신화
            </button>
            <button
              type="button"
              disabled={enrichStarting || enrichJob?.status === 'RUNNING'}
              onClick={() => runBatchWithOptions({ run_nts_status: true })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 font-semibold disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" /> 국세청 세무정보만 일괄 최신화
            </button>
          </div>

          {enrichJob && enrichJob.status !== 'IDLE' && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-slate-800">
                  {enrichJob.status === 'RUNNING' ? (
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                  ) : enrichJob.status === 'COMPLETED' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                  )}
                  <span>
                    {enrichJob.status === 'RUNNING'
                      ? `진행 중: ${enrichJob.current_company} (${enrichJob.processed} / ${enrichJob.total}개사)`
                      : enrichJob.status === 'COMPLETED'
                      ? `최신화 완료 (${enrichJob.processed} / ${enrichJob.total}개사)`
                      : `오류 발생: ${enrichJob.error}`}
                  </span>
                </div>
                <span className="font-mono font-bold text-blue-700">
                  {enrichJob.total > 0 ? Math.round((enrichJob.processed / enrichJob.total) * 100) : 0}%
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-300"
                  style={{
                    width: `${enrichJob.total > 0 ? Math.round((enrichJob.processed / enrichJob.total) * 100) : 0}%`,
                  }}
                />
              </div>

              {enrichJob.error && (
                <div className="text-rose-700 font-semibold">{enrichJob.error}</div>
              )}

              <div className="flex flex-wrap gap-2 text-[11px]">
                {enrichJob.stats?.nts_checked > 0 && (
                  <>
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                      국세청 계속사업자 {enrichJob.stats.nts_active}개사
                    </span>
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                      휴업 {enrichJob.stats.nts_suspended}건
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold">
                      폐업 {enrichJob.stats.nts_closed}건
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold">
                      미등록 {enrichJob.stats.nts_unregistered}건 · 사업자번호 미보유 {enrichJob.stats.nts_skipped_no_brn}건
                    </span>
                  </>
                )}
                {(enrichJob.stats?.opendart_matched > 0 || enrichJob.stats?.opendart_not_listed > 0) && (
                  <span className="px-2 py-0.5 rounded bg-teal-100 text-teal-800 font-semibold">
                    OpenDART 공시 반영 {enrichJob.stats.opendart_matched}개사 (미공시 {enrichJob.stats.opendart_not_listed})
                  </span>
                )}
                {enrichJob.stats?.financials_updated > 0 && (
                  <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold">
                    3개년 재무 보강 {enrichJob.stats.financials_updated}개사
                  </span>
                )}
                {enrichJob.stats?.employees_updated > 0 && (
                  <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-semibold">
                    인원 보강 {enrichJob.stats.employees_updated}개사
                  </span>
                )}
                {enrichJob.stats?.address_updated > 0 && (
                  <span className="px-2 py-0.5 rounded bg-cyan-100 text-cyan-800 font-semibold">
                    전체주소 보강 {enrichJob.stats.address_updated}개사
                  </span>
                )}
                {(enrichJob.stats?.homepage_ok > 0 || enrichJob.stats?.homepage_fail > 0) && (
                  <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold">
                    홈페이지 정상 {enrichJob.stats.homepage_ok} / 접속실패 {enrichJob.stats.homepage_fail}
                  </span>
                )}
                {enrichJob.stats?.kipris_updated > 0 && (
                  <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-semibold">
                    KIPRIS 특허 {enrichJob.stats.kipris_updated}개사 · {enrichJob.stats.kipris_patents_saved ?? 0}건 저장
                  </span>
                )}
                {enrichJob.stats?.ntis_updated > 0 && (
                  <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold">
                    NTIS R&D {enrichJob.stats.ntis_updated}개사 · {enrichJob.stats.ntis_projects_saved ?? 0}건 저장
                  </span>
                )}
                {enrichJob.stats?.ai_updated > 0 && (
                  <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-semibold">
                    키워드·AI 재분석 {enrichJob.stats.ai_updated}건
                  </span>
                )}
              </div>

              {enrichJob.flagged && enrichJob.flagged.length > 0 && (
                <div className="pt-2 border-t border-slate-200 space-y-1">
                  <div className="font-bold text-rose-700">
                    이상 감지 기업 ({enrichJob.flagged.length}건 — 클릭 시 세부정보로 이동)
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                    {enrichJob.flagged.map((f: any, i: number) => (
                      <div
                        key={`${f.company_id}-${i}`}
                        className="inline-flex items-center rounded bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-medium overflow-hidden"
                      >
                        <Link
                          to={`/companies/${f.company_id}`}
                          className="px-2 py-1 hover:bg-rose-100"
                        >
                          <strong>{f.company_name}</strong> · {f.issue}
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDeleteFlagged(f.company_id, f.company_name)}
                          title={`${f.company_name} 즉시 삭제`}
                          className="px-1.5 py-1 border-l border-rose-200 text-rose-600 hover:bg-rose-600 hover:text-white transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 데이터 품질·결측 점검 퀵 필터 바 */}
      {quality && (
        <div className="bg-white px-4 py-3 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-slate-700 mr-1 whitespace-nowrap">데이터 품질 점검:</span>
          {[
            { k: '', l: `전체 (${quality.total})` },
            { k: 'brn', l: `사업자번호 누락 (${quality.missing_brn})` },
            { k: 'email', l: `이메일 누락 (${quality.missing_email})` },
            { k: 'phone', l: `전화번호 누락 (${quality.missing_phone})` },
            { k: 'address', l: `전체주소 누락 (${quality.missing_address ?? 0})` },
            { k: 'financials', l: `3개년 재무·인원 누락 (${quality.missing_financials ?? 0})` },
            { k: 'website', l: `홈페이지 누락 (${quality.missing_website})` },
            { k: 'needs_review', l: `추가 확인 필요 (${quality.needs_review})` },
            { k: 'inactive', l: `휴·폐업/제외 (${quality.inactive})` },
          ].map((item) => (
            <button
              key={item.k}
              onClick={() => {
                setMissingField(item.k);
                setSurveyExcludedFilter('');
              }}
              className={`px-2.5 py-1 rounded-full border font-semibold whitespace-nowrap transition-colors ${
                missingField === item.k && !surveyExcludedFilter
                  ? 'bg-amber-600 border-amber-600 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-amber-50'
              }`}
            >
              {item.l}
            </button>
          ))}
          <button
            onClick={() => {
              setMissingField('');
              setSurveyExcludedFilter((prev) => (prev === 'excluded' ? '' : 'excluded'));
            }}
            className={`px-2.5 py-1 rounded-full border font-semibold whitespace-nowrap transition-colors ${
              surveyExcludedFilter === 'excluded'
                ? 'bg-rose-600 border-rose-600 text-white'
                : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
            }`}
          >
            설문제외 ({quality.survey_excluded_count ?? 0})
          </button>
        </div>
      )}

      {/* 필터 바 */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-2">
          {[
            { v: '', l: '전체 발굴처' },
            { v: '협회', l: '협회 회원사' },
            { v: '박람회', l: '박람회·CES' },
            { v: 'KIPRIS 특허', l: 'KIPRIS 특허' },
            { v: 'NTIS R&D', l: 'NTIS R&D' },
            { v: '보도/문헌', l: '보도·문헌' },
            { v: '홈페이지', l: '홈페이지' },
          ].map((ch) => (
            <button
              key={ch.v}
              onClick={() => setSourceChannel(ch.v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                sourceChannel === ch.v
                  ? 'bg-brand-700 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {ch.l}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex flex-1 min-w-[240px] gap-1.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadCompanies()}
                placeholder="기업명, 대표자, 사업자번호, 핵심기술, 소재지 검색..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <button onClick={loadCompanies} className="px-4 py-2 rounded-lg bg-slate-800 text-white text-xs font-semibold whitespace-nowrap">
              검색
            </button>
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">분류 전체</option>
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>

          <select
            value={activityStatus}
            onChange={(e) => setActivityStatus(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">활동상태 전체</option>
            <option value="ACTIVE_SLEEPTECH">활동 확인</option>
            <option value="NEEDS_REVIEW">추가 확인 필요</option>
            <option value="UNVERIFIED">미검증</option>
            <option value="NON_SLEEPTECH">비슬립테크(제외)</option>
            <option value="INACTIVE">활동 중단·휴폐업</option>
          </select>

          <select
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">규모 전체</option>
            {Object.entries(SIZE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>

          <select
            value={surveyStatus}
            onChange={(e) => setSurveyStatus(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">설문상태 전체</option>
            <option value="SUBMITTED">설문 응답완료</option>
            <option value="PENDING">설문 대기</option>
            <option value="NONE">미발급</option>
          </select>

          <select
            value={surveyExcludedFilter}
            onChange={(e) => setSurveyExcludedFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">설문대상 전체</option>
            <option value="included">설문대상만</option>
            <option value="excluded">설문제외만</option>
          </select>
        </div>
      </div>

      {/* 설문대상 제외 변경사항 저장 바 */}
      {pendingExclusionCount > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 shadow-sm flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-amber-900">
            설문대상 제외 설정 <strong>{pendingExclusionCount}개사</strong>가 변경되었습니다. 아래 <strong>저장</strong> 버튼을 눌러야 반영됩니다.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingExclusions({})}
              disabled={savingExclusions}
              className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold"
            >
              변경 취소
            </button>
            <button
              type="button"
              onClick={handleSaveExclusions}
              disabled={savingExclusions}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-bold disabled:opacity-50"
            >
              {savingExclusions ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              설문제외 저장 ({pendingExclusionCount}건)
            </button>
          </div>
        </div>
      )}

      {/* 기업 리스트 테이블 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50/70">
          <span className="text-slate-600">
            우측 <strong>설문제외</strong> 체크 및 사유 선택 후 <strong>저장</strong> 버튼을 누르면 설문 발송·응답률 모수에서 제외됩니다.
          </span>
          <button
            type="button"
            onClick={handleSaveExclusions}
            disabled={savingExclusions || pendingExclusionCount === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-bold disabled:opacity-40 whitespace-nowrap"
          >
            {savingExclusions ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            설문제외 저장{pendingExclusionCount > 0 ? ` (${pendingExclusionCount}건)` : ''}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1060px] text-xs text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-2.5 py-3 w-11 text-center whitespace-nowrap">연번</th>
                <th className="px-3 py-3 whitespace-nowrap">기업명 / 대표자 · 사업자번호</th>
                <th className="px-2.5 py-3 w-16 whitespace-nowrap">소재지</th>
                <th className="px-3 py-3 min-w-[200px] whitespace-nowrap">전체주소</th>
                <th className="px-3 py-3 whitespace-nowrap">슬립테크 분류 / 특징</th>
                <th className="px-2.5 py-3 w-[124px] whitespace-nowrap">발굴처</th>
                <th className="px-2.5 py-3 w-[104px] whitespace-nowrap">활동 / 설문</th>
                <th className="px-2.5 py-3 w-[195px] whitespace-nowrap bg-rose-50/50 text-rose-800">설문제외 / 사유</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-slate-400">기업 리스트를 불러오는 중...</td>
                </tr>
              ) : pagedCompanies.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-slate-400">조건에 해당하는 기업이 없습니다.</td>
                </tr>
              ) : (
                pagedCompanies.map((c) => {
                  const act = ACTIVITY_META[c.activity_status] || ACTIVITY_META.UNVERIFIED;
                  const shortActLabel =
                    c.activity_status === 'ACTIVE_SLEEPTECH'
                      ? '활동 확인'
                      : c.activity_status === 'NEEDS_REVIEW'
                      ? '추가 확인'
                      : c.activity_status === 'NON_SLEEPTECH'
                      ? '비슬립테크'
                      : c.activity_status === 'INACTIVE'
                      ? '활동 중단'
                      : '미검증';
                  const surv = c.survey_summary;
                  const ex = getEffectiveExclusion(c);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => navigate(`/companies/${c.id}`)}
                      className={`hover:bg-blue-50/40 cursor-pointer transition-colors align-middle ${
                        ex.isDirty
                          ? 'bg-amber-50/60'
                          : ex.survey_excluded
                          ? 'bg-slate-50/80 text-slate-500'
                          : ''
                      }`}
                    >
                      <td className="px-2.5 py-3 text-center font-mono text-slate-400 whitespace-nowrap">
                        {c.seq_no ?? c.id}
                      </td>
                      <td className="px-3 py-3 max-w-[215px]">
                        <div className="font-bold text-[13px] text-slate-900 hover:text-blue-700 truncate" title={c.name}>
                          {c.name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={`대표 ${c.ceo_name || '-'} · ${c.business_reg_no || '미확인'}`}>
                          대표 {c.ceo_name || '-'} · {c.business_reg_no || '미확인'}
                        </div>
                      </td>
                      <td className="px-2.5 py-3 whitespace-nowrap font-semibold text-slate-700">
                        {c.region_sido || '미확인'}
                      </td>
                      <td className="px-3 py-3 max-w-[240px]">
                        <div
                          className={`text-[11px] truncate ${c.address && c.address.length >= 10 ? 'text-slate-700' : 'text-slate-400'}`}
                          title={c.address || '미등록'}
                        >
                          {c.address || '미등록'}
                        </div>
                      </td>
                      <td className="px-3 py-3 max-w-[220px]">
                        <div className="font-semibold text-brand-700 truncate">
                          {CATEGORY_LABELS[c.primary_category] || c.primary_category}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5" title={c.business_features || c.core_tech}>
                          {c.business_features || c.core_tech || '-'}
                        </div>
                      </td>
                      <td className="px-2.5 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(c.discovery_sources || []).length > 0 ? (
                            c.discovery_sources.slice(0, 2).map((s, idx) => (
                              <span
                                key={idx}
                                title={s.label}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                                  CHANNEL_BADGE_STYLES[s.channel] || CHANNEL_BADGE_STYLES['기타']
                                }`}
                              >
                                {s.channel}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-400 whitespace-nowrap">{c.data_source || '-'}</span>
                          )}
                          {(c.discovery_sources || []).length > 2 && (
                            <span className="text-[10px] text-slate-400 whitespace-nowrap">+{c.discovery_sources.length - 2}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            title={act.label}
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${act.badge}`}
                          >
                            {shortActLabel}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${
                              ex.survey_excluded
                                ? 'bg-rose-100 text-rose-700'
                                : surv?.status === 'SUBMITTED'
                                ? 'bg-blue-100 text-blue-800'
                                : surv?.status === 'PENDING'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-zinc-100 text-zinc-400'
                            }`}
                          >
                            {ex.survey_excluded
                              ? '설문 제외'
                              : surv?.status === 'SUBMITTED'
                              ? '설문 완료'
                              : surv?.status === 'PENDING'
                              ? '설문 대기'
                              : '미발급'}
                          </span>
                        </div>
                      </td>
                      <td
                        className="px-2.5 py-2.5 whitespace-nowrap bg-rose-50/20"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1.5">
                          <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={ex.survey_excluded}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                updatePendingExclusion(
                                  c,
                                  checked,
                                  checked ? ex.display_reason : ''
                                );
                              }}
                              className="w-4 h-4 rounded border-slate-300 accent-rose-600"
                              title="체크 후 상단 '설문제외 저장' 버튼을 클릭하면 저장됩니다."
                            />
                            <span className={`text-[11px] font-semibold ${ex.survey_excluded ? 'text-rose-700' : 'text-slate-500'}`}>
                              제외
                            </span>
                          </label>
                          <select
                            value={ex.display_reason}
                            onChange={(e) => {
                              const nextReason = e.target.value;
                              updatePendingExclusion(
                                c,
                                ex.survey_excluded,
                                nextReason
                              );
                            }}
                            disabled={!ex.survey_excluded}
                            className={`px-1.5 py-1 rounded border text-[11px] bg-white min-w-[104px] ${
                              ex.survey_excluded
                                ? 'border-rose-300 text-rose-800 font-semibold'
                                : ex.display_reason
                                ? 'border-slate-200 text-slate-600 bg-slate-50'
                                : 'border-slate-200 text-slate-400 bg-slate-50'
                            }`}
                            title={
                              ex.survey_excluded
                                ? '설문제외 사유 선택'
                                : ex.display_reason
                                ? `자동 감지 사유: ${ex.display_reason} (제외 체크 시 자동 적용)`
                                : '제외 체크 시 사유 선택 가능'
                            }
                          >
                            <option value="">사유 선택</option>
                            {SURVEY_EXCLUDE_REASONS.map((reason) => (
                              <option key={reason} value={reason}>
                                {reason}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 페이지네이션 */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              전체 {companies.length}개사 중 {(page - 1) * PAGE_SIZE + 1}~{Math.min(page * PAGE_SIZE, companies.length)}번 표시
            </span>
            <div className="flex items-center gap-1">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border disabled:opacity-40 hover:bg-slate-50"
              >
                이전
              </button>
              <span className="px-3 font-semibold">{page} / {totalPages}</span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border disabled:opacity-40 hover:bg-slate-50"
              >
                다음
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 신규 기업 등록 모달 */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleCreateCompany} className="bg-white rounded-xl max-w-xl w-full p-6 space-y-3 shadow-2xl">
            <div className="flex justify-between items-center pb-2 border-b">
              <h3 className="font-bold text-slate-900">신규 슬립테크 기업 등록</h3>
              <button type="button" onClick={() => setShowCreate(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-600">기업명 *</label>
                <input required value={newComp.name} onChange={(e) => setNewComp({ ...newComp, name: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">사업자등록번호</label>
                <input value={newComp.business_reg_no} onChange={(e) => setNewComp({ ...newComp, business_reg_no: e.target.value })} placeholder="000-00-00000" className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">대표자</label>
                <input value={newComp.ceo_name} onChange={(e) => setNewComp({ ...newComp, ceo_name: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">확보 출처(발굴처)</label>
                <input value={newComp.data_source} onChange={(e) => setNewComp({ ...newComp, data_source: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">슬립테크 분류</label>
                <select value={newComp.primary_category} onChange={(e) => setNewComp({ ...newComp, primary_category: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">사업화 단계</label>
                <select value={newComp.business_stage} onChange={(e) => setNewComp({ ...newComp, business_stage: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(STAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">회사전화번호</label>
                <input value={newComp.company_phone} onChange={(e) => setNewComp({ ...newComp, company_phone: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">회사 이메일</label>
                <input value={newComp.company_email} onChange={(e) => setNewComp({ ...newComp, company_email: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-slate-600">핵심기술 (슬립테크 중점)</label>
                <input value={newComp.core_tech} onChange={(e) => setNewComp({ ...newComp, core_tech: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-slate-600">생산제품 (슬립테크 중점)</label>
                <input value={newComp.main_products} onChange={(e) => setNewComp({ ...newComp, main_products: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-lg border text-xs">취소</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-brand-700 text-white text-xs font-semibold">저장</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
