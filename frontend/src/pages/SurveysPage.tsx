import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Eye,
  FileBarChart2,
  FileText,
  History,
  Loader2,
  Mail,
  Maximize2,
  Phone,
  PhoneCall,
  Save,
  Search,
  Send,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import SurveyEmailModal from '../components/SurveyEmailModal';
import SurveyResultView from '../components/SurveyResultView';
import {
  Company,
  Survey,
  SurveyEmailStatus,
  SurveyInvitation,
  SurveyProgressStage,
  User,
} from '../types';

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

const QUICK_MEMO_CHIPS = [
  '담당자 통화 완료 (메일 접수 확인)',
  '부재중 (재통화 필요)',
  '이메일 주소 변경·재발송 요청',
  '이번 주 내 설문 참여 예정',
  '담당자 부서 전달 완료',
  '참여 보류/거절',
];

export default function SurveysPage() {
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [activeSurveyId, setActiveSurveyId] = useState<number | null>(null);
  const [invitations, setInvitations] = useState<SurveyInvitation[]>([]);
  const [emailStatus, setEmailStatus] = useState<SurveyEmailStatus | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  // 필터
  const [searchInv, setSearchInv] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [emailFilter, setEmailFilter] = useState('');
  const [showAllRows, setShowAllRows] = useState(false);

  // 선택 발송 체크박스
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailModalTab, setEmailModalTab] = useState<'send' | 'logs'>('send');
  const [emailModalMode, setEmailModalMode] = useState<'BATCH_UNSENT' | 'SELECTED' | 'REMIND' | 'RETRY_FAILED'>('BATCH_UNSENT');

  // 인라인 진행체크 · 메모 즉시 저장 상태
  const [savingProgressId, setSavingProgressId] = useState<number | null>(null);
  const [savedMemoId, setSavedMemoId] = useState<number | null>(null);
  const [memoDrafts, setMemoDrafts] = useState<Record<number, string>>({});

  // 상세 통화·진행 메모 모달
  const [memoTarget, setMemoTarget] = useState<SurveyInvitation | null>(null);
  const [memoPhoneCalled, setMemoPhoneCalled] = useState(false);
  const [memoReceiptConfirmed, setMemoReceiptConfirmed] = useState(false);
  const [memoText, setMemoText] = useState('');
  const [memoSaving, setMemoSaving] = useState(false);

  const [previewInv, setPreviewInv] = useState<SurveyInvitation | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetErr, setResetErr] = useState('');

  const openSurveyUrl = `${window.location.origin}/survey`;
  const canEdit = me?.role === 'ADMIN' || me?.role === 'RESEARCHER';

  const loadSurveys = async () => {
    const [sRes, cRes, meRes] = await Promise.all([
      api.get('/api/surveys'),
      api.get('/api/companies'),
      api.get<User>('/api/auth/me').catch(() => ({ data: null })),
    ]);
    setSurveys(sRes.data);
    setCompanies(cRes.data);
    if (meRes.data) setMe(meRes.data);
    if (!activeSurveyId && sRes.data.length > 0) {
      setActiveSurveyId(sRes.data[0].id);
    }
  };

  const loadInvitations = async (sid: number) => {
    const [invRes, statusRes] = await Promise.all([
      api.get<SurveyInvitation[]>(`/api/surveys/${sid}/invitations`),
      api.get<SurveyEmailStatus>(`/api/surveys/${sid}/email-status`).catch(() => ({ data: null })),
    ]);
    setInvitations(invRes.data);
    if (statusRes.data) setEmailStatus(statusRes.data);
  };

  useEffect(() => {
    loadSurveys();
  }, []);

  useEffect(() => {
    if (activeSurveyId) loadInvitations(activeSurveyId);
  }, [activeSurveyId]);

  // 모달이 닫혀있어도 백그라운드 발송 중이면 진행률 3초마다 자동 갱신
  useEffect(() => {
    if (!activeSurveyId || emailStatus?.active_job?.status !== 'RUNNING') return;
    const timer = window.setInterval(() => {
      loadInvitations(activeSurveyId);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeSurveyId, emailStatus?.active_job?.status]);

  const handleIssueAllActive = async () => {
    if (!activeSurveyId) return;
    const activeIds = companies
      .filter((c) => c.activity_status === 'ACTIVE_SLEEPTECH' || c.activity_status === 'NEEDS_REVIEW')
      .map((c) => c.id);
    const res = await api.post(`/api/surveys/${activeSurveyId}/invitations/batch`, {
      company_ids: activeIds,
    });
    setInvitations(res.data);
    setNotice('전체 대상 기업에 고유 설문 링크가 발급되었습니다.');
    await loadSurveys();
    await loadInvitations(activeSurveyId);
  };

  const handleResetAllResponses = async () => {
    setResetErr('');
    setResetBusy(true);
    try {
      const res = await api.post('/api/admin/surveys/reset-all', { confirm_text: resetConfirmText });
      setNotice(res.data.message || '모든 설문 결과가 초기화되었습니다.');
      setResetModalOpen(false);
      setResetConfirmText('');
      await loadSurveys();
      if (activeSurveyId) await loadInvitations(activeSurveyId);
    } catch (err: any) {
      setResetErr(err.response?.data?.detail || '초기화에 실패했습니다.');
    } finally {
      setResetBusy(false);
    }
  };

  const handleDeleteSingleResponse = async (inv: SurveyInvitation) => {
    if (!window.confirm(`'${inv.company_name}'의 설문 응답 내용 전체를 삭제하시겠습니까?\n삭제 후 응답 대기 상태로 복원됩니다.`)) return;
    await api.delete(`/api/surveys/invitations/${inv.id}/response`);
    if (previewInv?.id === inv.id) {
      setPreviewInv(null);
    }
    setNotice(`'${inv.company_name}' 설문 응답이 전체 삭제되어 응답 대기 상태로 변경되었습니다.`);
    await loadSurveys();
    if (activeSurveyId) await loadInvitations(activeSurveyId);
  };

  const handleQuickProgressToggle = async (
    inv: SurveyInvitation,
    patch: { phone_called?: boolean; receipt_confirmed?: boolean }
  ) => {
    if (!canEdit) return;
    setSavingProgressId(inv.id);
    try {
      const res = await api.patch<SurveyInvitation>(
        `/api/surveys/invitations/${inv.id}/progress`,
        patch
      );
      setInvitations((prev) => prev.map((item) => (item.id === inv.id ? res.data : item)));
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '진행 상태 저장에 실패했습니다.');
    } finally {
      setSavingProgressId(null);
    }
  };

  const handleInlineMemoSave = async (inv: SurveyInvitation) => {
    if (!canEdit) return;
    if (!(inv.id in memoDrafts)) return;
    const draft = (memoDrafts[inv.id] ?? '').trim();
    const current = (inv.progress_memo || '').trim();
    if (draft === current) {
      setMemoDrafts((prev) => {
        const next = { ...prev };
        delete next[inv.id];
        return next;
      });
      return;
    }
    setSavingProgressId(inv.id);
    try {
      const res = await api.patch<SurveyInvitation>(
        `/api/surveys/invitations/${inv.id}/progress`,
        { progress_memo: draft }
      );
      setInvitations((prev) => prev.map((item) => (item.id === inv.id ? res.data : item)));
      setMemoDrafts((prev) => {
        const next = { ...prev };
        delete next[inv.id];
        return next;
      });
      setSavedMemoId(inv.id);
      setTimeout(() => setSavedMemoId((cur) => (cur === inv.id ? null : cur)), 1500);
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '메모 저장에 실패했습니다.');
    } finally {
      setSavingProgressId(null);
    }
  };

  const openMemoModal = (inv: SurveyInvitation) => {
    setMemoTarget(inv);
    setMemoPhoneCalled(Boolean(inv.phone_called));
    setMemoReceiptConfirmed(Boolean(inv.receipt_confirmed));
    setMemoText(inv.id in memoDrafts ? memoDrafts[inv.id] : inv.progress_memo || '');
  };

  const appendQuickChip = (chip: string) => {
    const stamp = new Date().toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const line = `[${stamp}] ${chip}`;
    setMemoText((prev) => (prev.trim() ? `${prev.trim()}\n${line}` : line));
  };

  const handleSaveMemoModal = async () => {
    if (!memoTarget || !canEdit) return;
    setMemoSaving(true);
    try {
      const res = await api.patch<SurveyInvitation>(
        `/api/surveys/invitations/${memoTarget.id}/progress`,
        {
          phone_called: memoPhoneCalled,
          receipt_confirmed: memoReceiptConfirmed,
          progress_memo: memoText,
        }
      );
      setInvitations((prev) => prev.map((item) => (item.id === memoTarget.id ? res.data : item)));
      setMemoDrafts((prev) => {
        const next = { ...prev };
        delete next[memoTarget.id];
        return next;
      });
      setNotice(`'${memoTarget.company_name}' 설문 진행상태 및 통화내용 메모가 저장되었습니다.`);
      setMemoTarget(null);
    } catch (err: any) {
      setNotice(err.response?.data?.detail || '진행 메모 저장에 실패했습니다.');
    } finally {
      setMemoSaving(false);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  // 진행단계별 집계 (누적 현황)
  const stageStats = useMemo(() => {
    const total = invitations.length;
    const emailSent = invitations.filter((i) => i.email_status === 'SENT').length;
    const phoneCalled = invitations.filter((i) => i.phone_called).length;
    const receiptConfirmed = invitations.filter((i) => i.receipt_confirmed).length;
    const submitted = invitations.filter((i) => i.status === 'SUBMITTED').length;
    const notStarted = invitations.filter((i) => (i.progress_stage || 'NOT_STARTED') === 'NOT_STARTED').length;
    const memoCount = invitations.filter((i) => Boolean((i.progress_memo || '').trim())).length;
    return { total, emailSent, phoneCalled, receiptConfirmed, submitted, notStarted, memoCount };
  }, [invitations]);

  const filteredInvitations = useMemo(() => {
    return invitations.filter((inv) => {
      const stg = (inv.progress_stage || 'NOT_STARTED') as SurveyProgressStage;
      if (stageFilter === 'NOT_STARTED' && stg !== 'NOT_STARTED') return false;
      if (stageFilter === 'EMAIL_SENT' && inv.email_status !== 'SENT') return false;
      if (stageFilter === 'PHONE_CALLED' && !inv.phone_called) return false;
      if (stageFilter === 'RECEIPT_CONFIRMED' && !inv.receipt_confirmed) return false;
      if (stageFilter === 'SUBMITTED' && inv.status !== 'SUBMITTED') return false;
      if (stageFilter === 'NEED_CALL' && (inv.email_status !== 'SENT' || inv.phone_called || inv.status === 'SUBMITTED')) return false;
      if (stageFilter === 'HAS_MEMO' && !(inv.progress_memo || '').trim()) return false;

      if (emailFilter === 'NO_EMAIL' && inv.has_valid_email) return false;
      if (emailFilter === 'NOT_SENT' && (!inv.has_valid_email || inv.email_status !== 'NOT_SENT')) return false;
      if (emailFilter === 'SENT' && inv.email_status !== 'SENT') return false;
      if (emailFilter === 'FAILED' && inv.email_status !== 'FAILED') return false;

      if (searchInv.trim()) {
        const q = searchInv.trim().toLowerCase();
        const matchName = inv.company_name.toLowerCase().includes(q);
        const matchEmail = (inv.company_email || inv.respondent_email || '').toLowerCase().includes(q);
        const matchPhone = (inv.company_phone || '').toLowerCase().includes(q);
        const matchMemo = (inv.progress_memo || '').toLowerCase().includes(q);
        if (!matchName && !matchEmail && !matchPhone && !matchMemo) return false;
      }
      return true;
    });
  }, [invitations, stageFilter, emailFilter, searchInv]);

  const visibleInvitations = showAllRows ? filteredInvitations : filteredInvitations.slice(0, 100);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectableVisible = useMemo(
    () => visibleInvitations.filter((inv) => inv.has_valid_email),
    [visibleInvitations]
  );
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((inv) => selectedSet.has(inv.id));

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectVisible = () => {
    if (allVisibleSelected) {
      const visIds = new Set(selectableVisible.map((i) => i.id));
      setSelectedIds((prev) => prev.filter((id) => !visIds.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...selectableVisible.map((i) => i.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const openEmailModal = (
    tab: 'send' | 'logs',
    mode: 'BATCH_UNSENT' | 'SELECTED' | 'REMIND' | 'RETRY_FAILED' = 'BATCH_UNSENT'
  ) => {
    setEmailModalTab(tab);
    setEmailModalMode(mode);
    setEmailModalOpen(true);
  };

  const openSingleEmailModal = (inv: SurveyInvitation) => {
    setSelectedIds([inv.id]);
    openEmailModal('send', 'SELECTED');
  };

  const activeJob = emailStatus?.active_job || null;
  const isJobRunning = activeJob?.status === 'RUNNING';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">설문진행 관리 및 기업별 설문결과 조회</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            메일발송 → 전화통화 → 접수확인 → 설문완료 진행 체크, 전화번호·통화메모 관리 및 설문결과 조회
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && activeSurveyId && (
            <button
              onClick={() => openEmailModal('send', selectedIds.length > 0 ? 'SELECTED' : 'BATCH_UNSENT')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap shadow-sm"
            >
              <Mail className="w-3.5 h-3.5" /> 설문 메일 자동발송
            </button>
          )}
          {activeSurveyId && (
            <button
              onClick={() => openEmailModal('logs', 'BATCH_UNSENT')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" /> 발송 이력
            </button>
          )}
          <Link
            to="/survey-analysis"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-bold whitespace-nowrap"
          >
            <FileBarChart2 className="w-3.5 h-3.5" /> 항목별 분석(보고서용)
          </Link>
          <a
            href="/survey"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap"
          >
            설문조사 작성화면 열기 <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            onClick={() => copyText('open_survey', openSurveyUrl)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap"
          >
            {copiedId === 'open_survey' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedId === 'open_survey' ? '공용 링크 복사됨' : '공용 설문링크 복사'}
          </button>
          {canEdit && (
            <button
              onClick={handleIssueAllActive}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" /> 미발급 기업 일괄 발급
            </button>
          )}
          {me?.role === 'ADMIN' && stageStats.submitted > 0 && (
            <button
              onClick={() => {
                setResetErr('');
                setResetConfirmText('');
                setResetModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" /> 설문결과 전체 초기화
            </button>
          )}
        </div>
      </div>

      {/* 4단계 설문진행 파이프라인 요약 (클릭 시 단계별 필터) */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            설문 진행단계 현황{' '}
            <span className="text-slate-400 font-normal">
              (전체 대상 {stageStats.total}개사 · 단계 카드를 클릭하면 해당 기업만 필터링됩니다)
            </span>
          </div>
          {stageFilter && (
            <button
              onClick={() => setStageFilter('')}
              className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
            >
              단계 필터 해제
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              key: 'EMAIL_SENT',
              step: '1단계',
              title: '메일발송',
              count: stageStats.emailSent,
              sub: `이메일 보유 ${emailStatus?.summary.with_email ?? '-'}개사 중`,
              icon: Mail,
              activeCls: 'border-blue-500 ring-2 ring-blue-100 bg-blue-50/60',
              idleCls: 'border-blue-200 hover:border-blue-400 bg-white',
              numCls: 'text-blue-700',
              iconCls: 'text-blue-600',
            },
            {
              key: 'PHONE_CALLED',
              step: '2단계',
              title: '전화통화',
              count: stageStats.phoneCalled,
              sub: `발송 후 미통화 ${Math.max(0, stageStats.emailSent - stageStats.phoneCalled)}개사`,
              icon: PhoneCall,
              activeCls: 'border-amber-500 ring-2 ring-amber-100 bg-amber-50/60',
              idleCls: 'border-amber-200 hover:border-amber-400 bg-white',
              numCls: 'text-amber-700',
              iconCls: 'text-amber-600',
            },
            {
              key: 'RECEIPT_CONFIRMED',
              step: '3단계',
              title: '접수확인',
              count: stageStats.receiptConfirmed,
              sub: `진행메모 기록 ${stageStats.memoCount}개사`,
              icon: UserCheck,
              activeCls: 'border-purple-500 ring-2 ring-purple-100 bg-purple-50/60',
              idleCls: 'border-purple-200 hover:border-purple-400 bg-white',
              numCls: 'text-purple-700',
              iconCls: 'text-purple-600',
            },
            {
              key: 'SUBMITTED',
              step: '4단계',
              title: '설문완료',
              count: stageStats.submitted,
              sub:
                stageStats.total > 0
                  ? `응답률 ${((stageStats.submitted / stageStats.total) * 100).toFixed(1)}%`
                  : '응답률 0%',
              icon: CheckCircle2,
              activeCls: 'border-emerald-500 ring-2 ring-emerald-100 bg-emerald-50/60',
              idleCls: 'border-emerald-200 hover:border-emerald-400 bg-white',
              numCls: 'text-emerald-700',
              iconCls: 'text-emerald-600',
            },
          ].map((card, idx) => {
            const Icon = card.icon;
            const isSelected = stageFilter === card.key;
            return (
              <div key={card.key} className="relative flex items-stretch">
                <button
                  type="button"
                  onClick={() => setStageFilter(isSelected ? '' : card.key)}
                  className={`flex-1 text-left p-4 rounded-xl border transition-all ${
                    isSelected ? card.activeCls : card.idleCls
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 font-bold text-slate-700">
                      <Icon className={`w-4 h-4 ${card.iconCls}`} />
                      {card.step} · {card.title}
                    </span>
                    <span className="text-[11px] text-slate-400">{isSelected ? '필터 중' : '보기'}</span>
                  </div>
                  <div className={`text-2xl font-extrabold mt-1.5 ${card.numCls}`}>{card.count}개사</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{card.sub}</div>
                </button>
                {idx < 3 && (
                  <div className="hidden lg:flex items-center -mr-2.5 pl-0.5 z-10 text-slate-300 pointer-events-none">
                    <ArrowRight className="w-4 h-4" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 이메일 자동발송 요약 & 실시간 진행 바 */}
      {emailStatus && (
        <div className="bg-white p-4 rounded-xl border border-indigo-200 shadow-sm text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                <Mail className="w-4 h-4 text-indigo-600" /> 설문 메일 발송 현황
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                  emailStatus.smtp.configured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {emailStatus.smtp.configured ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <AlertCircle className="w-3 h-3" />
                )}
                {emailStatus.smtp.configured
                  ? `SMTP 연동 (${emailStatus.smtp.from_email})`
                  : 'SMTP 미설정 (.env 등록 필요)'}
              </span>
              <span className="text-slate-600">
                이메일 보유 <strong className="text-slate-900">{emailStatus.summary.with_email}</strong>개사 (미등록{' '}
                {emailStatus.summary.without_email}개사) · 발송 완료{' '}
                <strong className="text-emerald-700">{emailStatus.summary.sent_count}</strong> · 미발송{' '}
                <strong className="text-blue-700">{emailStatus.summary.not_sent_eligible}</strong> · 실패{' '}
                <strong className="text-rose-700">{emailStatus.summary.failed_count}</strong>
              </span>
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => openEmailModal('send', 'BATCH_UNSENT')}
                  className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold"
                >
                  미발송 일괄 ({emailStatus.summary.not_sent_eligible})
                </button>
                <button
                  onClick={() => openEmailModal('send', 'REMIND')}
                  className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold"
                >
                  미응답 리마인드 ({emailStatus.summary.remind_eligible})
                </button>
                {emailStatus.summary.failed_count > 0 && (
                  <button
                    onClick={() => openEmailModal('send', 'RETRY_FAILED')}
                    className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold"
                  >
                    실패 재시도 ({emailStatus.summary.failed_count})
                  </button>
                )}
              </div>
            )}
          </div>

          {isJobRunning && activeJob && (
            <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-blue-900 font-semibold">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                메일 일괄 발송 진행 중: {activeJob.processed}/{activeJob.total} (성공 {activeJob.sent}, 실패 {activeJob.failed})
                {activeJob.current_company && ` · 현재: ${activeJob.current_company}`}
              </div>
              <button
                onClick={() => openEmailModal('send', 'BATCH_UNSENT')}
                className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                진행창 열기
              </button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-sm flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} className="text-blue-500 hover:text-blue-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 필터 바 */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center gap-2.5 text-xs">
        <div className="flex flex-wrap gap-1.5">
          {[
            { v: '', l: `전체 (${invitations.length})` },
            { v: 'NOT_STARTED', l: `발송대기 (${stageStats.notStarted})` },
            { v: 'NEED_CALL', l: '발송후 통화필요' },
            { v: 'PHONE_CALLED', l: `전화통화 (${stageStats.phoneCalled})` },
            { v: 'RECEIPT_CONFIRMED', l: `접수확인 (${stageStats.receiptConfirmed})` },
            { v: 'SUBMITTED', l: `설문완료 (${stageStats.submitted})` },
            { v: 'HAS_MEMO', l: `메모있음 (${stageStats.memoCount})` },
          ].map((t) => (
            <button
              key={t.v}
              onClick={() => setStageFilter(t.v)}
              className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap ${
                stageFilter === t.v ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t.l}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
          <input
            value={searchInv}
            onChange={(e) => setSearchInv(e.target.value)}
            placeholder="기업명, 전화번호, 이메일, 메모 검색..."
            className="w-full pl-9 pr-3 py-1.5 border rounded-lg"
          />
        </div>

        <select
          value={emailFilter}
          onChange={(e) => setEmailFilter(e.target.value)}
          className="px-3 py-1.5 border rounded-lg bg-white"
        >
          <option value="">메일 발송상태 전체</option>
          <option value="NOT_SENT">미발송 (이메일 보유)</option>
          <option value="SENT">발송 완료</option>
          <option value="FAILED">발송 실패</option>
          <option value="NO_EMAIL">이메일 미등록</option>
        </select>
      </div>

      {/* 선택 발송 액션 바 */}
      {canEdit && selectedIds.length > 0 && (
        <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-indigo-900">
            총 {selectedIds.length}개사 선택됨
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => openEmailModal('send', 'SELECTED')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              <Mail className="w-3.5 h-3.5" /> 선택한 {selectedIds.length}개사 메일 발송
            </button>
            <button
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-800 font-semibold"
            >
              선택 해제
            </button>
          </div>
        </div>
      )}

      {/* 기업별 설문진행 관리 테이블 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-800">
            기업별 설문진행 관리 ({filteredInvitations.length}개사)
          </span>
          <div className="flex items-center gap-3">
            <span className="text-slate-400">
              {showAllRows || filteredInvitations.length <= 100
                ? `${visibleInvitations.length}개사 표시 중`
                : `상위 100개사 표시 중 (전체 ${filteredInvitations.length}개사)`}
            </span>
            {filteredInvitations.length > 100 && (
              <button
                onClick={() => setShowAllRows((v) => !v)}
                className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
              >
                {showAllRows ? '100개사만 보기' : `전체 ${filteredInvitations.length}개사 보기`}
              </button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1260px] text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                {canEdit && (
                  <th className="px-3 py-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectVisible}
                      title="표시된 유효 이메일 기업 전체 선택"
                      className="rounded border-slate-300"
                    />
                  </th>
                )}
                <th className="px-3 py-3 whitespace-nowrap">기업명</th>
                <th className="px-2.5 py-3 text-center whitespace-nowrap bg-blue-50/50 text-blue-800">1. 메일발송</th>
                <th className="px-2.5 py-3 text-center whitespace-nowrap bg-amber-50/50 text-amber-800">2. 전화통화</th>
                <th className="px-2.5 py-3 text-center whitespace-nowrap bg-purple-50/50 text-purple-800">3. 접수확인</th>
                <th className="px-2.5 py-3 text-center whitespace-nowrap bg-emerald-50/50 text-emerald-800">4. 설문완료</th>
                <th className="px-3 py-3 whitespace-nowrap">전화번호</th>
                <th className="px-3 py-3 whitespace-nowrap">기업 이메일</th>
                <th className="px-3 py-3 whitespace-nowrap min-w-[230px]">메모</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">조회 및 발송</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleInvitations.map((inv) => {
                const displayEmail = inv.company_email || inv.respondent_email || '';
                const isRowSaving = savingProgressId === inv.id;
                const emailSent = inv.email_status === 'SENT';
                const isSubmitted = inv.status === 'SUBMITTED';
                const memoInputValue = inv.id in memoDrafts ? memoDrafts[inv.id] : inv.progress_memo || '';

                return (
                  <tr key={inv.id} className="hover:bg-blue-50/30 align-middle">
                    {canEdit && (
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedSet.has(inv.id)}
                          disabled={!inv.has_valid_email}
                          onChange={() => toggleSelectOne(inv.id)}
                          className="rounded border-slate-300 disabled:opacity-30"
                        />
                      </td>
                    )}

                    {/* 기업명 */}
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                      <Link
                        to={`/companies/${inv.company_id}`}
                        className="hover:text-blue-700 hover:underline"
                      >
                        {inv.company_name}
                      </Link>
                    </td>

                    {/* 1. 메일발송 체크박스 */}
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap bg-blue-50/20">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <input
                          type="checkbox"
                          checked={emailSent}
                          readOnly
                          onClick={(e) => {
                            e.preventDefault();
                            if (canEdit && inv.has_valid_email) openSingleEmailModal(inv);
                          }}
                          title={
                            !inv.has_valid_email
                              ? '이메일 미등록'
                              : inv.email_status === 'FAILED'
                              ? `발송 실패: ${inv.last_email_error || ''}`
                              : emailSent
                              ? `발송 완료 (${inv.email_send_count}회) · 클릭하여 재발송`
                              : '클릭하여 설문 메일 발송'
                          }
                          className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
                        />
                        {!inv.has_valid_email ? (
                          <span className="text-[10px] text-zinc-400">미등록</span>
                        ) : inv.email_status === 'FAILED' ? (
                          <span className="text-[10px] text-rose-600 font-semibold" title={inv.last_email_error}>
                            실패
                          </span>
                        ) : emailSent ? (
                          <span className="text-[10px] text-blue-700 font-mono">
                            {inv.last_sent_at ? fmtShortDate(inv.last_sent_at) : `${inv.email_send_count}회`}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">미발송</span>
                        )}
                      </div>
                    </td>

                    {/* 2. 전화통화 체크박스 */}
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap bg-amber-50/20">
                      <label className="inline-flex flex-col items-center gap-0.5 cursor-pointer select-none">
                        {isRowSaving ? (
                          <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                        ) : (
                          <input
                            type="checkbox"
                            checked={Boolean(inv.phone_called)}
                            disabled={!canEdit}
                            onChange={(e) =>
                              handleQuickProgressToggle(inv, { phone_called: e.target.checked })
                            }
                            className="w-4 h-4 rounded border-slate-300 accent-amber-500 disabled:opacity-50"
                          />
                        )}
                        <span
                          className={`text-[10px] font-mono ${
                            inv.phone_called ? 'text-amber-700 font-semibold' : 'text-slate-400 font-sans'
                          }`}
                        >
                          {inv.phone_called
                            ? inv.phone_called_at
                              ? fmtShortDate(inv.phone_called_at)
                              : '완료'
                            : '-'}
                        </span>
                      </label>
                    </td>

                    {/* 3. 접수확인 체크박스 */}
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap bg-purple-50/20">
                      <label className="inline-flex flex-col items-center gap-0.5 cursor-pointer select-none">
                        {isRowSaving ? (
                          <Loader2 className="w-4 h-4 animate-spin text-purple-600" />
                        ) : (
                          <input
                            type="checkbox"
                            checked={Boolean(inv.receipt_confirmed)}
                            disabled={!canEdit}
                            onChange={(e) =>
                              handleQuickProgressToggle(inv, { receipt_confirmed: e.target.checked })
                            }
                            className="w-4 h-4 rounded border-slate-300 accent-purple-600 disabled:opacity-50"
                          />
                        )}
                        <span
                          className={`text-[10px] font-mono ${
                            inv.receipt_confirmed ? 'text-purple-700 font-semibold' : 'text-slate-400 font-sans'
                          }`}
                        >
                          {inv.receipt_confirmed
                            ? inv.receipt_confirmed_at
                              ? fmtShortDate(inv.receipt_confirmed_at)
                              : '확인'
                            : '-'}
                        </span>
                      </label>
                    </td>

                    {/* 4. 설문완료 체크박스 */}
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap bg-emerald-50/20">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <input
                          type="checkbox"
                          checked={isSubmitted}
                          readOnly
                          onClick={(e) => {
                            e.preventDefault();
                            if (inv.response) setPreviewInv(inv);
                          }}
                          title={isSubmitted ? '설문 응답 완료 (클릭하여 빠른조회)' : '응답 대기'}
                          className="w-4 h-4 rounded border-slate-300 accent-emerald-600 cursor-pointer"
                        />
                        <span
                          className={`text-[10px] font-mono ${
                            isSubmitted ? 'text-emerald-700 font-semibold' : 'text-slate-400 font-sans'
                          }`}
                        >
                          {isSubmitted
                            ? inv.submitted_at
                              ? fmtShortDate(inv.submitted_at)
                              : '완료'
                            : '대기'}
                        </span>
                      </div>
                    </td>

                    {/* 전화번호 */}
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {inv.company_phone ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700">
                          <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                          {inv.company_phone}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>

                    {/* 기업 이메일 */}
                    <td className="px-3 py-2.5 max-w-[200px] truncate" title={displayEmail}>
                      <span className="font-mono text-[11px] text-slate-600">
                        {displayEmail || '-'}
                      </span>
                    </td>

                    {/* 메모 (인라인 즉시 입력 + 상세 모달 확장) */}
                    <td className="px-3 py-2.5 min-w-[230px]">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={memoInputValue}
                          disabled={!canEdit}
                          onChange={(e) =>
                            setMemoDrafts((prev) => ({ ...prev, [inv.id]: e.target.value }))
                          }
                          onBlur={() => handleInlineMemoSave(inv)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder={canEdit ? '통화·진행 메모 입력 후 Enter...' : '-'}
                          title={inv.progress_memo || ''}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 ${
                            inv.progress_memo
                              ? 'border-amber-200 bg-amber-50/50 text-slate-800'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        />
                        {savedMemoId === inv.id ? (
                          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <button
                            type="button"
                            onClick={() => openMemoModal(inv)}
                            title="상세 통화메모 · 빠른입력 모달 열기"
                            className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-500 hover:text-slate-800 shrink-0"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>

                    {/* 조회 및 발송 액션 */}
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        {canEdit && inv.has_valid_email && (
                          <button
                            onClick={() => openSingleEmailModal(inv)}
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold whitespace-nowrap shrink-0"
                            title={`${inv.company_name}에 설문 메일 발송`}
                          >
                            <Mail className="w-3 h-3 shrink-0" /> {emailSent ? '재발송' : '메일'}
                          </button>
                        )}
                        {inv.response && (
                          <button
                            onClick={() => setPreviewInv(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            <Eye className="w-3 h-3 shrink-0" /> 빠른조회
                          </button>
                        )}
                        {inv.response && me?.role === 'ADMIN' && (
                          <button
                            onClick={() => handleDeleteSingleResponse(inv)}
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold whitespace-nowrap shrink-0"
                            title="개별 설문 응답 삭제"
                          >
                            <Trash2 className="w-3 h-3 shrink-0" /> 삭제
                          </button>
                        )}
                        <Link
                          to={`/companies/${inv.company_id}/survey`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-brand-700 hover:bg-brand-800 text-white font-semibold whitespace-nowrap shrink-0"
                        >
                          <ClipboardCheck className="w-3 h-3 shrink-0" /> {inv.response ? '상세·수정' : '대리입력'}
                        </Link>
                        <Link
                          to={`/companies/${inv.company_id}`}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium whitespace-nowrap shrink-0"
                        >
                          <FileText className="w-3 h-3 shrink-0" /> 기업
                        </Link>
                        <button
                          onClick={() => copyText(String(inv.id), inv.survey_url)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium whitespace-nowrap shrink-0"
                          title={inv.survey_url}
                        >
                          {copiedId === String(inv.id) ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          링크
                        </button>
                        <a
                          href={`/s/${inv.token}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 font-medium whitespace-nowrap shrink-0"
                        >
                          설문 <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 상세 통화내용 · 진행관리 메모 모달 */}
      {memoTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden">
            <div className="bg-brand-800 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold flex items-center gap-1.5">
                  <PhoneCall className="w-4 h-4 text-blue-200" />
                  {memoTarget.company_name} — 설문진행 · 통화내용 메모
                </h2>
                <p className="text-[11px] text-blue-200 mt-0.5 font-mono">
                  전화: {memoTarget.company_phone || '미등록'} · 메일: {memoTarget.company_email || memoTarget.respondent_email || '미등록'}
                </p>
              </div>
              <button onClick={() => setMemoTarget(null)} className="p-1.5 rounded-lg hover:bg-white/15">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                {[
                  { label: '1. 메일발송', done: memoTarget.email_status === 'SENT', cls: 'bg-blue-600 text-white' },
                  { label: '2. 전화통화', done: memoPhoneCalled, cls: 'bg-amber-500 text-white' },
                  { label: '3. 접수확인', done: memoReceiptConfirmed, cls: 'bg-purple-600 text-white' },
                  { label: '4. 설문완료', done: memoTarget.status === 'SUBMITTED', cls: 'bg-emerald-600 text-white' },
                ].map((s, idx) => (
                  <div key={s.label} className="flex items-center gap-1.5">
                    <span
                      className={`px-2.5 py-1 rounded-full font-bold whitespace-nowrap ${
                        s.done ? s.cls : 'bg-white border border-slate-200 text-slate-400'
                      }`}
                    >
                      {s.label}
                    </span>
                    {idx < 3 && <ArrowRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-amber-200 bg-amber-50/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={memoPhoneCalled}
                    disabled={!canEdit}
                    onChange={(e) => setMemoPhoneCalled(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-amber-600"
                  />
                  <div>
                    <div className="font-bold text-slate-900">전화통화 완료</div>
                    <div className="text-[11px] text-slate-500">담당자 또는 대표번호 통화 여부</div>
                  </div>
                </label>
                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-purple-200 bg-purple-50/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={memoReceiptConfirmed}
                    disabled={!canEdit}
                    onChange={(e) => setMemoReceiptConfirmed(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-purple-600"
                  />
                  <div>
                    <div className="font-bold text-slate-900">담당자 접수확인</div>
                    <div className="text-[11px] text-slate-500">설문 메일 수신·담당자 전달 확인</div>
                  </div>
                </label>
              </div>

              {canEdit && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-600">빠른 통화결과 추가 (클릭 시 시간과 함께 입력)</div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_MEMO_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => appendQuickChip(chip)}
                        className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-100 hover:text-blue-800 text-slate-700 font-medium transition-colors"
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800">통화내용 · 진행내용 메모</label>
                  {memoTarget.progress_updated_at && (
                    <span className="text-[11px] text-slate-400">
                      최근 수정: {memoTarget.progress_updated_by} ({fmtShortDate(memoTarget.progress_updated_at)})
                    </span>
                  )}
                </div>
                <textarea
                  rows={6}
                  value={memoText}
                  disabled={!canEdit}
                  onChange={(e) => setMemoText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canEdit) {
                      e.preventDefault();
                      handleSaveMemoModal();
                    }
                  }}
                  placeholder="예: [12-30 14:20] 마케팅팀 김과장 통화, 설문 메일 정상 수신 확인. 이번 주 금요일까지 응답 예정."
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
              <span className="text-slate-400">{canEdit ? 'Ctrl + Enter로 빠르게 저장할 수 있습니다.' : '열람 전용 계정입니다.'}</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setMemoTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold"
                >
                  닫기
                </button>
                {canEdit && (
                  <button
                    onClick={handleSaveMemoModal}
                    disabled={memoSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-bold disabled:opacity-40"
                  >
                    {memoSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    저장하기
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 설문 메일 자동 발송 & 이력 모달 */}
      {activeSurveyId && (
        <SurveyEmailModal
          open={emailModalOpen}
          initialTab={emailModalTab}
          initialMode={emailModalMode}
          surveyId={activeSurveyId}
          selectedInvitationIds={selectedIds}
          invitations={invitations}
          emailStatus={emailStatus}
          me={me}
          onClose={() => setEmailModalOpen(false)}
          onRefresh={async () => {
            await loadInvitations(activeSurveyId);
          }}
        />
      )}

      {/* 설문결과 전체 초기화 확인 모달 (ADMIN 전용) */}
      {resetModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-rose-700 flex items-center gap-1.5">
                <Trash2 className="w-5 h-5" /> 등록된 설문결과 전체 삭제 (초기화)
              </h2>
              <button onClick={() => setResetModalOpen(false)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              현재 등록된 <strong className="text-rose-700">{stageStats.submitted}개사</strong>의 설문 응답 결과를 모두 삭제하고,
              전체 {invitations.length}개사를 <strong>응답 대기(PENDING)</strong> 상태로 초기화합니다.
              <br />
              <span className="text-slate-500">※ 기업 마스터 DB와 기업별 고유 설문 링크는 그대로 유지됩니다.</span>
            </p>
            {resetErr && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{resetErr}</div>
            )}
            <div className="space-y-1.5 text-xs">
              <label className="font-semibold text-slate-700">
                계속 진행하려면 아래 칸에 <strong className="text-rose-700">초기화</strong> 를 입력해 주세요.
              </label>
              <input
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder="초기화"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1 text-xs">
              <button
                onClick={() => setResetModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold text-slate-700"
              >
                취소
              </button>
              <button
                onClick={handleResetAllResponses}
                disabled={resetBusy || resetConfirmText.trim() !== '초기화'}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-40"
              >
                {resetBusy ? '초기화 중...' : '전체 설문결과 삭제'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 기업별 Q1~Q19 설문결과 빠른 조회 모달 */}
      {previewInv && previewInv.response && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-slate-50 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="bg-brand-800 text-white px-6 py-4 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-bold">{previewInv.company_name} — 설문조사 결과 (Q1~Q19)</h2>
                <p className="text-xs text-blue-200">기업별 전체 응답 내역 조회</p>
              </div>
              <div className="flex items-center gap-2">
                {me?.role === 'ADMIN' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteSingleResponse(previewInv)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> 설문내용 전체 삭제
                  </button>
                )}
                <Link
                  to={`/companies/${previewInv.company_id}/survey`}
                  className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold whitespace-nowrap"
                >
                  전체 화면으로 보기 / 수정
                </Link>
                <button onClick={() => setPreviewInv(null)} className="p-1.5 rounded-lg hover:bg-white/15">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-5 overflow-y-auto">
              <SurveyResultView response={previewInv.response} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
