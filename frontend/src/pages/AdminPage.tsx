import { useEffect, useState } from 'react';
import { Globe, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';

export default function AdminPage() {
  const [config, setConfig] = useState<any>(null);
  const [taxonomy, setTaxonomy] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);

  useEffect(() => {
    Promise.all([
      api.get('/api/admin/system-config'),
      api.get('/api/admin/taxonomy'),
      api.get('/api/admin/audit-logs').catch(() => ({ data: [] })),
    ]).then(([cfg, tax, logRes]) => {
      setConfig(cfg.data);
      setTaxonomy(tax.data);
      setLogs(logRes.data);
    });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">기준정보 · 도메인 설정 & 보안 감사 로그</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          도메인/포트 배포 상태, 외부 AI·특허·R&D 연동 상태, 슬립테크 분류체계 및 접근 감사 로그 관리
        </p>
      </div>

      {config && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Globe className="w-5 h-5 text-blue-600" /> 호스트 · 도메인 및 포트 구성
            </div>
            <div className="text-xs space-y-2 text-slate-700">
              <div className="flex justify-between py-1.5 border-b">
                <span className="text-slate-500">호스트 도메인 (A 레코드)</span>
                <span className="font-mono font-bold">{config.host_domain} → {config.host_ip}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b">
                <span className="text-slate-500">공개 접속 URL (포트 제거)</span>
                <span className="font-mono font-bold text-blue-700">{config.public_base_url}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-500">내부 백엔드 바인드 포트 (Nginx 프록시)</span>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                  127.0.0.1:{config.port} → 80/443 표준 포트
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <ShieldCheck className="w-5 h-5 text-emerald-600" /> AI 및 외부 검색 API 연동 상태
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                ['OpenAI LLM', config.integrations.openai_configured, '미설정(로컬폴백)'],
                ['Gemini LLM', config.integrations.gemini_configured, '미설정(로컬폴백)'],
                ['특허청 KIPRIS API', config.integrations.kipris_configured, '미설정'],
                ['국가R&D NTIS API', config.integrations.ntis_configured, '발급 대기 중'],
              ].map(([name, active, inactiveLabel]: any) => (
                <div key={name} className="p-2.5 rounded-lg bg-slate-50 border flex items-center justify-between">
                  <span>{name}</span>
                  <span className={`px-2 py-0.5 rounded font-semibold ${active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                    {active ? '실시간 연동됨' : inactiveLabel}
                  </span>
                </div>
              ))}
            </div>
            <div className="text-[11px] text-slate-500">
              기본 분석 엔진: <strong>{config.integrations.fallback_engine}</strong> (.env에 API 키 입력 시 LLM 정밀 분석으로 자동 전환)
            </div>
          </div>
        </div>
      )}

      {/* 슬립테크 분류체계 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <h2 className="text-sm font-bold text-slate-900 mb-3">슬립테크 산업 세부 분류체계 및 사업화 단계 마스터</h2>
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
        <div className="px-5 py-3.5 border-b font-bold text-sm text-slate-900">
          최근 보안 감사 로그 (로그인 · 데이터 수정 · 엑셀/보고서 다운로드 이력)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-4 py-2.5">일시</th>
                <th className="px-4 py-2.5">사용자</th>
                <th className="px-4 py-2.5">작업</th>
                <th className="px-4 py-2.5">대상</th>
                <th className="px-4 py-2.5">상세 내용</th>
                <th className="px-4 py-2.5">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                    {new Date(l.created_at).toLocaleString('ko-KR')}
                  </td>
                  <td className="px-4 py-2">{l.user_email}</td>
                  <td className="px-4 py-2 font-semibold text-brand-700">{l.action}</td>
                  <td className="px-4 py-2">{l.target_type} {l.target_id && `#${l.target_id}`}</td>
                  <td className="px-4 py-2 text-slate-600">{l.detail}</td>
                  <td className="px-4 py-2 font-mono text-[11px] text-slate-400">{l.ip_address}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
