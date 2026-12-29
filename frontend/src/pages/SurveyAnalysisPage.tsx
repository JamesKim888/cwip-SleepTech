import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileBarChart2,
  FileSpreadsheet,
  FileText,
  Filter,
  MessageSquareQuote,
  RotateCcw,
  Search,
} from 'lucide-react';
import { api, downloadFile } from '../api/client';

interface DistItem {
  label: string;
  count: number;
  ratio: number;
}

interface RevItem {
  bracket: string;
  y2024: number;
  y2025: number;
  y2026: number;
}

interface StaffItem {
  bracket: string;
  total_staff: number;
  sleep_staff: number;
}

interface Q9Item {
  item: string;
  avg_score: number;
  high_count: number;
  high_ratio: number;
  n: number;
  dist: Record<string, number>;
}

interface Q14CompareItem {
  region: string;
  current_count: number;
  current_ratio: number;
  planned_count: number;
  planned_ratio: number;
}

interface CrossTabData {
  columns: string[];
  rows: Array<{ row_label: string; total: number; [key: string]: string | number }>;
}

interface OpenEndedItem {
  company_id: number;
  company_name: string;
  q4_category: string;
  q2_size: string;
  q7_stage: string;
  q16_interest: string;
  q6_1_product_name: string;
  q6_2_tech_desc: string;
  q11_cert_clinical_detail: string;
  q12_gov_exp: string;
  q12_1_gov_feedback: string;
  q19_other_opinions: string;
}

interface SurveyItemAnalyticsResponse {
  meta: {
    total_invitations: number;
    total_submitted: number;
    filtered_count: number;
    response_rate: number;
    filter_options: {
      categories: string[];
      sizes: string[];
      stages: string[];
      interests: string[];
    };
  };
  part1: {
    q1_2_founded: DistItem[];
    q1_3_regions: DistItem[];
    q1_4_revenue: RevItem[];
    q1_5_staff: StaffItem[];
    q2_sizes: DistItem[];
    q3_3_departments: DistItem[];
  };
  part2: {
    q4_primary_category: DistItem[];
    q5_secondary_category: DistItem[];
    q7_stage: DistItem[];
    q8_certs_ip: DistItem[];
  };
  part3: {
    q9_severity: Q9Item[];
    q10_urgent_pains: DistItem[];
    q12_gov_exp: DistItem[];
  };
  part4: {
    q13_global_exp: DistItem[];
    q14_regions_compare: Q14CompareItem[];
    q15_global_demands: DistItem[];
    q16_program_interest: DistItem[];
    q17_preferred_programs: DistItem[];
    q18_collab_demand: DistItem[];
  };
  cross_tabs: {
    size_x_interest: CrossTabData;
    category_x_stage: CrossTabData;
    category_x_interest: CrossTabData;
    stage_x_program: CrossTabData;
  };
  open_ended: OpenEndedItem[];
  report_draft_snippets: {
    part1: string;
    part2: string;
    part3: string;
    part4: string;
    full_summary: string;
  };
}

type TabKey = 'summary' | 'part1' | 'part2' | 'part3' | 'part4' | 'crosstab';

const COLORS = ['#1d4ed8', '#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#64748b', '#14b8a6'];

const TABS: { key: TabKey; label: string }[] = [
  { key: 'summary', label: '보고서 요약·초안' },
  { key: 'part1', label: 'PART 1. 일반현황 (Q1~Q3)' },
  { key: 'part2', label: 'PART 2. 기술·사업화 (Q4~Q8)' },
  { key: 'part3', label: 'PART 3. 애로사항 (Q9~Q12)' },
  { key: 'part4', label: 'PART 4. 해외진출·수요 (Q13~Q19)' },
  { key: 'crosstab', label: '교차분석 & 주관식 의견' },
];

