import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  Globe,
  Loader2,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import {
  ACTIVITY_META,
  CATEGORY_LABELS,
  DiscoveryCandidate,
  DiscoveryJob,
  SOURCE_LABELS,
  STAGE_LABELS,
} from '../types';

const SOURCE_OPTIONS = [
  { value: 'MULTI', label: '전체 5대 소스 통합 탐색' },
  { value: 'HOMEPAGE', label: '기업 홈페이지 검색' },
  { value: 'PATENT', label: '특허 검색 (KIPRIS)' },
  { value: 'RND', label: '연구개발과제 실적 (NTIS)' },
  { value: 'ASSOCIATION', label: '협회 회원사 검색' },
  { value: 'EXHIBITION', label: '전시박람회 참가기업' },
];

function cleanDisplayText(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/\(\s*주\s*\)|㈜|주식회사/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export default function DiscoveryPage() {
  const [sourceType, setSourceType] = useState('PATENT');
  const [keyword, setKeyword] = useState('수면');
  const [urlsText, setUrlsText] = useState('');
  const [rawEntries, setRawEntries] = useState('');
  const [running, setRunning] = useState(false);

  const [candidates, setCandidates] = useState<DiscoveryCandidate[]>([]);
  const [jobs, setJobs] = useState<DiscoveryJob[]>([]);
  const [filterReview, setFilterReview] = useState('PENDING');
  const [filterActivity, setFilterActivity] = useState('');
  const [message, setMessage] = useState('');
  const [integrations, setIntegrations] = useState<any>(null);

  const fetchAll = async () => {
    const [candRes, jobRes, cfgRes] = await Promise.all([
      api.get('/api/discovery/candidates', {
        params: { review_status: filterReview, predicted_activity: filterActivity },
      }),
      api.get('/api/discovery/jobs'),
      api.get('/api/admin/system-config').catch(() => ({ data: null })),
    ]);
    setCandidates(candRes.data);
    setJobs(jobRes.data);
    if (cfgRes.data) setIntegrations(cfgRes.data.integrations);
  };

  useEffect(() => {
    fetchAll();
  }, [filterReview, filterActivity]);

  const handleRunDiscovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setMessage('');
    try {
      const urls = urlsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.post('/api/discovery/run', {
        source_type: sourceType,
        query_keyword: keyword,
        urls,
        raw_entries: rawEntries,
        use_live_fetch: true,
      });
      setMessage(
        `AI 발굴 완료: 총 ${res.data.found_count}개 기업 수집 · 슬립테크 활동 추정 ${res.data.active_count}개사 (엔진: ${res.data.engine_used})`
      );
      setUrlsText('');
      setRawEntries('');
      setFilterReview('PENDING');
      await fetchAll();
    } catch (err: any) {
      setMessage(err.response?.data?.detail || '발굴 실행 중 오류가 발생했습니다.');
    } finally {
      setRunning(false);
    }
  };

  const handleReview = async (cand: DiscoveryCandidate, action: 'APPROVE' | 'REJECT') => {
    await api.post(`/api/discovery/candidates/${cand.id}/review`, {
      action,
      rejection_reason: action === 'REJECT' ? cand.activity_rationale : '',
    });
    await fetchAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">AI 기반 기업 DB 확보 · 자동 요약·분류 & 활동 여부 검증</h1>
          <p className="text-sm text-slate-500 mt-1">
            기업 홈페이지 · 특허(KIPRIS) · 국가R&D(NTIS) · 협회 회원사 · 전시박람회 소스를 통합 수집하고,
            AI가 슬립테크 연관성 및 실제 기업활동 여부를 사전 판정합니다.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className={`px-2.5 py-1 rounded-full border font-semibold ${integrations?.kipris_configured !== false ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-amber-100 text-amber-800 border-amber-200'}`}>
            KIPRIS 특허 API: {integrations?.kipris_configured !== false ? '실시간 연동됨' : '미설정'}
          </span>
          <span className={`px-2.5 py-1 rounded-full border font-semibold ${integrations?.ntis_configured ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-amber-100 text-amber-800 border-amber-200'}`}>
            NTIS R&D API: {integrations?.ntis_configured ? '키 승인·연동됨 (허용IP 적용)' : '키 발급 대기 중'}
          </span>
        </div>
      </div>

      {/* 멀티소스 발굴 실행 패널 */}
      <form
        onSubmit={handleRunDiscovery}
        className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4"
      >
        <div className="flex items-center gap-2 text-brand-800 font-bold">
          <Sparkles className="w-5 h-5 text-blue-600" />
          멀티소스 AI 기업 탐색 실행
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">확보 소스 선택</label>
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            >
              {SOURCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              탐색 키워드 (특허·R&D·협회·전시회 통합 검색)
            </label>
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="예: 슬립테크, 수면무호흡, 양압기, 스마트 매트리스, 불면증 DTx"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              기업 홈페이지 URL 직접 분석 (선택, 줄바꿈 구분)
            </label>
            <textarea
              rows={3}
              value={urlsText}
              onChange={(e) => setUrlsText(e.target.value)}
              placeholder="https://example-sleeptech.co.kr&#10;https://sleep-sensor.kr"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              협회 회원사 · 전시박람회 참가기업 목록 붙여넣기 (선택, 기업명 | URL | 설명)
            </label>
            <textarea
              rows={3}
              value={rawEntries}
              onChange={(e) => setRawEntries(e.target.value)}
              placeholder="(주)슬립AI | https://sleepai.kr | AI 호흡음 수면무호흡 분석 및 식약처 인허가 추진&#10;(주)일반가구상사 | | 일반 사무용 책상·의자 단순 유통"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-xs text-slate-500">
            ※ URL·목록을 비워두고 실행하면 선택한 5대 소스(홈페이지·특허·R&D·협회·전시박람회)에서 키워드 기반 일괄 탐색을 수행합니다.
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSearch className="w-4 h-4" />}
            {running ? 'AI 수집·요약·활동 판정 중...' : 'AI 발굴 및 활동 여부 판정 실행'}
          </button>
        </div>

        {message && (
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-sm font-medium">
            {message}
          </div>
        )}
      </form>

      {/* 후보 검토 큐 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="font-bold text-slate-900">
            발굴 후보 검증 큐 ({candidates.length}건)
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { v: 'PENDING', l: '검토 대기' },
              { v: 'APPROVED', l: 'DB 편입 완료' },
              { v: 'REJECTED', l: '제외됨' },
              { v: '', l: '전체' },
            ].map((tab) => (
              <button
                key={tab.v}
                onClick={() => setFilterReview(tab.v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  filterReview === tab.v
                    ? 'bg-brand-700 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.l}
              </button>
            ))}

            <select
              value={filterActivity}
              onChange={(e) => setFilterActivity(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
            >
              <option value="">AI 활동판정 전체</option>
              <option value="ACTIVE_SLEEPTECH">슬립테크 활동 확인</option>
              <option value="NEEDS_REVIEW">추가 확인 필요</option>
              <option value="NON_SLEEPTECH">비슬립테크(제외권고)</option>
              <option value="INACTIVE">활동 중단·휴폐업</option>
            </select>
          </div>
        </div>

        {candidates.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-sm">
            표시할 발굴 후보가 없습니다. 상단에서 <strong>AI 발굴 및 활동 여부 판정 실행</strong> 버튼을 눌러 기업을 탐색해 보세요.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {candidates.map((c) => {
              const actMeta = ACTIVITY_META[c.predicted_activity] || ACTIVITY_META.NEEDS_REVIEW;
              const chk = c.evidence_checklist || {};
              return (
                <div key={c.id} className="p-5 hover:bg-slate-50/70 transition-colors">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-2 flex-1 min-w-[280px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-slate-800 text-white whitespace-nowrap">
                          후보 기업
                        </span>
                        <span className="text-base font-extrabold text-slate-900">
                          {cleanDisplayText(c.company_name) || '(기업명 미확인)'}
                        </span>
                        <span className={`px-2 py-0.5 text-xs font-semibold rounded-full border ${actMeta.badge}`}>
                          AI 판정: {actMeta.label}
                        </span>
                        <span className="px-2 py-0.5 text-xs rounded-md bg-blue-50 text-blue-700 font-medium">
                          {SOURCE_LABELS[c.source_type] || c.source_type}
                        </span>
                        <span className="px-2 py-0.5 text-xs rounded-md bg-slate-100 text-slate-700">
                          {CATEGORY_LABELS[c.predicted_category] || c.predicted_category} · {STAGE_LABELS[c.predicted_stage] || c.predicted_stage}
                        </span>
                        {c.is_duplicate && (
                          <span className="px-2 py-0.5 text-xs rounded-md bg-amber-100 text-amber-800 font-semibold">
                            기존 DB 중복 (승인 시 보강병합)
                          </span>
                        )}
                      </div>

                      <p className="text-sm text-slate-700 leading-relaxed">{(c.ai_summary || '').replace(/<[^>]+>/g, '')}</p>

                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5">
                        <div>
                          <span className="font-semibold text-slate-900">활동 여부 판단 근거:</span> {c.activity_rationale}
                        </div>
                        <div className="flex flex-wrap gap-3 pt-1">
                          {[
                            ['homepage_product', '홈페이지/제품'],
                            ['patent_recent_3y', `특허(${c.patent_count_found}건)`],
                            ['rnd_recent_3y', 'R&D 실적'],
                            ['association_or_exhibition', '협회/전시회'],
                            ['active_business_status', '정상영업'],
                          ].map(([key, label]) => (
                            <span
                              key={key}
                              className={`inline-flex items-center gap-1 font-medium ${
                                chk[key] ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {chk[key] ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                              {label}
                            </span>
                          ))}
                        </div>
                        {c.rnd_projects_found && (
                          <div className="text-slate-600">
                            <span className="font-semibold">R&D:</span> {(c.rnd_projects_found || '').replace(/<[^>]+>/g, '')}
                          </div>
                        )}
                        {c.website && (
                          <div className="flex items-center gap-1 text-blue-600">
                            <Globe className="w-3.5 h-3.5" />
                            <a href={c.website} target="_blank" rel="noreferrer" className="hover:underline inline-flex items-center gap-0.5">
                              {c.website} <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="w-48 shrink-0 flex flex-col items-end justify-between gap-3">
                      <div className="w-full">
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-500 font-medium">슬립테크 적합도</span>
                          <span className="font-bold text-brand-800">{c.relevance_score}점</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              c.relevance_score >= 60
                                ? 'bg-emerald-500'
                                : c.relevance_score >= 30
                                ? 'bg-amber-500'
                                : 'bg-rose-500'
                            }`}
                            style={{ width: `${c.relevance_score}%` }}
                          />
                        </div>
                      </div>

                      {c.review_status === 'PENDING' ? (
                        <div className="flex gap-2 w-full">
                          <button
                            onClick={() => handleReview(c, 'APPROVE')}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                          >
                            <Check className="w-3.5 h-3.5" /> DB 편입
                          </button>
                          <button
                            onClick={() => handleReview(c, 'REJECT')}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold"
                          >
                            <X className="w-3.5 h-3.5" /> 제외
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`px-3 py-1 rounded-full text-xs font-semibold ${
                            c.review_status === 'APPROVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {c.review_status === 'APPROVED' ? '기업 DB 편입 완료' : '제외 처리됨'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 최근 발굴 실행 이력 */}
      {jobs.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-3">최근 AI 발굴 작업 이력</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2">ID</th>
                  <th className="px-3 py-2">소스</th>
                  <th className="px-3 py-2">키워드</th>
                  <th className="px-3 py-2">수집/활동추정</th>
                  <th className="px-3 py-2">분석엔진</th>
                  <th className="px-3 py-2">실행자</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.slice(0, 6).map((j) => (
                  <tr key={j.id}>
                    <td className="px-3 py-2 font-mono">#{j.id}</td>
                    <td className="px-3 py-2">{SOURCE_LABELS[j.source_type] || j.source_type}</td>
                    <td className="px-3 py-2 font-medium">{j.query_keyword || '-'}</td>
                    <td className="px-3 py-2">
                      총 {j.found_count}건 / <span className="text-emerald-700 font-semibold">활동 {j.active_count}건</span>
                    </td>
                    <td className="px-3 py-2 text-slate-500">{j.engine_used}</td>
                    <td className="px-3 py-2">{j.created_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
