import { useEffect, useState } from 'react';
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
import { Building2, CheckCircle2, ClipboardCheck, Globe2, Sparkles } from 'lucide-react';
import { api } from '../api/client';

const COLORS = ['#1e3a5f', '#2563eb', '#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6'];

export default function DashboardPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/api/analytics/overview')
      .then((res) => setData(res.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading || !data) {
    return <div className="py-20 text-center text-slate-500 text-sm">대시보드 데이터를 불러오는 중...</div>;
  }

  const { kpis, funnel, by_category, by_region, pain_points, by_activity } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">국내 슬립테크 산업 생태계 대시보드</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            AI 멀티소스 발굴 · 슬립테크 활동 검증 · 수요조사 · 국제협력 실증 후보 통합 현황
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            to="/discovery"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
          >
            <Sparkles className="w-4 h-4" /> AI 기업 발굴 실행
          </Link>
          <Link
            to="/exports"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium"
          >
            성과물(엑셀·보고서) 출력
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
            <span>총 확보·등록 기업</span>
            <Building2 className="w-4 h-4 text-brand-700" />
          </div>
          <div className="text-3xl font-bold text-slate-900">{kpis.total_companies}개사</div>
          <div className="text-xs text-slate-500 mt-1">
            AI 후보 검토 대기 <span className="font-semibold text-blue-600">{kpis.pending_discovery_candidates}건</span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-emerald-200 shadow-sm">
          <div className="flex items-center justify-between text-emerald-700 text-xs font-medium mb-2">
            <span>슬립테크 기업활동 확인(적합)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-3xl font-bold text-emerald-700">{kpis.active_sleeptech}개사</div>
          <div className="text-xs text-slate-500 mt-1">
            추가확인 {kpis.needs_review}개사 · 비관련/중단 제외 {kpis.excluded_companies}개사
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
            <span>수요조사(설문) 응답률</span>
            <ClipboardCheck className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-3xl font-bold text-slate-900">{kpis.survey_response_rate}%</div>
          <div className="text-xs text-slate-500 mt-1">
            응답 완료 {kpis.survey_submitted} / 발송 {kpis.survey_invitations}개사
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-blue-200 shadow-sm">
          <div className="flex items-center justify-between text-blue-700 text-xs font-medium mb-2">
            <span>국제협력·해외실증 유망기업</span>
            <Globe2 className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-3xl font-bold text-blue-700">{kpis.global_candidates}개사</div>
          <div className="text-xs text-slate-500 mt-1">
            지원사업 참여의향 높음(HIGH) <span className="font-semibold">{kpis.high_interest_count}개사</span>
          </div>
        </div>
      </div>

      {/* 모수 검증 퍼널 */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
        <h2 className="text-base font-bold text-slate-900 mb-4">
          기업 DB 확보 → 슬립테크 활동 여부 검증 → 해외실증 연계 퍼널
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {funnel.map((step: any, idx: number) => (
            <div key={step.stage} className="p-4 rounded-lg bg-slate-50 border border-slate-200 relative">
              <div className="text-xs font-semibold text-blue-700 mb-1">STEP {idx + 1}</div>
              <div className="text-sm font-bold text-slate-800">{step.stage}</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold text-brand-800">{step.count}</span>
                <span className="text-xs text-slate-500">개사 ({step.ratio}%)</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 차트 영역 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-3">슬립테크 세부 분야별 분포</h2>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={by_category} margin={{ top: 8, right: 16, left: -10, bottom: 52 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 10.5 }} interval={0} angle={-18} textAnchor="end" height={60} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend verticalAlign="top" height={30} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="active_count" name="활동확인(적합)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="total_count" name="전체 등록" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-3">기업 주요 애로사항 집계 (설문 응답)</h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={pain_points} layout="vertical" margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="label" width={150} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="응답 기업 수" fill="#0ea5e9" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-3">슬립테크 기업활동 여부 검증 현황</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={by_activity.filter((d: any) => d.count > 0)}
                  dataKey="count"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  label={({ name, value }) => `${name} (${value})`}
                >
                  {by_activity.map((_: any, i: number) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-3">지역별 슬립테크 기업 분포 (활동확인 기준)</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={by_region} margin={{ top: 10, right: 16, left: -10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="region" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="기업 수" fill="#1e3a5f" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