function shortLabel(text: string, max = 16) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function DistTable({
  items,
  unit = '개사',
  note,
}: {
  items: DistItem[];
  unit?: string;
  note?: string;
}) {
  const maxCnt = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs text-left">
        <thead className="bg-slate-50 text-slate-600 border-b">
          <tr>
            <th className="px-3 py-2 font-semibold">항목</th>
            <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">빈도({unit})</th>
            <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">비율(%)</th>
            <th className="px-3 py-2 w-28 font-semibold whitespace-nowrap">분포</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((item) => (
            <tr key={item.label} className="hover:bg-slate-50/70">
              <td className="px-3 py-2 text-slate-800 font-medium">{item.label}</td>
              <td className="px-3 py-2 text-right font-bold text-slate-900 whitespace-nowrap">{item.count}</td>
              <td className="px-3 py-2 text-right text-blue-700 font-semibold whitespace-nowrap">
                {item.ratio.toFixed(1)}%
              </td>
              <td className="px-3 py-2">
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-blue-600 h-2 rounded-full"
                    style={{ width: `${Math.round((item.count / maxCnt) * 100)}%` }}
                  />
                </div>
              </td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                집계된 응답 데이터가 없습니다.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {note && <div className="text-[11px] text-slate-400 px-3 pt-2">{note}</div>}
    </div>
  );
}

function CrossTabTable({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle: string;
  data: CrossTabData;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">구분</th>
              {data.columns.map((col) => (
                <th key={col} className="px-2.5 py-2.5 text-center font-semibold min-w-[96px]">
                  {shortLabel(col, 18)}
                </th>
              ))}
              <th className="px-3 py-2.5 text-center font-bold text-slate-900 whitespace-nowrap bg-slate-100/70">
                합계
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.rows.map((row) => (
              <tr key={row.row_label} className="hover:bg-slate-50/50">
                <td className="px-3.5 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{row.row_label}</td>
                {data.columns.map((col) => {
                  const v = Number(row[col] || 0);
                  return (
                    <td
                      key={col}
                      className={`px-2.5 py-2.5 text-center whitespace-nowrap ${
                        v > 0 ? 'bg-blue-50/70 text-blue-800 font-bold' : 'text-slate-300'
                      }`}
                    >
                      {v}
                    </td>
                  );
                })}
                <td className="px-3 py-2.5 text-center font-extrabold text-slate-900 bg-slate-50 whitespace-nowrap">
                  {row.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function SurveyAnalysisPage() {
  const [data, setData] = useState<SurveyItemAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>('summary');

  // 세그먼트 필터
  const [categoryQ4, setCategoryQ4] = useState('');
  const [companySizeQ2, setCompanySizeQ2] = useState('');
  const [stageQ7, setStageQ7] = useState('');
  const [interestQ16, setInterestQ16] = useState('');

  // 주관식 필터
  const [openSearch, setOpenSearch] = useState('');
  const [openField, setOpenField] = useState<'all' | 'q6' | 'q11' | 'q12_1' | 'q19'>('all');

  // 복사·다운로드 상태
  const [copiedKey, setCopiedKey] = useState('');
  const [busyDownload, setBusyDownload] = useState('');

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (categoryQ4) params.set('category_q4', categoryQ4);
      if (companySizeQ2) params.set('company_size_q2', companySizeQ2);
      if (stageQ7) params.set('stage_q7', stageQ7);
      if (interestQ16) params.set('interest_q16', interestQ16);
      const qs = params.toString();
      const res = await api.get<SurveyItemAnalyticsResponse>(
        `/api/analytics/survey-items${qs ? `?${qs}` : ''}`
      );
      setData(res.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, [categoryQ4, companySizeQ2, stageQ7, interestQ16]);

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const handleDownload = async (key: string, url: string, filename: string) => {
    setBusyDownload(key);
    try {
      await downloadFile(url, filename);
    } finally {
      setBusyDownload('');
    }
  };

  const resetFilters = () => {
    setCategoryQ4('');
    setCompanySizeQ2('');
    setStageQ7('');
    setInterestQ16('');
  };

  const hasFilter = Boolean(categoryQ4 || companySizeQ2 || stageQ7 || interestQ16);

  const filteredOpenEnded = useMemo(() => {
    if (!data) return [];
    const kw = openSearch.trim().toLowerCase();
    return data.open_ended.filter((item) => {
      if (openField === 'q6' && !item.q6_2_tech_desc && !item.q6_1_product_name) return false;
      if (openField === 'q11' && !item.q11_cert_clinical_detail) return false;
      if (openField === 'q12_1' && !item.q12_1_gov_feedback) return false;
      if (openField === 'q19' && !item.q19_other_opinions) return false;
      if (!kw) return true;
      return [
        item.company_name,
        item.q4_category,
        item.q6_1_product_name,
        item.q6_2_tech_desc,
        item.q11_cert_clinical_detail,
        item.q12_1_gov_feedback,
        item.q19_other_opinions,
      ]
        .join(' ')
        .toLowerCase()
        .includes(kw);
    });
  }, [data, openField, openSearch]);

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500 text-sm">
        설문 항목별(Q1~Q19) 분석 데이터를 집계하는 중입니다...
      </div>
    );
  }

  if (!data) return null;

  const { meta, part1, part2, part3, part4, cross_tabs, report_draft_snippets } = data;
  const topQ9 = part3.q9_severity[0];
  const topQ10 = [...part3.q10_urgent_pains].sort((a, b) => b.count - a.count)[0];
  const topQ14Planned = [...part4.q14_regions_compare].sort((a, b) => b.planned_count - a.planned_count)[0];
  const topQ17 = [...part4.q17_preferred_programs].sort((a, b) => b.count - a.count)[0];
  const highInterest = part4.q16_program_interest.find((x) => x.label === '1 적극참여희망');

  return (
    <div className="space-y-5">
      {/* 상단 헤더 + 보고서 작성 액션 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileBarChart2 className="w-6 h-6 text-blue-600 shrink-0" />
            <h1 className="text-2xl font-bold text-slate-900">설문 항목별 분석 및 보고서 작성 지원 (Q1~Q19)</h1>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            창원산업진흥원 과업지시서 보고서 작성을 위한 설문 전 문항 정량통계·교차분석·주관식 의견 및 자동 서술문 초안
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleCopy('full_summary', report_draft_snippets.full_summary)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap"
          >
            {copiedKey === 'full_summary' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedKey === 'full_summary' ? '전체 초안 복사됨' : '전체 보고서 초안 복사'}
          </button>
          <button
            onClick={() =>
              handleDownload('docx', '/api/exports/report-docx', 'sleeptech_survey_analysis_report.docx')
            }
            disabled={busyDownload === 'docx'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            {busyDownload === 'docx' ? '생성 중...' : '보고서 초안(.docx)'}
          </button>
          <button
            onClick={() => handleDownload('excel', '/api/exports/excel', 'sleeptech_company_survey_db.xlsx')}
            disabled={busyDownload === 'excel'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {busyDownload === 'excel' ? '생성 중...' : '설문 원본(.xlsx)'}
          </button>
        </div>
      </div>

      {/* 세그먼트 필터 바 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            <Filter className="w-4 h-4 text-blue-600" />
            세그먼트 조건별 필터링 (보고서 교차 해석용)
          </div>
          <div className="flex items-center gap-3">
            <span className="text-slate-600">
              분석 대상{' '}
              <strong className="text-blue-700 text-sm">{meta.filtered_count}개사</strong> / 전체 응답{' '}
              <strong>{meta.total_submitted}개사</strong> (발송 {meta.total_invitations}개사, 응답률{' '}
              {meta.response_rate}%)
            </span>
            {hasFilter && (
              <button
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" /> 필터 초기화
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <select
            value={categoryQ4}
            onChange={(e) => setCategoryQ4(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-700"
          >
            <option value="">Q4. 주력 슬립테크 분야 (전체)</option>
            {meta.filter_options.categories.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>

          <select
            value={companySizeQ2}
            onChange={(e) => setCompanySizeQ2(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-700"
          >
            <option value="">Q3. 기업 규모 (전체)</option>
            {meta.filter_options.sizes.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>

          <select
            value={stageQ7}
            onChange={(e) => setStageQ7(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-700"
          >
            <option value="">Q7. 사업화 단계 (전체)</option>
            {meta.filter_options.stages.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>

          <select
            value={interestQ16}
            onChange={(e) => setInterestQ16(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-700"
          >
            <option value="">Q16. 국제협력 지원사업 참여의향 (전체)</option>
            {meta.filter_options.interests.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 6개 분석 탭 */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
              activeTab === t.key
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: 보고서 요약·초안 */}
      {activeTab === 'summary' && (
        <div className="space-y-5">
          {/* 핵심 KPI 4종 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">분석 대상 응답기업</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1">{meta.filtered_count}개사</div>
              <div className="text-[11px] text-slate-400 mt-1">
                전체 응답 {meta.total_submitted}개사 / 응답률 {meta.response_rate}%
              </div>
            </div>
            <div className="bg-white rounded-xl border border-red-200 p-4 shadow-sm">
              <div className="text-xs text-red-700 font-semibold">최고 심각도 애로분야 (Q9)</div>
              <div className="text-base font-extrabold text-slate-900 mt-1 leading-snug">
                {topQ9 ? `${topQ9.item}` : '-'}
              </div>
              <div className="text-xs text-red-600 font-bold mt-1">
                {topQ9 ? `평균 ${topQ9.avg_score} / 5.0점 (고위험 ${topQ9.high_ratio}%)` : '-'}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-blue-200 p-4 shadow-sm">
              <div className="text-xs text-blue-700 font-semibold">국제협력 지원사업 적극 참여 (Q16)</div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1">
                {highInterest ? `${highInterest.count}개사 (${highInterest.ratio}%)` : '0개사'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                최다 희망지역: {topQ14Planned ? `${topQ14Planned.region} (${topQ14Planned.planned_count}개사)` : '-'}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-emerald-200 p-4 shadow-sm">
              <div className="text-xs text-emerald-700 font-semibold">1순위 희망 지원 프로그램 (Q17)</div>
              <div className="text-sm font-extrabold text-slate-900 mt-1 leading-snug">
                {topQ17 && topQ17.count > 0 ? topQ17.label : '집계 중'}
              </div>
              <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                {topQ17 && topQ17.count > 0 ? `${topQ17.count}개사 (${topQ17.ratio}%) · 최다 시급애로: ${topQ10?.label || '-'}` : '-'}
              </div>
            </div>
          </div>

          {/* 보고서 한글(HWP) 붙여넣기용 자동 초안 문구 */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  과업지시서 최종보고서용 자동 생성 서술문 초안 (HWP 바로 붙여넣기)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  현재 적용된 세그먼트 필터와 최신 응답 데이터를 반영하여 각 장별 보고서 본문 문구를 자동 생성합니다.
                </p>
              </div>
              <button
                onClick={() => handleCopy('full_summary_card', report_draft_snippets.full_summary)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                {copiedKey === 'full_summary_card' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'full_summary_card' ? '복사 완료' : '4개 파트 전체 복사'}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[
                { key: 'part1', badge: 'PART 1', title: '1. 응답기업 일반현황 (Q1~Q3)', text: report_draft_snippets.part1 },
                { key: 'part2', badge: 'PART 2', title: '2. 기술·제품 및 사업화 현황 (Q4~Q8)', text: report_draft_snippets.part2 },
                { key: 'part3', badge: 'PART 3', title: '3. R&D·인증·사업화 애로사항 (Q9~Q12)', text: report_draft_snippets.part3 },
                { key: 'part4', badge: 'PART 4', title: '4. 해외진출 및 국제협력 지원 수요 (Q13~Q19)', text: report_draft_snippets.part4 },
              ].map((sec) => (
                <div key={sec.key} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-brand-700 text-white text-[10px] font-bold whitespace-nowrap">
                          {sec.badge}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">{sec.title}</h3>
                      </div>
                      <button
                        onClick={() => handleCopy(sec.key, sec.text)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold whitespace-nowrap"
                      >
                        {copiedKey === sec.key ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === sec.key ? '복사됨' : '문구 복사'}
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed bg-white rounded-lg p-3 border border-slate-100">
                      {sec.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 핵심 요약 차트 2종 (Q9 심각도 & Q14 진출국 비교) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-1">핵심 요약 1. 분야별 애로사항 심각도 평균 (Q9, 5점 척도)</h3>
              <p className="text-xs text-slate-500 mb-3">평균 점수가 높을수록 정책적 지원 시급성이 높은 항목</p>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={part3.q9_severity} layout="vertical" margin={{ top: 5, right: 24, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" domain={[0, 5]} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="item" width={165} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: number) => [`${val}점 / 5.0`, '심각도 평균']} />
                  <Bar dataKey="avg_score" name="평균 점수" fill="#ef4444" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-1">핵심 요약 2. 현재 진출(Q14-1) vs 향후 진출 계획(Q14-2)</h3>
              <p className="text-xs text-slate-500 mb-3">국제협력·해외실증 타깃 거점 선정 근거 지표</p>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={part4.q14_regions_compare} margin={{ top: 5, right: 16, left: 0, bottom: 48 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="region"
                    tick={{ fontSize: 10 }}
                    angle={-25}
                    textAnchor="end"
                    interval={0}
                    tickFormatter={(v) => shortLabel(v, 10)}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend verticalAlign="top" height={30} />
                  <Bar dataKey="current_count" name="현재 진출(Q14-1)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="planned_count" name="향후 진출 계획(Q14-2)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PART 1. 기업 일반현황 (Q1~Q3) */}
      {activeTab === 'part1' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q2-3. 본사 소재지(광역지자체) 분포</h2>
                <p className="text-xs text-slate-500">응답기업 지역별 집중도 현황</p>
              </div>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={part1.q1_3_regions} margin={{ top: 10, right: 16, left: 0, bottom: 35 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} angle={-20} textAnchor="end" interval={0} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="기업 수" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part1.q1_3_regions} />
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q3. 기업 규모별 분포</h2>
                <p className="text-xs text-slate-500">대기업·중견·중소·스타트업 비중</p>
              </div>
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie
                    data={part1.q2_sizes.filter((x) => x.count > 0)}
                    dataKey="count"
                    nameKey="label"
                    cx="50%"
                    cy="55%"
                    outerRadius={78}
                    label={({ label, ratio }) => `${label} (${ratio}%)`}
                  >
                    {part1.q2_sizes
                      .filter((x) => x.count > 0)
                      .map((_, idx) => (
                        <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                      ))}
                  </Pie>
                  <Tooltip />
                  <Legend verticalAlign="top" height={30} />
                </PieChart>
              </ResponsiveContainer>
              <DistTable items={part1.q2_sizes} />
            </div>
          </div>

          {/* Q1-4 매출 추이 */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Q2-4. 최근 3개년 연간 매출액 분포 추이 (2024 ~ 2026 예상)</h2>
              <p className="text-xs text-slate-500">매출 구간별 2024년 실적, 2025년 실적, 2026년 예상 매출 변화</p>
            </div>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={part1.q1_4_revenue} margin={{ top: 10, right: 16, left: 0, bottom: 42 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="bracket" tick={{ fontSize: 11 }} angle={-18} textAnchor="end" interval={0} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend verticalAlign="top" height={30} />
                <Bar dataKey="y2024" name="2024년 매출" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="y2025" name="2025년 매출" fill="#3b82f6" radius={[3, 3, 0, 0]} />
                <Bar dataKey="y2026" name="2026년 예상 매출" fill="#10b981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b">
                  <tr>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">매출 구간</th>
                    <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">2024년 (개사)</th>
                    <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">2025년 (개사)</th>
                    <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">2026년 예상 (개사)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {part1.q1_4_revenue.map((r) => (
                    <tr key={r.bracket} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">{r.bracket}</td>
                      <td className="px-3 py-2 text-right text-slate-600">{r.y2024}</td>
                      <td className="px-3 py-2 text-right font-semibold text-blue-700">{r.y2025}</td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-700">{r.y2026}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Q1-5 인원 비교 + Q1-2 설립연도 / Q3-3 응답부서 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q2-5. 기업 총 인원 vs 슬립테크 종사 인원</h2>
                <p className="text-xs text-slate-500">전체 임직원 규모 대비 슬립테크 전담 인력 분포 비교</p>
              </div>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={part1.q1_5_staff} margin={{ top: 10, right: 16, left: 0, bottom: 32 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="bracket" tick={{ fontSize: 11 }} angle={-15} textAnchor="end" interval={0} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend verticalAlign="top" height={30} />
                  <Bar dataKey="total_staff" name="총 인원" fill="#64748b" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="sleep_staff" name="슬립테크 종사 인원" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-5">
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Q2-2. 설립연도 구간별 분포</h2>
                <DistTable items={part1.q1_2_founded} />
              </div>
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Q1-6. 설문 응답 담당 부서</h2>
                <DistTable items={part1.q3_3_departments} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PART 2. 기술·제품 및 사업화 (Q4~Q8) */}
      {activeTab === 'part2' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q4. 주력 슬립테크 5대 분류 (단일응답)</h2>
                <p className="text-xs text-slate-500">국내 슬립테크 산업 세부 분야별 기업 분포</p>
              </div>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={part2.q4_primary_category} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={155} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="응답 기업 수" fill="#2563eb" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part2.q4_primary_category} />
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q7. 핵심 슬립테크 제품·기술 사업화 단계</h2>
                <p className="text-xs text-slate-500">기초연구 → R&D → 임상·인증 → 국내상용화 → 해외진출 분포</p>
              </div>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={part2.q7_stage} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={175} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="응답 기업 수" fill="#10b981" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part2.q7_stage} />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q8. 보유 인증·인허가·지식재산권 현황 (복수응답)</h2>
                <p className="text-xs text-slate-500">특허, 식약처 MFDS, FDA/CE, KC/ISO/GMP 보유 현황</p>
              </div>
              <ResponsiveContainer width="100%" height={270}>
                <BarChart data={part2.q8_certs_ip} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={175} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="보유 기업 수" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part2.q8_certs_ip} unit="건" note="※ 복수응답 문항으로 비율은 전체 분석 대상 기업(N) 대비 응답률입니다." />
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q5. 추가 해당 슬립테크 분야 (복수응답)</h2>
                <p className="text-xs text-slate-500">주력 분야 외 융합·연계 영위 영역 현황</p>
              </div>
              <DistTable
                items={part2.q5_secondary_category}
                unit="건"
                note="※ 복수응답 문항으로 다중 융합 기술 보유 현황 파악에 활용합니다."
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: PART 3. 애로사항 (Q9~Q12) */}
      {activeTab === 'part3' && (
        <div className="space-y-5">
          {/* Q9 심각도 5점 척도 */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Q9. 분야별 애로사항 심각도 분석 (5점 리커트 척도: 1=매우 낮음 ~ 5=매우 심각)
              </h2>
              <p className="text-xs text-slate-500">
                심각도 평균 점수 및 4~5점(심각·매우 심각) 고위험 응답 비중 순으로 정렬됩니다.
              </p>
            </div>
            <ResponsiveContainer width="100%" height={270}>
              <BarChart data={part3.q9_severity} layout="vertical" margin={{ top: 5, right: 30, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" domain={[0, 5]} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="item" width={190} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val: number) => [`${val}점`, '5점 평균']} />
                <Bar dataKey="avg_score" name="심각도 평균(5점)" fill="#ef4444" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">애로 분야</th>
                    <th className="px-2.5 py-2.5 text-center whitespace-nowrap">1점</th>
                    <th className="px-2.5 py-2.5 text-center whitespace-nowrap">2점</th>
                    <th className="px-2.5 py-2.5 text-center whitespace-nowrap">3점</th>
                    <th className="px-2.5 py-2.5 text-center whitespace-nowrap">4점</th>
                    <th className="px-2.5 py-2.5 text-center whitespace-nowrap">5점</th>
                    <th className="px-3 py-2.5 text-right font-bold whitespace-nowrap">평균(/5.0)</th>
                    <th className="px-3 py-2.5 text-right font-bold text-red-700 whitespace-nowrap">고위험(4~5점)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {part3.q9_severity.map((r) => (
                    <tr key={r.item} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-semibold text-slate-800">{r.item}</td>
                      {['1', '2', '3', '4', '5'].map((k) => (
                        <td key={k} className="px-2.5 py-2.5 text-center text-slate-600">
                          {r.dist[k] || 0}
                        </td>
                      ))}
                      <td className="px-3 py-2.5 text-right font-extrabold text-slate-900 whitespace-nowrap">
                        {r.avg_score.toFixed(2)}점
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-red-600 whitespace-nowrap">
                        {r.high_count}개사 ({r.high_ratio.toFixed(1)}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Q10 시급 애로사항 + Q12 정부사업 참여 경험 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q10. 가장 시급히 해결이 필요한 애로사항 (최대 2개 복수응답)</h2>
                <p className="text-xs text-slate-500">지원사업 설계 시 최우선 반영해야 할 병목 영역</p>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={part3.q10_urgent_pains} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={190} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="선택 건수" fill="#f59e0b" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part3.q10_urgent_pains} unit="건" />
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q12. 최근 3년 정부·지자체 슬립테크 관련 지원사업 참여 경험</h2>
                <p className="text-xs text-slate-500">기존 공공 지원 수혜 경험 및 정책 사각지대 비율</p>
              </div>
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie
                    data={part3.q12_gov_exp.filter((x) => x.count > 0)}
                    dataKey="count"
                    nameKey="label"
                    cx="50%"
                    cy="55%"
                    outerRadius={72}
                    label={({ label, ratio }) => `${label} (${ratio}%)`}
                  >
                    {part3.q12_gov_exp
                      .filter((x) => x.count > 0)
                      .map((_, idx) => (
                        <Cell key={idx} fill={idx === 0 ? '#2563eb' : '#94a3b8'} />
                      ))}
                  </Pie>
                  <Tooltip />
                  <Legend verticalAlign="top" height={30} />
                </PieChart>
              </ResponsiveContainer>
              <DistTable items={part3.q12_gov_exp} />
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: PART 4. 해외진출 및 국제협력 수요 (Q13~Q19) */}
      {activeTab === 'part4' && (
        <div className="space-y-5">
          {/* Q14-1 vs Q14-2 진출국 비교 */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Q14. 해외 진출 권역 비교 — 현재 진출(Q14-1) vs 향후 진출 계획(Q14-2)
              </h2>
              <p className="text-xs text-slate-500">
                기존 진출 시장과 향후 신규 확장 희망 시장 간 격차를 비교하여 해외실증(PoC) 우선 거점 도출
              </p>
            </div>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={part4.q14_regions_compare} margin={{ top: 10, right: 20, left: 0, bottom: 45 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="region" tick={{ fontSize: 11 }} angle={-20} textAnchor="end" interval={0} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend verticalAlign="top" height={30} />
                <Bar dataKey="current_count" name="현재 진출(Q14-1)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="planned_count" name="향후 진출 계획(Q14-2)" fill="#2563eb" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b">
                  <tr>
                    <th className="px-3 py-2 font-semibold">권역 / 국가</th>
                    <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">현재 진출(Q14-1)</th>
                    <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">향후 진출 계획(Q14-2)</th>
                    <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">신규 확장 수요(차이)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {part4.q14_regions_compare.map((r) => {
                    const diff = r.planned_count - r.current_count;
                    return (
                      <tr key={r.region} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-800">{r.region}</td>
                        <td className="px-3 py-2 text-right text-slate-600 whitespace-nowrap">
                          {r.current_count}개사 ({r.current_ratio.toFixed(1)}%)
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-blue-700 whitespace-nowrap">
                          {r.planned_count}개사 ({r.planned_ratio.toFixed(1)}%)
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${
                            diff > 0 ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {diff > 0 ? `+${diff}개사` : `${diff}개사`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Q17 우선 희망 지원 프로그램 */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q17. 우선 희망 지원 프로그램 (최대 2개 복수응답)</h2>
                <p className="text-xs text-slate-500">창원산업진흥원 후속 지원사업 세부 프로그램 우선순위</p>
              </div>
              <ResponsiveContainer width="100%" height={270}>
                <BarChart data={part4.q17_preferred_programs} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={195}
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => shortLabel(v, 22)}
                  />
                  <Tooltip />
                  <Bar dataKey="count" name="희망 건수" fill="#0ea5e9" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part4.q17_preferred_programs} unit="건" />
            </div>

            {/* Q15 해외 진출 핵심 수요 */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Q15. 해외 진출 시 가장 필요한 지원 수요 (복수응답)</h2>
                <p className="text-xs text-slate-500">파트너 발굴·현지 실증(PoC)·해외인증·공동 R&D 수요 분포</p>
              </div>
              <ResponsiveContainer width="100%" height={270}>
                <BarChart data={part4.q15_global_demands} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={165} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="응답 건수" fill="#10b981" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <DistTable items={part4.q15_global_demands} unit="건" />
            </div>
          </div>

          {/* Q13 / Q16 / Q18 3단 카드 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Q13. 해외 진출 경험 여부</h2>
              <DistTable items={part4.q13_global_exp} />
            </div>
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Q16. 국제협력·해외실증 지원사업 참여 의향</h2>
              <DistTable items={part4.q16_program_interest} />
            </div>
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Q18. 산·학·연·병 협력 수요</h2>
              <DistTable items={part4.q18_collab_demand} />
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: 교차분석 & 주관식 의견 */}
      {activeTab === 'crosstab' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <CrossTabTable
              title="교차표 1. 기업 규모(Q3) × 국제협력 사업 참여의향(Q16)"
              subtitle="기업 규모별 해외실증 지원사업 참여 의향 차이 분석"
              data={cross_tabs.size_x_interest}
            />
            <CrossTabTable
              title="교차표 2. 주력 분야(Q4) × 국제협력 사업 참여의향(Q16)"
              subtitle="5대 슬립테크 분야별 해외실증 수요 집중도 파악"
              data={cross_tabs.category_x_interest}
            />
          </div>

          <CrossTabTable
            title="교차표 3. 주력 분야(Q4) × 사업화 단계(Q7)"
            subtitle="세부 산업 분야별 기술 성숙도 및 상용화 분포 매트릭스"
            data={cross_tabs.category_x_stage}
          />

          <CrossTabTable
            title="교차표 4. 사업화 단계(Q7) × 우선 희망 지원 프로그램(Q17)"
            subtitle="성장 단계별 맞춤형 정책 지원 패키지 설계 근거표 (복수응답)"
            data={cross_tabs.stage_x_program}
          />

          {/* 주관식 원문 모음 (보고서 인용용) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <MessageSquareQuote className="w-5 h-5 text-blue-600" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    주관식·서술형 응답 모음 (보고서 정성 분석·인용용, {filteredOpenEnded.length}개사)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Q6-2(핵심기술), Q11(인증·임상 애로), Q12-1(정부사업 개선건의), Q19(기타 정책의견) 원문 조회 및 복사
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex gap-1">
                  {[
                    { k: 'all', l: '전체 문항' },
                    { k: 'q6', l: 'Q6-2 핵심기술' },
                    { k: 'q11', l: 'Q11 인증·임상' },
                    { k: 'q12_1', l: 'Q12-1 개선건의' },
                    { k: 'q19', l: 'Q19 기타 의견' },
                  ].map((f) => (
                    <button
                      key={f.k}
                      onClick={() => setOpenField(f.k as typeof openField)}
                      className={`px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap ${
                        openField === f.k
                          ? 'bg-brand-700 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    value={openSearch}
                    onChange={(e) => setOpenSearch(e.target.value)}
                    placeholder="기업명·키워드 검색..."
                    className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs w-48"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredOpenEnded.map((item) => {
                const quoteText = [
                  `[${item.company_name}] (${item.q4_category || '-'} / ${item.q2_size || '-'} / ${item.q7_stage || '-'})`,
                  item.q6_1_product_name || item.q6_2_tech_desc
                    ? `- 핵심 제품·기술(Q6): ${item.q6_1_product_name ? `[${item.q6_1_product_name}] ` : ''}${item.q6_2_tech_desc}`
                    : '',
                  item.q11_cert_clinical_detail ? `- 인증·임상 애로(Q11): ${item.q11_cert_clinical_detail}` : '',
                  item.q12_1_gov_feedback ? `- 정부사업 개선건의(Q12-1): ${item.q12_1_gov_feedback}` : '',
                  item.q19_other_opinions ? `- 기타 정책 제언(Q19): ${item.q19_other_opinions}` : '',
                ]
                  .filter(Boolean)
                  .join('\n');

                return (
                  <div key={item.company_id} className="rounded-xl border border-slate-200 p-4 space-y-2.5 bg-slate-50/40">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900 text-sm">{item.company_name}</span>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {item.q4_category && (
                            <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-semibold whitespace-nowrap">
                              {item.q4_category}
                            </span>
                          )}
                          {item.q2_size && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] whitespace-nowrap">
                              {item.q2_size}
                            </span>
                          )}
                          {item.q16_interest && (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-semibold whitespace-nowrap">
                              {item.q16_interest}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleCopy(`open_${item.company_id}`, quoteText)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-medium whitespace-nowrap"
                        >
                          {copiedKey === `open_${item.company_id}` ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          인용 복사
                        </button>
                        <Link
                          to={`/companies/${item.company_id}/survey`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-semibold whitespace-nowrap"
                        >
                          원본 설문 <ExternalLink className="w-3 h-3" />
                        </Link>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      {(openField === 'all' || openField === 'q6') && (item.q6_1_product_name || item.q6_2_tech_desc) && (
                        <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                          <span className="font-bold text-slate-700">[Q6 핵심제품·기술] </span>
                          <span className="text-slate-600">
                            {item.q6_1_product_name ? `${item.q6_1_product_name} — ` : ''}
                            {item.q6_2_tech_desc}
                          </span>
                        </div>
                      )}
                      {(openField === 'all' || openField === 'q11') && item.q11_cert_clinical_detail && (
                        <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                          <span className="font-bold text-red-700">[Q11 인증·임상 애로] </span>
                          <span className="text-slate-600">{item.q11_cert_clinical_detail}</span>
                        </div>
                      )}
                      {(openField === 'all' || openField === 'q12_1') && item.q12_1_gov_feedback && (
                        <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                          <span className="font-bold text-amber-700">[Q12-1 정부사업 개선건의] </span>
                          <span className="text-slate-600">{item.q12_1_gov_feedback}</span>
                        </div>
                      )}
                      {(openField === 'all' || openField === 'q19') && item.q19_other_opinions && (
                        <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                          <span className="font-bold text-blue-700">[Q19 기타 정책의견] </span>
                          <span className="text-slate-600">{item.q19_other_opinions}</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredOpenEnded.length === 0 && (
                <div className="col-span-full py-10 text-center text-slate-400 text-xs">
                  조건에 해당하는 주관식 응답이 없습니다.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 하단 성과물 빠른 다운로드 배너 */}
      <div className="bg-slate-100/80 border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="text-slate-600">
          <strong className="text-slate-900">보고서 작성 팁:</strong> 위 항목별 통계표와 자동 초안 문구는{' '}
          <strong className="text-blue-700">분석 보고서(.docx)</strong> 3장에도 자동 반영되어 한글(HWP)에서 바로 편집할 수 있습니다.
        </div>
        <button
          onClick={() => handleDownload('docx_bottom', '/api/exports/report-docx', 'sleeptech_survey_analysis_report.docx')}
          disabled={busyDownload === 'docx_bottom'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          {busyDownload === 'docx_bottom' ? '생성 중...' : '최종보고서 초안(.docx) 내려받기'}
        </button>
      </div>
    </div>
  );
}
