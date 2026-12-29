import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Globe2 } from 'lucide-react';
import { api } from '../api/client';

export default function AnalyticsPage() {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    api.get('/api/analytics/overview').then((res) => setData(res.data));
  }, []);

  if (!data) return <div className="py-16 text-center text-slate-500 text-sm">분석 데이터를 불러오는 중...</div>;

  const { cross_matrix, global_demands, target_regions, top_global_companies } = data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">교차분석 및 국제협력·해외실증 후보기업 발굴</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          기업규모 × 사업화단계 교차분석, 해외진출 수요 분석 및 AI 기반 슬립테크 국제협력 실증 확산 지원사업 우선 연계 후보
        </p>
      </div>

      {/* 기업규모 × 사업화단계 교차분석 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 overflow-x-auto">
        <h2 className="text-base font-bold text-slate-900 mb-3">기업규모 × 사업화단계 교차 분포 (설문 응답 완료 기업 기준)</h2>
        <table className="w-full text-xs text-center border-collapse">
          <thead>
            <tr className="bg-slate-100 text-slate-700">
              <th className="p-2.5 border text-left">기업 규모</th>
              {cross_matrix.stages.map((st: string) => (
                <th key={st} className="p-2.5 border">{st}</th>
              ))}
              <th className="p-2.5 border bg-blue-50 font-bold">합계</th>
            </tr>
          </thead>
          <tbody>
            {cross_matrix.rows.map((r: any) => (
              <tr key={r.size}>
                <td className="p-2.5 border text-left font-bold text-slate-800">{r.size}</td>
                {cross_matrix.stages.map((st: string) => (
                  <td key={st} className={`p-2.5 border ${r[st] > 0 ? 'bg-blue-50/50 font-semibold text-blue-800' : 'text-slate-400'}`}>
                    {r[st]}
                  </td>
                ))}
                <td className="p-2.5 border bg-blue-50 font-bold text-brand-800">{r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 해외진출 희망 지역 & 국제협력 지원 수요 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <h2 className="text-base font-bold text-slate-900 mb-3">국제협력·해외실증 지원 수요 유형</h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={global_demands}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="수요 기업 수" fill="#2563eb" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <h2 className="text-base font-bold text-slate-900 mb-3">해외 진출 희망 국가·지역</h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={target_regions}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="희망 기업 수" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 국제협력·해외실증 우선 연계 추천 리스트 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b flex items-center gap-2 font-bold text-slate-900">
          <Globe2 className="w-5 h-5 text-blue-600" />
          AI 기반 슬립테크 국제협력 실증 확산 지원사업 우선 연계 유망기업 (적합도 65점+)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-4 py-3">순위</th>
                <th className="px-4 py-3">기업명</th>
                <th className="px-4 py-3">세부 분야</th>
                <th className="px-4 py-3">소재지</th>
                <th className="px-4 py-3">사업화 단계</th>
                <th className="px-4 py-3">특허 / 인증</th>
                <th className="px-4 py-3">진출 희망국</th>
                <th className="px-4 py-3 text-right">해외실증 적합도</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {top_global_companies.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    설문조사 응답이 접수되면 해외실증·국제협력 유망기업(65점+)이 자동 집계됩니다.
                  </td>
                </tr>
              ) : (
                top_global_companies.map((c: any, idx: number) => (
                  <tr key={c.id} className="hover:bg-blue-50/40">
                    <td className="px-4 py-3 font-bold text-brand-700">{idx + 1}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{c.name}</td>
                    <td className="px-4 py-3">{c.primary_category}</td>
                    <td className="px-4 py-3">{c.region}</td>
                    <td className="px-4 py-3">{c.business_stage}</td>
                    <td className="px-4 py-3">특허 {c.patent_count}건 · {c.certifications || '-'}</td>
                    <td className="px-4 py-3">{c.target_countries || '-'}</td>
                    <td className="px-4 py-3 text-right font-extrabold text-blue-700">{c.global_fit_score}점</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
