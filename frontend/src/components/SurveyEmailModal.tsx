import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  History,
  Loader2,
  Mail,
  Plug,
  RefreshCw,
  RotateCcw,
  Send,
  StopCircle,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import {
  SurveyEmailLog,
  SurveyEmailStatus,
  SurveyInvitation,
  User,
} from '../types';

type DispatchMode = 'BATCH_UNSENT' | 'SELECTED' | 'REMIND' | 'RETRY_FAILED';

interface Props {
  open: boolean;
  initialTab?: 'send' | 'logs';
  initialMode?: DispatchMode;
  surveyId: number;
  selectedInvitationIds: number[];
  invitations: SurveyInvitation[];
  emailStatus: SurveyEmailStatus | null;
  me: User | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

const DISPATCH_TYPE_LABEL: Record<string, { label: string; cls: string }> = {
  TEST: { label: '테스트', cls: 'bg-purple-100 text-purple-800' },
  BATCH: { label: '일괄발송', cls: 'bg-blue-100 text-blue-800' },
  SELECTED: { label: '선택발송', cls: 'bg-indigo-100 text-indigo-800' },
  REMIND: { label: '리마인드', cls: 'bg-amber-100 text-amber-800' },
  RETRY: { label: '실패재시도', cls: 'bg-rose-100 text-rose-800' },
};

const LOG_STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  SENT: { label: '발송 성공', cls: 'bg-emerald-100 text-emerald-800' },
  FAILED: { label: '발송 실패', cls: 'bg-rose-100 text-rose-800' },
  SKIPPED: { label: '건너뜀', cls: 'bg-slate-100 text-slate-600' },
};

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function SurveyEmailModal({
  open,
  initialTab = 'send',
  initialMode = 'BATCH_UNSENT',
  surveyId,
  selectedInvitationIds,
  invitations,
  emailStatus,
  me,
  onClose,
  onRefresh,
}: Props) {
  const [tab, setTab] = useState<'send' | 'logs'>(initialTab);
  const [mode, setMode] = useState<DispatchMode>(initialMode);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [skipSubmitted, setSkipSubmitted] = useState(true);
  const [showPreview, setShowPreview] = useState(false);

  // 테스트 발송 & SMTP 점검
  const [testEmail, setTestEmail] = useState('');
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpResult, setSmtpResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testSending, setTestSending] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // 본 발송 상태
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [dispatchMsg, setDispatchMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 발송 이력 탭
  const [logs, setLogs] = useState<SurveyEmailLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logTypeFilter, setLogTypeFilter] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [logQuery, setLogQuery] = useState('');

  const canSend = me?.role === 'ADMIN' || me?.role === 'RESEARCHER';
  const activeJob = emailStatus?.active_job || null;
  const isRunning = activeJob?.status === 'RUNNING';

  useEffect(() => {
    if (!open) return;
    setTab(canSend ? initialTab : 'logs');
    setMode(initialMode);
    setDispatchMsg(null);
    setTestResult(null);
    setSmtpResult(null);
    if (me?.email && !testEmail) {
      setTestEmail(me.email);
    }
    if (emailStatus?.templates) {
      if (initialMode === 'REMIND') {
        setSubject(emailStatus.templates.remind_subject);
        setBody(emailStatus.templates.remind_body);
      } else {
        setSubject(emailStatus.templates.default_subject);
        setBody(emailStatus.templates.default_body);
      }
    }
  }, [open, initialTab, initialMode]);

  const loadLogs = async () => {
    setLogsLoading(true);
    try {
      const params = new URLSearchParams();
      if (logTypeFilter) params.set('dispatch_type', logTypeFilter);
      if (logStatusFilter) params.set('status_filter', logStatusFilter);
      if (logQuery.trim()) params.set('q', logQuery.trim());
      params.set('limit', '300');
      const res = await api.get<SurveyEmailLog[]>(
        `/api/surveys/${surveyId}/emails/logs?${params.toString()}`
      );
      setLogs(res.data);
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    if (open && tab === 'logs') {
      loadLogs();
    }
  }, [open, tab, logTypeFilter, logStatusFilter]);

  // 배치 발송 진행 중일 때 2초 간격 자동 폴링
  useEffect(() => {
    if (!open || !isRunning) return;
    const timer = window.setInterval(() => {
      onRefresh();
      if (tab === 'logs') loadLogs();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [open, isRunning, tab]);

  const selectedEligibleCount = useMemo(() => {
    const idSet = new Set(selectedInvitationIds);
    return invitations.filter((inv) => {
      if (!idSet.has(inv.id)) return false;
      if (!inv.has_valid_email) return false;
      if (skipSubmitted && inv.status === 'SUBMITTED') return false;
      return true;
    }).length;
  }, [selectedInvitationIds, invitations, skipSubmitted]);

  const targetCount = useMemo(() => {
    const s = emailStatus?.summary;
    if (!s) return 0;
    if (mode === 'BATCH_UNSENT') return s.not_sent_eligible;
    if (mode === 'SELECTED') return selectedEligibleCount;
    if (mode === 'REMIND') return s.remind_eligible;
    return s.failed_count;
  }, [mode, emailStatus, selectedEligibleCount]);

  const sampleInv = useMemo(() => {
    if (mode === 'SELECTED' && selectedInvitationIds.length > 0) {
      const found = invitations.find((i) => selectedInvitationIds.includes(i.id));
      if (found) return found;
    }
    return invitations.find((i) => i.has_valid_email) || invitations[0] || null;
  }, [mode, selectedInvitationIds, invitations]);

  const previewRendered = useMemo(() => {
    const cname = sampleInv?.company_name || '세라젬';
    const url = sampleInv?.survey_url || `${emailStatus?.public_base_url || 'http://portal.esgmi.com'}/s/sample-token`;
    const contact = sampleInv?.respondent_name || '담당자';
    const fromEmail = emailStatus?.smtp.from_email || 'admin@esgmi.com';
    const title = emailStatus?.survey_title || '슬립테크 연관 기업 및 산업 현황 설문조사';
    const replaceVars = (tpl: string) =>
      tpl
        .replace(/\{company_name\}/g, cname)
        .replace(/\{survey_url\}/g, url)
        .replace(/\{contact_name\}/g, contact)
        .replace(/\{from_email\}/g, fromEmail)
        .replace(/\{survey_title\}/g, title);
    return {
      subject: replaceVars(subject || emailStatus?.templates.default_subject || ''),
      body: replaceVars(body || emailStatus?.templates.default_body || ''),
      companyName: cname,
      url,
    };
  }, [sampleInv, subject, body, emailStatus]);

  const applyTemplatePreset = (preset: 'default' | 'remind') => {
    if (!emailStatus?.templates) return;
    if (preset === 'remind') {
      setSubject(emailStatus.templates.remind_subject);
      setBody(emailStatus.templates.remind_body);
    } else {
      setSubject(emailStatus.templates.default_subject);
      setBody(emailStatus.templates.default_body);
    }
  };

  const handleModeChange = (nextMode: DispatchMode) => {
    setMode(nextMode);
    if (nextMode === 'REMIND' && emailStatus?.templates) {
      if (subject === emailStatus.templates.default_subject || !subject.trim()) {
        setSubject(emailStatus.templates.remind_subject);
        setBody(emailStatus.templates.remind_body);
      }
    } else if (nextMode !== 'REMIND' && emailStatus?.templates) {
      if (subject === emailStatus.templates.remind_subject) {
        setSubject(emailStatus.templates.default_subject);
        setBody(emailStatus.templates.default_body);
      }
    }
  };

  const handleVerifySmtp = async () => {
    setSmtpTesting(true);
    setSmtpResult(null);
    try {
      const res = await api.post(`/api/surveys/${surveyId}/emails/verify-smtp`);
      setSmtpResult({ ok: true, text: res.data.message || 'SMTP 연결에 성공했습니다.' });
    } catch (err: any) {
      setSmtpResult({
        ok: false,
        text: err.response?.data?.detail || 'SMTP 연결 확인에 실패했습니다.',
      });
    } finally {
      setSmtpTesting(false);
    }
  };

  const handleSendTest = async () => {
    if (!testEmail.trim()) {
      setTestResult({ ok: false, text: '테스트 수신 이메일 주소를 입력해 주세요.' });
      return;
    }
    setTestSending(true);
    setTestResult(null);
    try {
      const res = await api.post(`/api/surveys/${surveyId}/emails/test`, {
        to_email: testEmail.trim(),
        subject,
        body,
        company_id: sampleInv?.company_id || null,
      });
      setTestResult({
        ok: true,
        text: `${res.data.message} (샘플 기업: ${res.data.sample_company})`,
      });
      await onRefresh();
    } catch (err: any) {
      setTestResult({
        ok: false,
        text: err.response?.data?.detail || '테스트 메일 발송에 실패했습니다.',
      });
    } finally {
      setTestSending(false);
    }
  };

  const handleDispatch = async () => {
    if (targetCount <= 0) {
      setDispatchMsg({ ok: false, text: '선택한 조건에 해당하는 발송 대상 기업이 없습니다.' });
      return;
    }
    const modeNames: Record<DispatchMode, string> = {
      BATCH_UNSENT: '미발송 기업 일괄 발송',
      SELECTED: '선택 기업 발송',
      REMIND: '미응답 기업 리마인드 발송',
      RETRY_FAILED: '발송 실패 기업 재시도',
    };
    const confirmed = window.confirm(
      `[${modeNames[mode]}]\n\n총 ${targetCount}개사에 설문조사 메일을 발송하시겠습니까?\n` +
        `발신 계정: ${emailStatus?.smtp.from_email || '@esgmi.com'}\n` +
        `※ 각 기업별 고유 설문 링크가 자동 삽입되어 순차 발송됩니다.`
    );
    if (!confirmed) return;

    setDispatchBusy(true);
    setDispatchMsg(null);
    try {
      const res = await api.post(`/api/surveys/${surveyId}/emails/send`, {
        mode,
        invitation_ids: mode === 'SELECTED' ? selectedInvitationIds : [],
        subject,
        body,
        skip_submitted: skipSubmitted,
        run_async: true,
      });
      setDispatchMsg({
        ok: true,
        text: res.data.message || `총 ${targetCount}개사 발송을 시작했습니다.`,
      });
      await onRefresh();
    } catch (err: any) {
      setDispatchMsg({
        ok: false,
        text: err.response?.data?.detail || '메일 발송 요청에 실패했습니다.',
      });
    } finally {
      setDispatchBusy(false);
    }
  };

  const handleCancelBatch = async () => {
    if (!window.confirm('진행 중인 일괄 발송을 중단하시겠습니까? 이미 발송된 기업은 이력에 유지됩니다.')) return;
    try {
      await api.post(`/api/surveys/${surveyId}/emails/cancel`);
      await onRefresh();
    } catch (err: any) {
      setDispatchMsg({
        ok: false,
        text: err.response?.data?.detail || '발송 중단 요청에 실패했습니다.',
      });
    }
  };

  if (!open) return null;

  const progressPct =
    activeJob && activeJob.total > 0
      ? Math.min(100, Math.round((activeJob.processed / activeJob.total) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* 헤더 */}
        <div className="bg-brand-800 text-white px-6 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-blue-200" />
            <div>
              <h2 className="text-base font-bold">설문조사 이메일 자동 발송 · 이력 관리</h2>
              <p className="text-xs text-blue-200">
                @esgmi.com 회사 메일 SMTP 연동 · 기업별 고유 링크 자동 삽입 · 테스트/일괄/선택/리마인드 발송
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 탭 바 */}
        <div className="px-6 pt-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          <div className="flex gap-2 text-xs font-bold">
            {canSend && (
              <button
                onClick={() => setTab('send')}
                className={`px-4 py-2.5 rounded-t-lg border-b-2 transition-colors flex items-center gap-1.5 ${
                  tab === 'send'
                    ? 'border-brand-700 text-brand-800 bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Send className="w-3.5 h-3.5" /> 메일 발송 설정 · 실행
              </button>
            )}
            <button
              onClick={() => setTab('logs')}
              className={`px-4 py-2.5 rounded-t-lg border-b-2 transition-colors flex items-center gap-1.5 ${
                tab === 'logs'
                  ? 'border-brand-700 text-brand-800 bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" /> 발송 이력 조회
            </button>
          </div>
          {emailStatus && (
            <div className="pb-2 flex items-center gap-2 text-[11px]">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold ${
                  emailStatus.smtp.configured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {emailStatus.smtp.configured ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
                {emailStatus.smtp.configured
                  ? `SMTP 활성 (${emailStatus.smtp.from_email})`
                  : 'SMTP 계정 미설정 (.env 필요)'}
              </span>
            </div>
          )}
        </div>

        {/* 본문 */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {tab === 'send' && canSend ? (
            <>
              {/* 1. SMTP 연결 상태 카드 */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 flex items-center gap-1.5">
                      <Plug className="w-4 h-4 text-blue-600" />
                      발신 메일 서버 (@esgmi.com SMTP)
                    </div>
                    <div className="text-slate-600 mt-0.5 font-mono text-[11px]">
                      {emailStatus?.smtp.host || 'smtp.daum.net'}:{emailStatus?.smtp.port || 465} (
                      {emailStatus?.smtp.use_ssl ? 'SSL' : emailStatus?.smtp.use_tls ? 'STARTTLS' : 'PLAIN'}) · 발신:{' '}
                      <strong>
                        {emailStatus?.smtp.from_name || 'ESG경영연구원 슬립테크 조사팀'} &lt;
                        {emailStatus?.smtp.from_email || '미설정'}&gt;
                      </strong>{' '}
                      · 발송간격 {emailStatus?.smtp.send_delay_seconds ?? 1.2}초
                    </div>
                  </div>
                  <button
                    onClick={handleVerifySmtp}
                    disabled={smtpTesting}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-semibold text-slate-700 disabled:opacity-50"
                  >
                    {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
                    SMTP 연결 확인
                  </button>
                </div>

                {smtpResult && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs ${
                      smtpResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {smtpResult.text}
                  </div>
                )}

                {emailStatus && !emailStatus.smtp.configured && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-1.5">
                    <div className="font-bold">
                      ※ 실제 메일 발송을 위해 서버 <code className="px-1 bg-amber-100 rounded">.env</code> 파일에 @esgmi.com SMTP 계정을 입력 후 백엔드를 재시작해 주세요.
                    </div>
                    <pre className="text-[11px] bg-white/80 p-2 rounded border border-amber-200 font-mono overflow-x-auto text-slate-800">
{`SMTP_HOST=smtp.daum.net
SMTP_PORT=465
SMTP_USER=본인계정@esgmi.com
SMTP_PASSWORD=메일비밀번호_또는_앱비밀번호
SMTP_USE_SSL=true
SMTP_FROM_EMAIL=본인계정@esgmi.com`}
                    </pre>
                    <div className="text-[11px] text-amber-800">
                      (esgmi.com 메일은 다음 스마트워크 MX 기반입니다. 메일 환경설정 → IMAP/SMTP 사용을 '사용함'으로 설정해 주세요.)
                    </div>
                  </div>
                )}
              </div>

              {/* 2. 진행 중/최근 배치 상태 배너 */}
              {activeJob && (
                <div
                  className={`p-4 rounded-xl border space-y-2 ${
                    isRunning
                      ? 'bg-blue-50 border-blue-200'
                      : activeJob.status === 'COMPLETED'
                      ? 'bg-emerald-50 border-emerald-200'
                      : 'bg-amber-50 border-amber-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-slate-900 flex items-center gap-2">
                      {isRunning ? (
                        <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      )}
                      <span>
                        최근 발송 작업 ({activeJob.batch_id}) —{' '}
                        {isRunning
                          ? `발송 중 (${activeJob.processed}/${activeJob.total} · ${progressPct}%)`
                          : activeJob.status === 'CANCELLED'
                          ? `중단됨 (${activeJob.processed}/${activeJob.total})`
                          : `완료 (${activeJob.processed}/${activeJob.total})`}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px]">
                      <span className="text-emerald-700 font-bold">성공 {activeJob.sent}</span>
                      <span className="text-rose-700 font-bold">실패 {activeJob.failed}</span>
                      <span className="text-slate-600">건너뜀 {activeJob.skipped}</span>
                      {isRunning && (
                        <button
                          onClick={handleCancelBatch}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                        >
                          <StopCircle className="w-3.5 h-3.5" /> 발송 중단
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="w-full bg-white/80 h-2.5 rounded-full overflow-hidden border border-slate-200">
                    <div
                      className={`h-full transition-all duration-300 ${
                        isRunning ? 'bg-blue-600' : 'bg-emerald-600'
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  {isRunning && activeJob.current_company && (
                    <div className="text-[11px] text-blue-800">
                      현재 발송 중: <strong>{activeJob.current_company}</strong>
                    </div>
                  )}
                </div>
              )}

              {/* 3. 발송 모드 4종 선택 */}
              <div className="space-y-2">
                <div className="font-bold text-slate-800">1) 발송 대상 선택</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {[
                    {
                      id: 'BATCH_UNSENT' as DispatchMode,
                      title: '미발송 전체 일괄',
                      desc: '이메일 보유 · 미발송 · 미응답',
                      count: emailStatus?.summary.not_sent_eligible ?? 0,
                      accent: 'border-blue-500 bg-blue-50/70',
                    },
                    {
                      id: 'SELECTED' as DispatchMode,
                      title: '선택 기업 발송',
                      desc: '테이블 체크박스 선택 기업',
                      count: selectedEligibleCount,
                      accent: 'border-indigo-500 bg-indigo-50/70',
                    },
                    {
                      id: 'REMIND' as DispatchMode,
                      title: '미응답 리마인드',
                      desc: '발송 완료 후 아직 미응답',
                      count: emailStatus?.summary.remind_eligible ?? 0,
                      accent: 'border-amber-500 bg-amber-50/70',
                    },
                    {
                      id: 'RETRY_FAILED' as DispatchMode,
                      title: '발송 실패 재시도',
                      desc: '이전 발송 실패 기업만 재발송',
                      count: emailStatus?.summary.failed_count ?? 0,
                      accent: 'border-rose-500 bg-rose-50/70',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleModeChange(opt.id)}
                      className={`text-left p-3.5 rounded-xl border-2 transition-all ${
                        mode === opt.id
                          ? opt.accent
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-900">{opt.title}</span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 font-extrabold text-slate-800">
                          {opt.count}개사
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1">{opt.desc}</div>
                    </button>
                  ))}
                </div>
                <label className="inline-flex items-center gap-2 text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={skipSubmitted}
                    onChange={(e) => setSkipSubmitted(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  이미 설문 응답을 완료(SUBMITTED)한 기업은 자동으로 발송 제외
                </label>
              </div>

              {/* 4. 제목 및 본문 편집 + 미리보기 */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-800">2) 메일 제목 및 본문 작성</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyTemplatePreset('default')}
                      className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                    >
                      기본 안내 문구
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTemplatePreset('remind')}
                      className="px-2.5 py-1 rounded bg-amber-100 hover:bg-amber-200 text-amber-800 font-semibold"
                    >
                      리마인드 문구
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPreview((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold ${
                        showPreview
                          ? 'bg-brand-700 text-white'
                          : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" /> {showPreview ? '편집으로 돌아가기' : '미리보기'}
                    </button>
                  </div>
                </div>

                <div className="text-[11px] text-slate-500">
                  자동 치환 변수:{' '}
                  <code className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-700">{'{company_name}'}</code>{' '}
                  <code className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-700">{'{survey_url}'}</code>{' '}
                  <code className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-700">{'{contact_name}'}</code>{' '}
                  <code className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-700">{'{from_email}'}</code>
                </div>

                {!showPreview ? (
                  <div className="space-y-2.5">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">메일 제목</label>
                      <input
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">메일 본문 (HTML 버튼은 하단에 자동 추가)</label>
                      <textarea
                        rows={10}
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-sans leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-100 p-4">
                    <div className="max-w-xl mx-auto bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                      <div className="bg-gradient-to-r from-brand-800 to-blue-700 text-white p-5">
                        <div className="text-[11px] text-blue-200 font-semibold">창원산업진흥원 · ESG경영연구원</div>
                        <div className="text-base font-bold mt-1">{emailStatus?.survey_title}</div>
                        <div className="text-xs text-blue-100 mt-1">
                          수신 기업(샘플): <strong>{previewRendered.companyName}</strong>
                        </div>
                      </div>
                      <div className="p-5 space-y-3">
                        <div className="text-xs text-slate-500 pb-2 border-b">
                          <strong>제목:</strong> {previewRendered.subject}
                        </div>
                        <div className="whitespace-pre-wrap leading-relaxed text-slate-700 text-xs">
                          {previewRendered.body}
                        </div>
                        <div className="pt-3 text-center">
                          <span className="inline-block px-6 py-2.5 rounded-lg bg-blue-700 text-white font-bold">
                            온라인 설문조사 참여하기 →
                          </span>
                        </div>
                        <div className="p-2.5 bg-slate-50 border rounded text-[11px] text-blue-700 break-all">
                          {previewRendered.url}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 5. 테스트 1건 발송 */}
              <div className="p-4 rounded-xl border border-purple-200 bg-purple-50/50 space-y-2.5">
                <div className="font-bold text-purple-900">
                  3) 본 발송 전 테스트 메일 1건 확인 (권장)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="email"
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="테스트 수신 이메일 (예: admin@esgmi.com)"
                    className="flex-1 min-w-[240px] px-3 py-2 border border-purple-200 rounded-lg bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleSendTest}
                    disabled={testSending || !emailStatus?.smtp.configured}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-purple-700 hover:bg-purple-800 text-white font-bold disabled:opacity-40"
                  >
                    {testSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                    테스트 1건 발송
                  </button>
                </div>
                {testResult && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs ${
                      testResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {testResult.text}
                  </div>
                )}
              </div>

              {dispatchMsg && (
                <div
                  className={`p-3 rounded-lg border text-xs font-medium ${
                    dispatchMsg.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {dispatchMsg.text}
                </div>
              )}
            </>
          ) : (
            /* 발송 이력 탭 */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={logTypeFilter}
                  onChange={(e) => setLogTypeFilter(e.target.value)}
                  className="px-3 py-1.5 border rounded-lg bg-white"
                >
                  <option value="">발송 유형 전체</option>
                  <option value="BATCH">일괄발송</option>
                  <option value="SELECTED">선택발송</option>
                  <option value="REMIND">리마인드</option>
                  <option value="RETRY">실패재시도</option>
                  <option value="TEST">테스트</option>
                </select>
                <select
                  value={logStatusFilter}
                  onChange={(e) => setLogStatusFilter(e.target.value)}
                  className="px-3 py-1.5 border rounded-lg bg-white"
                >
                  <option value="">결과 전체</option>
                  <option value="SENT">발송 성공</option>
                  <option value="FAILED">발송 실패</option>
                  <option value="SKIPPED">건너뜀</option>
                </select>
                <input
                  value={logQuery}
                  onChange={(e) => setLogQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadLogs()}
                  placeholder="기업명 또는 이메일 검색..."
                  className="flex-1 min-w-[200px] px-3 py-1.5 border rounded-lg"
                />
                <button
                  onClick={loadLogs}
                  disabled={logsLoading}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} /> 새로고침
                </button>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                  <table className="w-full min-w-[760px] text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5 whitespace-nowrap">발송일시</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">유형</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">기업명</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">수신 이메일</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">상태</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">발송자 / 비고</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {logs.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                            {logsLoading ? '이력을 불러오는 중...' : '아직 기록된 이메일 발송 이력이 없습니다.'}
                          </td>
                        </tr>
                      ) : (
                        logs.map((log) => {
                          const tmeta = DISPATCH_TYPE_LABEL[log.dispatch_type] || {
                            label: log.dispatch_type,
                            cls: 'bg-slate-100 text-slate-700',
                          };
                          const smeta = LOG_STATUS_LABEL[log.status] || {
                            label: log.status,
                            cls: 'bg-slate-100 text-slate-700',
                          };
                          return (
                            <tr key={log.id} className="hover:bg-slate-50">
                              <td className="px-3 py-2 whitespace-nowrap text-slate-500 font-mono text-[11px]">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3" /> {fmtDateTime(log.created_at)}
                                </span>
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded-full font-semibold ${tmeta.cls}`}>
                                  {tmeta.label}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-bold text-slate-800 whitespace-nowrap">
                                {log.company_name || '-'}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-600 max-w-[220px] truncate">
                                {log.recipient_email || '-'}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded-full font-semibold ${smeta.cls}`}>
                                  {smeta.label}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-slate-500 max-w-[240px] truncate" title={log.error_message || log.sent_by}>
                                {log.error_message ? (
                                  <span className="text-rose-600">{log.error_message}</span>
                                ) : (
                                  <span>{log.sent_by}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 푸터 */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="text-slate-500">
            {tab === 'send' && canSend
              ? `현재 선택 조건 발송 대상: 총 ${targetCount}개사 (이메일 미등록 ${emailStatus?.summary.without_email ?? 0}개사 자동 제외)`
              : `총 ${logs.length}건의 발송 이력 표시 중`}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold"
            >
              닫기
            </button>
            {tab === 'send' && canSend && (
              <button
                onClick={handleDispatch}
                disabled={dispatchBusy || isRunning || !emailStatus?.smtp.configured || targetCount <= 0}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-bold disabled:opacity-40"
              >
                {dispatchBusy || isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : mode === 'RETRY_FAILED' ? (
                  <RotateCcw className="w-4 h-4" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                {isRunning ? '발송 진행 중...' : `설문 메일 발송 시작 (${targetCount}개사)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
