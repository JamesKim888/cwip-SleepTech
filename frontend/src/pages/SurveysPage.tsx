import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Eye,
  FileBarChart2,
  FileText,
  Search,
  Send,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import SurveyResultView from '../components/SurveyResultView';
import { Company, Survey, SurveyInvitation } from '../types';

export default function SurveysPage() {
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [activeSurveyId, setActiveSurveyId] = useState<number | null>(null);
  const [invitations, setInvitations] = useState<SurveyInvitation[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  // 기업별 설문결과 조회 필터
  const [searchInv, setSearchInv] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [interestFilter, setInterestFilter] = useState('');
  const [previewInv, setPreviewInv] = useState<SurveyInvitation | null>(null);

  const openSurveyUrl = `${window.location.origin}/survey`;

  const loadSurveys = async () => {
    const [sRes, cRes] = await Promise.all([api.get('/api/surveys'), api.get('/api/companies')]);
    setSurveys(sRes.data);
    setCompanies(cRes.data);
    if (!activeSurveyId && sRes.data.length > 0) {
      setActiveSurveyId(sRes.data[0].id);
    }
  };

  const loadInvitations = async (sid: number) => {
    const res = await api.get(`/api/surveys/${sid}/invitations`);
    setInvitations(res.data);
  };

  useEffect(() => {
    loadSurveys();
  }, []);

  useEffect(() => {
    if (activeSurveyId) loadInvitations(activeSurveyId);
  }, [activeSurveyId]);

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
      if (searchInv.trim() && !inv.company_name.toLowerCase().includes(searchInv.trim().toLowerCase())) return false;
      return true;
    });
  }, [invitations, statusFilter, interestFilter, searchInv]);

  const submittedCount = invitations.filter((i) => i.status === 'SUBMITTED').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">설문조사 화면 및 기업별 설문결과 조회</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            구글 설문지 전 문항(Q1~Q19 + 개인정보 동의) 웹 설문 배포 및 기업별 응답 결과 조회·관리
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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
            placeholder="기업명으로 설문결과 검색..."
            className="w-full pl-9 pr-3 py-1.5 border rounded-lg"
          />
        </div>

        <select
          value={interestFilter}
          onChange={(e) => setInterestFilter(e.target.value)}
          className="px-3 py-1.5 border rounded-lg bg-white"
        >
          <option value="">Q16 참여의향 전체</option>
          <option value="HIGH">1_적극참여희망 (HIGH)</option>
          <option value="MEDIUM">2_조건부검토 (MEDIUM)</option>
          <option value="LOW">3_참여의향낮음 (LOW)</option>
        </select>
      </div>

      {/* 기업별 설문결과 조회 테이블 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs">
          <span className="font-bold text-slate-800">
            기업별 설문조사 현황 및 결과 조회 ({filteredInvitations.length}개사)
          </span>
          <span className="text-slate-400">응답 완료 기업의 '결과 미리보기' 또는 '설문결과'를 클릭하면 Q1~Q19 전체 답변을 조회합니다.</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">기업명</th>
                <th className="px-3 py-3 whitespace-nowrap">응답 상태</th>
                <th className="px-3 py-3 whitespace-nowrap">Q16 참여의향 / 희망지역</th>
                <th className="px-3 py-3 whitespace-nowrap">응답자 / 연락처</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">조회 및 이동</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInvitations.slice(0, 100).map((inv) => {
                const a = inv.response?.answers_json || {};
                return (
                  <tr key={inv.id} className="hover:bg-blue-50/30 align-middle">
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
                    <td className="px-3 py-3 text-slate-600 max-w-[260px] truncate">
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
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                      {inv.response ? (
                        <span>
                          {a.q3_1_name || inv.response.respondent_name} ({a.q3_5_mobile || inv.response.respondent_phone || '-'})
                        </span>
                      ) : (
                        <span className="text-slate-400">{inv.respondent_email || '-'}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        {inv.response && (
                          <button
                            onClick={() => setPreviewInv(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap shrink-0"
                          >
                            <Eye className="w-3 h-3 shrink-0" /> 빠른조회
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
