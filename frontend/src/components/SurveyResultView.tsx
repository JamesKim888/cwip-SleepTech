import { CheckCircle2, ClipboardList, Globe2, ShieldCheck } from 'lucide-react';
import {
  normalizeQ16Label,
  Q1_4_REVENUE_ROWS,
  Q1_5_STAFF_ROWS,
  Q9_SEVERITY_ROWS,
} from '../data/surveyFormSchema';
import { CATEGORY_LABELS, PAIN_POINT_LABELS, STAGE_LABELS, SurveyResponseData } from '../types';

export default function SurveyResultView({ response }: { response: SurveyResponseData }) {
  const a: Record<string, any> = response.answers_json || {};
  const rev = a.q1_4_revenue_grid || {};
  const staff = a.q1_5_staff_grid || {};
  const sev = a.q9_severity_grid || {};

  const deptLabel =
    a.q3_3_department === '기타' && a.q3_3_department_other
      ? `기타 (${a.q3_3_department_other})`
      : a.q3_3_department || '-';

  return (
    <div className="space-y-5 text-xs">
      {/* PART 1 */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex items-center justify-between border-b pb-2.5">
          <h2 className="text-sm font-bold text-brand-800 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            PART 1. 응답자 정보 및 기업 일반현황 (Q1~Q3)
          </h2>
          <span className="text-[11px] text-slate-500">
            응답채널: <strong>{response.submitted_channel === 'ONLINE' ? '온라인 직접 응답' : '연구원 대리입력'}</strong> ·{' '}
            {response.submitted_at ? new Date(response.submitted_at).toLocaleString('ko-KR') : ''}
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 p-3 rounded-lg bg-blue-50/40 border border-blue-100">
          <div><span className="text-slate-500">Q1-1. 응답자 성함:</span> <strong>{a.q3_1_name || response.respondent_name || '-'}</strong></div>
          <div><span className="text-slate-500">Q1-2. 직위:</span> <strong>{a.q3_2_position || response.respondent_position || '-'}</strong></div>
          <div><span className="text-slate-500">Q1-3. 회사 전화번호:</span> <strong>{a.q3_4_company_phone || response.respondent_phone || '-'}</strong></div>
          <div><span className="text-slate-500">Q1-4. 휴대폰(사은품용):</span> <strong>{a.q3_5_mobile || '-'}</strong></div>
          <div><span className="text-slate-500">Q1-5. 이메일:</span> <strong>{a.q3_6_email || response.respondent_email || '-'}</strong></div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">Q2-1. 기업명</span><strong className="text-sm text-slate-900">{a.q1_1_company_name || '-'}</strong></div>
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">사업자등록번호 (선택)</span><strong className="font-mono text-slate-800">{a.q1_1_business_reg_no || '-'}</strong></div>
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">Q2-2. 설립연도 / Q3. 기업규모</span><strong>{a.q1_2_founded_year || '-'}년 · {a.q2_company_size || '-'}</strong></div>
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">Q2-3. 본사 소재지</span><strong>{a.q1_3_region || '-'}</strong></div>
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">Q2-4. 부서</span><strong>{deptLabel}</strong></div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border rounded-lg overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 font-bold text-slate-700 border-b">Q2-5. 3개년 매출 현황</div>
            <div className="divide-y">
              {Q1_4_REVENUE_ROWS.map((r) => (
                <div key={r} className="px-3 py-2 flex justify-between">
                  <span className="text-slate-600">{r}</span>
                  <strong className="text-brand-800">{rev[r] || '-'}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="border rounded-lg overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 font-bold text-slate-700 border-b">Q2-6. 인원 현황</div>
            <div className="divide-y">
              {Q1_5_STAFF_ROWS.map((r) => (
                <div key={r} className="px-3 py-2 flex justify-between">
                  <span className="text-slate-600">{r}</span>
                  <strong className="text-brand-800">{staff[r] || '-'}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* PART 2 */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
        <h2 className="text-sm font-bold text-brand-800 border-b pb-2">
          PART 2. 슬립테크 기술·제품 및 사업화 현황 (Q4~Q8)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 rounded-lg bg-blue-50/50 border border-blue-100">
            <span className="text-slate-500 block">Q4. 주력 분야 (1순위)</span>
            <strong className="text-brand-800">{a.q4_primary_category || CATEGORY_LABELS[response.confirmed_category] || '-'}</strong>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border">
            <span className="text-slate-500 block">Q7. 현재 사업화 단계</span>
            <strong>{a.q7_stage || STAGE_LABELS[response.confirmed_stage] || '-'}</strong>
          </div>
        </div>
        <div>
          <span className="text-slate-500 block mb-1">Q5. 추가 해당 분야</span>
          <div className="flex flex-wrap gap-1.5">
            {(a.q5_secondary_categories || []).length > 0
              ? a.q5_secondary_categories.map((v: string) => (
                  <span key={v} className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">{v}</span>
                ))
              : <span className="text-slate-400">-</span>}
          </div>
        </div>
        <div>
          <span className="text-slate-500 block">Q6-1. 주력 제품/서비스명</span>
          <div className="font-bold text-slate-900 mt-0.5">{a.q6_1_product_name || '-'}</div>
        </div>
        <div>
          <span className="text-slate-500 block">Q6-2. 핵심 기술 및 제품·서비스 특징</span>
          <p className="mt-1 p-3 rounded-lg bg-slate-50 border text-slate-700 leading-relaxed whitespace-pre-wrap">
            {a.q6_2_tech_desc || response.core_products_text || '-'}
          </p>
        </div>
        <div>
          <span className="text-slate-500 block mb-1">Q8. 보유 인증·인허가 및 지식재산권</span>
          <div className="flex flex-wrap gap-1.5">
            {(a.q8_certs_ip || []).length > 0
              ? a.q8_certs_ip.map((v: string) => (
                  <span key={v} className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">{v}</span>
                ))
              : <span className="text-slate-400">-</span>}
          </div>
        </div>
      </section>

      {/* PART 3 */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <h2 className="text-sm font-bold text-brand-800 border-b pb-2 flex items-center gap-1.5">
          <ClipboardList className="w-4 h-4 text-rose-600" />
          PART 3. R&D·인증·사업화 애로사항 (Q9~Q12-1)
        </h2>

        <div className="space-y-2">
          <div className="font-semibold text-slate-700">Q9. 분야별 애로사항 심각도 (5점 만점)</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {Q9_SEVERITY_ROWS.map((row) => {
              const rawVal = sev[row] || response.pain_point_scores?.[row] || '-';
              const num = parseInt(String(rawVal), 10) || 0;
              return (
                <div key={row} className="p-2.5 rounded-lg bg-slate-50 border space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-700 font-medium">{row}</span>
                    <strong className={num >= 4 ? 'text-rose-700' : 'text-slate-700'}>{rawVal}</strong>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${num >= 4 ? 'bg-rose-500' : num === 3 ? 'bg-amber-500' : 'bg-blue-500'}`}
                      style={{ width: `${(num / 5) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-slate-500 mb-1">Q10. 가장 시급히 해결이 필요한 애로사항 (최대 2개)</div>
          <div className="flex flex-wrap gap-1.5">
            {(a.q10_urgent_pains || response.pain_points || []).map((v: string) => (
              <span key={v} className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 border border-rose-200 font-semibold">
                {PAIN_POINT_LABELS[v] || v}
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <span className="text-slate-500 block">Q11. 인증·인허가 및 임상·실증 구체적 애로사항</span>
            <p className="mt-1 p-3 rounded-lg bg-slate-50 border text-slate-700">{a.q11_cert_clinical_detail || response.cert_clinical_issues || '-'}</p>
          </div>
          <div>
            <span className="text-slate-500 block">Q12. 최근 3년 정부·지자체 사업 참여: <strong className="text-slate-900">{a.q12_gov_exp || '-'}</strong></span>
            <p className="mt-1 p-3 rounded-lg bg-slate-50 border text-slate-700">{a.q12_1_gov_feedback || response.pain_point_detail || '-'}</p>
          </div>
        </div>
      </section>

      {/* PART 4 + 개인정보 동의 */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <h2 className="text-sm font-bold text-brand-800 border-b pb-2 flex items-center gap-1.5">
          <Globe2 className="w-4 h-4 text-blue-600" />
          PART 4. 해외 진출 및 국제협력·지원 수요 (Q13~Q19)
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">Q13. 해외 진출 경험</span><strong>{a.q13_global_exp || (response.has_global_exp ? '진출 경험 있음' : '계획 없음')}</strong></div>
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200"><span className="text-blue-700 block">Q16. 국제협력 지원사업 참여의향</span><strong className="text-blue-900">{normalizeQ16Label(a.q16_program_interest || response.program_interest)}</strong></div>
          <div className="p-3 rounded-lg bg-slate-50 border"><span className="text-slate-500 block">Q18. 산·학·연·병 협력 수요</span><strong>{a.q18_collab_demand || '-'}</strong></div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <span className="text-slate-500 block mb-1">Q14-1. 현재 진출 국가·지역</span>
            <div className="flex flex-wrap gap-1.5">
              {(a.q14_1_current_regions || []).length > 0
                ? a.q14_1_current_regions.map((r: string) => (
                    <span key={r} className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">{r}</span>
                  ))
                : <span className="text-slate-400">{response.global_exp_detail || '-'}</span>}
            </div>
          </div>
          <div>
            <span className="text-slate-500 block mb-1">Q14-2. 향후 진출 계획 국가·지역</span>
            <div className="flex flex-wrap gap-1.5">
              {(a.q14_2_planned_regions || response.target_regions || []).map((r: string) => (
                <span key={r} className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 font-semibold">{r}</span>
              ))}
            </div>
          </div>
        </div>

        <div>
          <span className="text-slate-500 block mb-1">Q15. 해외 진출·사업화 핵심 수요</span>
          <div className="flex flex-wrap gap-1.5">
            {(a.q15_global_demands || response.global_demands || []).map((d: string) => (
              <span key={d} className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold">{d}</span>
            ))}
          </div>
        </div>

        <div>
          <span className="text-slate-500 block mb-1">Q17. 우선 희망 지원 프로그램</span>
          <div className="flex flex-wrap gap-1.5">
            {(a.q17_preferred_programs || []).length > 0
              ? a.q17_preferred_programs.map((p: string) => (
                  <span key={p} className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-semibold">{p}</span>
                ))
              : <span className="text-slate-400">-</span>}
          </div>
        </div>

        <div>
          <span className="text-slate-500 block">Q19. 국가지원사업 발굴 및 중소기업 지원 기타 의견·건의사항</span>
          <p className="mt-1 p-3 rounded-lg bg-blue-50/50 border border-blue-100 text-slate-800 whitespace-pre-wrap">
            {a.q19_other_opinions || response.needed_supports || '-'}
          </p>
        </div>

        <div className="pt-2 border-t flex items-center justify-between text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            개인정보 수집·이용 동의: <strong className="text-emerald-700">{a.privacy_consent || '동의함'}</strong>
          </span>
        </div>
      </section>
    </div>
  );
}
