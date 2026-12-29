import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Globe,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { User } from '../types';

const SECURITY_WARN_ACTIONS = new Set([
  'LOGIN_FAILED',
  'LOGIN_LOCKED',
  'LOGIN_LOCKED_ATTEMPT',
  'LOGIN_BLOCKED_ACCOUNT',
  'ACCESS_DENIED',
  'BOT_BLOCKED_HONEYPOT',
  'BOT_BLOCKED_FAST_SUBMIT',
  'RATE_LIMIT_BLOCKED',
]);

export default function AdminPage() {
  const [me, setMe] = useState<User | null>(null);
  const [config, setConfig] = useState<any>(null);
  const [secStatus, setSecStatus] = useState<any>(null);
  const [taxonomy, setTaxonomy] = useState<any[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [onlySecurityLogs, setOnlySecurityLogs] = useState(false);

  // 내 비밀번호 변경 폼
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  // 신규 계정 발급 (ADMIN)
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserOrg, setNewUserOrg] = useState('창원산업진흥원');
  const [newUserRole, setNewUserRole] = useState<'ADMIN' | 'RESEARCHER' | 'VIEWER'>('RESEARCHER');
  const [newUserPw, setNewUserPw] = useState('');
  const [userMsg, setUserMsg] = useState('');
  const [userErr, setUserErr] = useState('');

  const loadAll = async (secOnly = onlySecurityLogs) => {
    const [meRes, cfg, sec, tax, logRes] = await Promise.all([
      api.get<User>('/api/auth/me'),
      api.get('/api/admin/system-config'),
      api.get('/api/admin/security-status'),
      api.get('/api/admin/taxonomy'),
      api.get(`/api/admin/audit-logs?limit=120&only_security=${secOnly}`).catch(() => ({ data: [] })),
    ]);
    setMe(meRes.data);
    setConfig(cfg.data);
    setSecStatus(sec.data);
    setTaxonomy(tax.data);
    setLogs(logRes.data);
    if (meRes.data.role === 'ADMIN') {
      const uRes = await api.get<User[]>('/api/admin/users').catch(() => ({ data: [] }));
      setUsers(uRes.data);
    }
  };

  useEffect(() => {
    loadAll(onlySecurityLogs);
  }, [onlySecurityLogs]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    if (newPw !== confirmPw) {
      setPwErr('새 비밀번호와 확인 비밀번호가 일치하지 않습니다.');
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.post('/api/auth/change-password', {
        current_password: currentPw,
        new_password: newPw,
      });
      setPwMsg(res.data.message || '비밀번호가 변경되었습니다.');
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      await loadAll();
    } catch (err: any) {
      setPwErr(err.response?.data?.detail || '비밀번호 변경에 실패했습니다.');
    } finally {
      setPwBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserMsg('');
    setUserErr('');
    try {
      await api.post('/api/admin/users', {
        email: newUserEmail,
        name: newUserName,
        organization: newUserOrg,
        role: newUserRole,
        password: newUserPw,
        security_pledged: true,
      });
      setUserMsg(`${newUserEmail} 계정이 발급되었습니다.`);
      setNewUserEmail('');
      setNewUserName('');
      setNewUserPw('');
      await loadAll();
    } catch (err: any) {
      setUserErr(err.response?.data?.detail || '계정 발급에 실패했습니다.');
    }
  };

  const handleToggleUserActive = async (u: User) => {
    setUserErr('');
    setUserMsg('');
    try {
      await api.patch(`/api/admin/users/${u.id}/status`, { is_active: !u.is_active });
      setUserMsg(`${u.email} 계정이 ${!u.is_active ? '활성화' : '차단(비활성)'} 처리되었습니다.`);
      await loadAll();
    } catch (err: any) {
      setUserErr(err.response?.data?.detail || '계정 상태 변경에 실패했습니다.');
    }
  };

  const handleUnlock = async (key: string) => {
    await api.post('/api/admin/security/unlock', { key });
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">기준정보 · 보안 거버넌스 & 감사 관제</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          행복부자시스템 방식 다층 보안(HttpOnly 세션·브루트포스·봇 방어·AES-256-GCM 암호화·텔레그램 경보) 및 계정·감사로그 관리
        </p>
      </div>

      {/* 보안 거버넌스 현황 패널 */}
      {secStatus && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <ShieldAlert className="w-5 h-5 text-blue-600" />
              다층 보안 거버넌스 가동 현황
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold whitespace-nowrap">
              실시간 보안 방어 활성
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-semibold">세션 인증 방식</div>
              <div className="font-bold text-emerald-700">HttpOnly + SameSite=Lax 쿠키</div>
              <div className="text-[11px] text-slate-500">XSS 토큰 탈취 차단 · 비번 변경 시 기존 세션 만료</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-semibold">브루트포스 방어</div>
              <div className="font-bold text-blue-700">
                {secStatus.brute_force.window_seconds / 60}분 내 {secStatus.brute_force.max_failures}회 실패 →{' '}
                {secStatus.brute_force.lockout_seconds / 60}분 잠금
              </div>
              <div className="text-[11px] text-slate-500">
                현재 잠금 중: <strong>{secStatus.brute_force.active_lockouts.length}건</strong>
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-semibold">공개 설문 다층 봇 방어</div>
              <div className="font-bold text-emerald-700">Honeypot + 2.5초 차단 + Rate Limit</div>
              <div className="text-[11px] text-slate-500">IP당 {secStatus.public_survey_bot_guard.rate_limit} 제한</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-slate-500 font-semibold">개인정보 암호화 & 경보</div>
              <div className="font-bold text-slate-900">
                {secStatus.pii_encryption.algorithm}{' '}
                <span className={secStatus.pii_encryption.explicit_kms_key ? 'text-emerald-700' : 'text-amber-700'}>
                  ({secStatus.pii_encryption.explicit_kms_key ? '전용 KMS키' : '파생키 활성'})
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                VIEWER 마스킹 ON · 텔레그램 경보:{' '}
                <strong>{secStatus.telegram_alert.configured ? '연동됨' : '미설정(.env 등록 시 활성)'}</strong>
              </div>
            </div>
          </div>

          {/* 활성 브루트포스 잠금 목록 (관리자 수동 해제) */}
          {me?.role === 'ADMIN' && secStatus.brute_force.active_lockouts.length > 0 && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2 text-xs">
              <div className="font-bold text-rose-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> 현재 브루트포스 잠금 중인 IP / 계정
              </div>
              <div className="space-y-1.5">
                {secStatus.brute_force.active_lockouts.map((lk: any) => (
                  <div key={lk.key} className="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-rose-100">
                    <div>
                      <strong className="text-slate-900">{lk.email}</strong>{' '}
                      <span className="font-mono text-slate-500">({lk.ip})</span> · 잔여 {lk.remaining_seconds}초
                    </div>
                    <button
                      onClick={() => handleUnlock(lk.key)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold whitespace-nowrap"
                    >
                      <Unlock className="w-3 h-3" /> 잠금 해제
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 도메인/연동 + 비밀번호 변경 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {config && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Globe className="w-5 h-5 text-blue-600" /> 호스트 · 도메인 및 외부 API 연동
            </div>
            <div className="text-xs space-y-2 text-slate-700">
              <div className="flex justify-between py-1.5 border-b">
                <span className="text-slate-500">호스트 도메인 (A 레코드)</span>
                <span className="font-mono font-bold">
                  {config.host_domain} → {config.host_ip}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b">
                <span className="text-slate-500">공개 접속 URL (HTTPS)</span>
                <span className="font-mono font-bold text-blue-700">{config.public_base_url}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b">
                <span className="text-slate-500">네트워크 격리 구조</span>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold whitespace-nowrap">
                  127.0.0.1:{config.port} → Nginx 443 단일 진입
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                ['국세청 휴·폐업 API', config.integrations.nts_businessman_configured, '미설정'],
                ['금융감독원 OpenDART API', config.integrations.opendart_configured, '미설정'],
                ['특허청 KIPRIS API', config.integrations.kipris_configured, '미설정'],
                ['국가R&D NTIS API', config.integrations.ntis_configured, '미설정'],
                ['설문 발송 SMTP (@esgmi.com)', config.integrations.smtp_configured, '미설정'],
                ['전용 KMS 암호화키', config.integrations.kms_explicit_configured, '기본 파생키'],
                ['텔레그램 보안경보', config.integrations.telegram_alert_configured, '미설정'],
              ].map(([name, active, inactiveLabel]: any) => (
                <div key={name} className="p-2.5 rounded-lg bg-slate-50 border flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-700">{name}</span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold whitespace-nowrap ${
                      active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {active ? '활성' : inactiveLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 내 비밀번호 변경 카드 */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <KeyRound className="w-5 h-5 text-brand-700" /> 내 계정 비밀번호 변경 (초기 비밀번호 교체 권장)
          </div>
          <p className="text-xs text-slate-500">
            영문자 + 숫자/특수문자 조합 8자 이상으로 설정하세요. 변경 즉시 다른 기기의 기존 세션 쿠키는 모두 자동 만료됩니다.
          </p>
          {pwMsg && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{pwMsg}</div>}
          {pwErr && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{pwErr}</div>}

          <form onSubmit={handleChangePassword} className="space-y-2.5 text-xs">
            <input
              type="password"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              placeholder="현재 비밀번호"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="새 비밀번호 (8자 이상)"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                required
              />
              <input
                type="password"
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                placeholder="새 비밀번호 확인"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                required
              />
            </div>
            <button
              type="submit"
              disabled={pwBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" /> {pwBusy ? '변경 중...' : '비밀번호 변경 및 타 세션 만료'}
            </button>
          </form>
        </div>
      </div>

      {/* 기관·연구진 계정 관리 (폐쇄형 발급 - ADMIN 전용) */}
      {me?.role === 'ADMIN' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Users className="w-5 h-5 text-blue-600" />
              기관·연구진 계정 관리 (폐쇄형 직접 발급 전용)
            </div>
            <span className="text-xs text-slate-500">
              외부 공개 회원가입은 차단되어 있으며, 차단(비활성) 전환 시 기존 쿠키 세션도 즉시 무효화됩니다.
            </span>
          </div>

          {userMsg && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{userMsg}</div>}
          {userErr && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{userErr}</div>}

          <form onSubmit={handleCreateUser} className="grid grid-cols-1 md:grid-cols-6 gap-2 text-xs bg-slate-50 p-3 rounded-xl border">
            <input
              type="email"
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              placeholder="이메일"
              className="px-2.5 py-2 border rounded-lg bg-white"
              required
            />
            <input
              type="text"
              value={newUserName}
              onChange={(e) => setNewUserName(e.target.value)}
              placeholder="성명"
              className="px-2.5 py-2 border rounded-lg bg-white"
              required
            />
            <input
              type="text"
              value={newUserOrg}
              onChange={(e) => setNewUserOrg(e.target.value)}
              placeholder="소속 기관"
              className="px-2.5 py-2 border rounded-lg bg-white"
              required
            />
            <select
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as any)}
              className="px-2.5 py-2 border rounded-lg bg-white"
            >
              <option value="RESEARCHER">RESEARCHER (연구원)</option>
              <option value="VIEWER">VIEWER (기관 열람·마스킹)</option>
              <option value="ADMIN">ADMIN (총괄관리자)</option>
            </select>
            <input
              type="password"
              value={newUserPw}
              onChange={(e) => setNewUserPw(e.target.value)}
              placeholder="초기 비밀번호(8자+)"
              className="px-2.5 py-2 border rounded-lg bg-white"
              minLength={8}
              required
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" /> 계정 발급
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b">
                <tr>
                  <th className="px-3.5 py-2.5 whitespace-nowrap">이메일</th>
                  <th className="px-3.5 py-2.5 whitespace-nowrap">성명 / 소속</th>
                  <th className="px-3.5 py-2.5 whitespace-nowrap">권한</th>
                  <th className="px-3.5 py-2.5 whitespace-nowrap">상태</th>
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap">제어</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-3.5 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{u.email}</td>
                    <td className="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">
                      {u.name} ({u.organization})
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">{u.role}</span>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full font-semibold ${
                          u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {u.is_active ? '활성' : '차단됨'}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                      {u.id !== me.id ? (
                        <button
                          onClick={() => handleToggleUserActive(u)}
                          className={`px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap ${
                            u.is_active
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-700'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {u.is_active ? '계정 차단' : '활성화'}
                        </button>
                      ) : (
                        <span className="text-slate-400">현재 접속</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 슬립테크 분류체계 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900 mb-3">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          슬립테크 산업 세부 분류체계 및 사업화 단계 마스터
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
          {taxonomy.map((t) => (
            <div key={t.id} className="p-2.5 rounded-lg bg-slate-50 border flex justify-between items-center">
              <div>
                <span className="px-1.5 py-0.5 rounded bg-brand-700 text-white text-[10px] mr-2">{t.group_code}</span>
                <strong>{t.label}</strong>
                <span className="text-slate-400 ml-1.5">({t.code})</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 보안 감사 로그 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-sm text-slate-900">
            실시간 보안 감사 로그 (로그인·잠금·권한거부·봇차단·성과물 다운로드)
          </span>
          <div className="flex gap-1.5 text-xs">
            <button
              onClick={() => setOnlySecurityLogs(false)}
              className={`px-3 py-1 rounded-lg font-semibold whitespace-nowrap ${
                !onlySecurityLogs ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              전체 이력
            </button>
            <button
              onClick={() => setOnlySecurityLogs(true)}
              className={`px-3 py-1 rounded-lg font-semibold whitespace-nowrap ${
                onlySecurityLogs ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              보안 경고만 보기
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-4 py-2.5 whitespace-nowrap">일시</th>
                <th className="px-4 py-2.5 whitespace-nowrap">사용자</th>
                <th className="px-4 py-2.5 whitespace-nowrap">작업 / 이벤트</th>
                <th className="px-4 py-2.5 whitespace-nowrap">대상</th>
                <th className="px-4 py-2.5">상세 내용</th>
                <th className="px-4 py-2.5 whitespace-nowrap">실제 IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => {
                const isWarn = SECURITY_WARN_ACTIONS.has(l.action);
                return (
                  <tr key={l.id} className={isWarn ? 'bg-rose-50/40' : ''}>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(l.created_at).toLocaleString('ko-KR')}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">{l.user_email}</td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          isWarn
                            ? 'bg-rose-100 text-rose-800'
                            : l.action.startsWith('EXPORT_')
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-blue-50 text-brand-700'
                        }`}
                      >
                        {l.action}
                      </span>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {l.target_type} {l.target_id && `#${l.target_id}`}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{l.detail}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">{l.ip_address}</td>
                  </tr>
                );
              })}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    표시할 감사 로그가 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
