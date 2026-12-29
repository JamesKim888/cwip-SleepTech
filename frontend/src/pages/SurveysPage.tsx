import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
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
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import SurveyEmailModal from '../components/SurveyEmailModal';
import SurveyResultView from '../components/SurveyResultView';
import { Company, Survey, SurveyEmailStatus, SurveyInvitation, User } from '../types';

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

export default function SurveysPage() {
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [activeSurveyId, setActiveSurveyId] = useState<number | null>(null);
  const [invitations, setInvitations] = useState<SurveyInvitation[]>([]);
  const [emailStatus, setEmailStatus] = useState<SurveyEmailStatus | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  // 기업별 설문결과 조회 필터
  const [searchInv, setSearchInv] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [emailFilter, setEmailFilter] = useState('');
  const [interestFilter, setInterestFilter] = useState('');
  const [showAllRows, setShowAllRows] = useState(false);

  // 선택 발송 체크박스
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailModalTab, setEmailModalTab] = useState<'send' | 'logs'>('send');
  const [emailModalMode, setEmailModalMode] = useState<'BATCH_UNSENT' | 'SELECTED' | 'REMIND' | 'RETRY_FAILED'>('BATCH_UNSENT');

  const [previewInv, setPreviewInv] = useState<SurveyInvitation | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetErr, setResetErr] = useState('');

  const openSurveyUrl = `${window.location.origin}/survey`;
  const canSendEmail = me?.role === 'ADMIN' || me?.role === 'RESEARCHER';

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
    if (!window.confirm(`'${inv.company_name}'의 설문 응답 결과를 삭제하시겠습니까?`)) return;
    await api.delete(`/api/surveys/invitations/${inv.id}/response`);
    setNotice(`'${inv.company_name}' 설문 응답이 삭제되어 응답 대기 상태로 변경되었습니다.`);
    await loadSurveys();
    if (activeSurveyId) await loadInvitations(activeSurveyId);
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const filteredInvitations = useMemo(() => {
    return invitations.filter((inv) => {
      if (statusFilter && inv.status !== statusFilter) return false;
      if (interestFilter && inv.response?.program_interest !== interestFilter) return false;
      if (emailFilter === 'NO_EMAIL' && inv.has_valid_email) return false;
      if (emailFilter === 'NOT_SENT' && (!inv.has_valid_email || inv.email_status !== 'NOT_SENT')) return false;
      if (emailFilter === 'SENT' && inv.email_status !== 'SENT') return false;
      if (emailFilter === 'FAILED' && inv.email_status !== 'FAILED') return false;
      if (searchInv.trim()) {
        const q = searchInv.trim().toLowerCase();
        const matchName = inv.company_name.toLowerCase().includes(q);
        const matchEmail = (inv.company_email || inv.respondent_email || '').toLowerCase().includes(q);
        if (!matchName && !matchEmail) return false;
      }
      return true;
    });
  }, [invitations, statusFilter, emailFilter, interestFilter, searchInv]);

  const visibleInvitations = showAllRows ? filteredInvitations : filteredInvitations.slice(0, 100);
  const submittedCount = invitations.filter((i) => i.status === 'SUBMITTED').length;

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
          <h1 className="text-2xl font-bold text-slate-900">설문조사 화면 및 기업별 설문결과 조회</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            구글 설문지 전 문항(Q1~Q19 + 개인정보 동의) 웹 설문 배포, 이메일 자동 발송 및 기업별 응답 결과 조회·관리
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canSendEmail && activeSurveyId && (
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
          <button
            onClick={handleIssueAllActive}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" /> 미발급 기업 일괄 발급
          </button>
          {me?.role === 'ADMIN' && submittedCount > 0 && (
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

      {/* 상단 현황 요약 바 */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-slate-500">전체 조사 대상 기업</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{invitations.length}개사</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-emerald-200 shadow-sm">
          <div className="text-emerald-700 font-semibold">설문 응답 완료 (조회 가능)</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{submittedCount}개사</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-sm">
          <div className="text-amber-700 font-semibold">응답 대기</div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{invitations.length - submittedCount}개사</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-blue-200 shadow-sm">
          <div className="text-blue-700 font-semibold">공용 설문조사 URL</div>
          <div className="font-mono text-[11px] text-blue-800 mt-1.5 truncate">{openSurveyUrl}</div>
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
            {canSendEmail && (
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
        <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-sm">{notice}</div>
      )}

      {/* 필터 바 */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center gap-2.5 text-xs">
        <div className="flex gap-1.5">
          {[
            { v: '', l: `전체 (${invitations.length})` },
            { v: 'SUBMITTED', l: `응답 완료 (${submittedCount})` },
            { v: 'PENDING', l: `응답 대기 (${invitations.length - submittedCount})` },
          ].map((t) => (
            <button
              key={t.v}
              onClick={() => setStatusFilter(t.v)}
              className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap ${
                statusFilter === t.v ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t.l}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
          <input
            value={searchInv}
            onChange={(e) => setSearchInv(e.target.value)}
            placeholder="기업명 또는 이메일로 검색..."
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

        <select
          value={interestFilter}
          onChange={(e) => setInterestFilter(e.target.value)}
          className="px-3 py-1.5 border rounded-lg bg-white"
        >
          <option value="">Q16 참여의향 전체</option>
          <option value="HIGH">1 적극참여희망 (HIGH)</option>
          <option value="MEDIUM">2 조건부검토 (MEDIUM)</option>
          <option value="LOW">3 참여의향낮음 (LOW)</option>
        </select>
      </div>

      {/* 선택 발송 액션 바 */}
      {canSendEmail && selectedIds.length > 0 && (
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

      {/* 기업별 설문결과 조회 테이블 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-800">
            기업별 설문조사 현황 및 결과 조회 ({filteredInvitations.length}개사)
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
          <table className="w-full min-w-[980px] text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                {canSendEmail && (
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
                <th className="px-4 py-3 whitespace-nowrap">기업명</th>
                <th className="px-3 py-3 whitespace-nowrap">응답 상태</th>
                <th className="px-3 py-3 whitespace-nowrap">메일 발송</th>
                <th className="px-3 py-3 whitespace-nowrap">Q16 참여의향 / 희망지역</th>
                <th className="px-3 py-3 whitespace-nowrap">응답자 / 기업 이메일</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">조회 및 발송</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleInvitations.map((inv) => {
                const a = inv.response?.answers_json || {};
                const displayEmail = inv.company_email || inv.respondent_email || '';
                return (
                  <tr key={inv.id} className="hover:bg-blue-50/30 align-middle">
                    {canSendEmail && (
                      <td className="px-3 py-3 text-center">
                        <input
                          type="checkbox"
                          checked={selectedSet.has(inv.id)}
                          disabled={!inv.has_valid_email}
                          onChange={() => toggleSelectOne(inv.id)}
                          className="rounded border-slate-300 disabled:opacity-30"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 font-bold text-slate-900 whitespace-nowrap">
                      <Link to={`/companies/${inv.company_id}`} className="hover:text-blue-700 hover:underline">
                        {inv.company_name}
                      </Link>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full font-semibold whitespace-nowrap ${
                          inv.status === 'SUBMITTED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {inv.status === 'SUBMITTED' ? '응답 완료' : '응답 대기'}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {!inv.has_valid_email ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500 font-medium">
                          이메일 없음
                        </span>
                      ) : inv.email_status === 'SENT' ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-semibold">
                            발송 완료 ({inv.email_send_count}회)
                          </span>
                          {inv.last_sent_at && (
                            <div className="text-[10px] text-slate-400 font-mono">{fmtShortDate(inv.last_sent_at)}</div>
                          )}
                        </div>
                      ) : inv.email_status === 'FAILED' ? (
                        <span
                          className="inline-flex px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-semibold cursor-help"
                          title={inv.last_email_error || '발송 실패'}
                        >
                          발송 실패
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                          미발송
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-slate-600 max-w-[220px] truncate">
                      {inv.response ? (
                        <>
                          <span className="font-semibold text-blue-700">
                            {a.q16_program_interest || inv.response.program_interest}
                          </span>
                          {' · '}
                          {(a.q14_2_planned_regions || inv.response.target_regions || []).join(', ') || '-'}
                        </>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-slate-600 max-w-[220px] truncate" title={displayEmail}>
                      {inv.response ? (
                        <span>
                          {a.q3_1_name || inv.response.respondent_name} ({a.q3_5_mobile || inv.response.respondent_phone || '-'})
                        </span>
                      ) : (
                        <span className="text-slate-500 font-mono text-[11px]">{displayEmail || '-'}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        {canSendEmail && inv.has_valid_email && (
                          <button
                            onClick={() => openSingleEmailModal(inv)}
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold whitespace-nowrap shrink-0"
                            title={`${inv.company_name}에 설문 메일 발송`}
                          >
                            <Mail className="w-3 h-3 shrink-0" /> {inv.email_status === 'SENT' ? '재발송' : '메일'}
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
                          <FileText className="w-3 h-3 shrink-0" /> 기업정보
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
                          설문열기 <ExternalLink className="w-3 h-3" />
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
              현재 등록된 <strong className="text-rose-700">{submittedCount}개사</strong>의 설문 응답 결과를 모두 삭제하고,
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
                <Link
                  to={`/companies/${previewInv.company_id}/survey`}
                  className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold"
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
