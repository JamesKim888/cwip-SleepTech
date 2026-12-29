import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Gift, Moon, ShieldCheck } from 'lucide-react';
import {
  FullSurveyAnswers,
  PRIVACY_CONSENT_DESC,
  Q1_3_REGIONS,
  Q1_4_REVENUE_COLS,
  Q1_4_REVENUE_ROWS,
  Q1_5_STAFF_COLS,
  Q1_5_STAFF_ROWS,
  Q2_SIZES,
  Q3_3_DEPARTMENTS,
  Q4_CATEGORIES,
  Q5_SECONDARY_CATEGORIES,
  Q7_STAGES,
  Q8_CERTS_IP,
  Q9_SEVERITY_COLS,
  Q9_SEVERITY_ROWS,
  Q10_URGENT_PAINS,
  Q12_GOV_EXP,
  Q13_GLOBAL_EXP,
  Q14_1_CURRENT_REGIONS,
  Q14_2_PLANNED_REGIONS,
  Q15_GLOBAL_DEMANDS,
  Q16_PROGRAM_INTEREST,
  Q17_PREFERRED_PROGRAMS,
  Q18_COLLAB_DEMAND,
  SURVEY_INTRO_PARAGRAPHS,
  SURVEY_TITLE,
} from '../data/surveyFormSchema';

const COMPANY_PHONE_REGEX = /^(02-\d{3,4}-\d{4}|0\d{2}-\d{3,4}-\d{4}|1[568]\d{2}-\d{4})$/;
const MOBILE_PHONE_REGEX = /^(010-\d{4}-\d{4}|01[16789]-\d{3,4}-\d{4})$/;

function formatCompanyPhone(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (!d) return '';
  // 대표번호 (15xx, 16xx, 18xx): 4-4 (최대 8자리)
  if (/^1[568]/.test(d)) {
    const s = d.slice(0, 8);
    return s.length <= 4 ? s : `${s.slice(0, 4)}-${s.slice(4)}`;
  }
  // 서울(02): 2-3-4 또는 2-4-4 (최대 10자리)
  if (d.startsWith('02')) {
    const s = d.slice(0, 10);
    if (s.length <= 2) return s;
    if (s.length <= 5) return `${s.slice(0, 2)}-${s.slice(2)}`;
    if (s.length <= 9) return `${s.slice(0, 2)}-${s.slice(2, 5)}-${s.slice(5)}`;
    return `${s.slice(0, 2)}-${s.slice(2, 6)}-${s.slice(6)}`;
  }
  // 지역번호(031~064)·인터넷전화(070)·휴대폰(010): 3-3-4 또는 3-4-4 (최대 11자리)
  const s = d.slice(0, 11);
  if (s.length <= 3) return s;
  if (s.length <= 6) return `${s.slice(0, 3)}-${s.slice(3)}`;
  if (s.length <= 10) return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}`;
  return `${s.slice(0, 3)}-${s.slice(3, 7)}-${s.slice(7)}`;
}

function formatMobilePhone(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 11);
  if (!d) return '';
  if (d.length <= 3) return d;
  if (d.startsWith('010')) {
    if (d.length <= 7) return `${d.slice(0, 3)}-${d.slice(3)}`;
    return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  }
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

const STEPS = [
  { id: 0, short: '조사 안내', title: SURVEY_TITLE },
  { id: 1, short: 'PART 1 (Q1~Q3)', title: 'PART 1. 기업 일반현황 및 응답자 정보 (Q1~Q3)' },
  { id: 2, short: 'PART 2 (Q4~Q8)', title: 'PART 2. 슬립테크 기술·제품 및 사업화 현황 (Q4~Q8)' },
  { id: 3, short: 'PART 3 (Q9~Q12-1)', title: 'PART 3. R&D·인증·사업화 애로사항 (Q9~Q12-1)' },
  { id: 4, short: 'PART 4 (Q13~Q19)', title: 'PART 4. 해외 진출 및 국제협력·지원 수요 (Q13~Q19)' },
  { id: 5, short: '동의 및 제출', title: '개인정보 수집·이용 동의' },
];

interface Props {
  initialAnswers: FullSurveyAnswers;
  companySuggestions?: { id: number; name: string; region_sido: string }[];
  lockCompanyName?: boolean;
  isProxyMode?: boolean;
  onSubmit: (answers: FullSurveyAnswers) => Promise<void>;
}

export default function SleepTechSurveyForm({
  initialAnswers,
  companySuggestions = [],
  lockCompanyName = false,
  isProxyMode = false,
  onSubmit,
}: Props) {
  const [step, setStep] = useState(isProxyMode ? 1 : 0);
  const [ans, setAns] = useState<FullSurveyAnswers>(() => ({
    ...initialAnswers,
    q3_4_company_phone: initialAnswers.q3_4_company_phone
      ? formatCompanyPhone(initialAnswers.q3_4_company_phone)
      : '',
    q3_5_mobile: initialAnswers.q3_5_mobile
      ? formatMobilePhone(initialAnswers.q3_5_mobile)
      : '',
  }));
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const sortedCompanySuggestions = useMemo(() => {
    const rank = (name: string) => {
      const ch = name.trim().charAt(0);
      if (ch >= '\uac00' && ch <= '\ud7a3') return 0; // 한글 가나다순 우선
      if (/[a-zA-Z]/.test(ch)) return 1; // 영문
      return 2; // 숫자/기타
    };
    return [...companySuggestions].sort((a, b) => {
      const diff = rank(a.name) - rank(b.name);
      if (diff !== 0) return diff;
      return a.name.localeCompare(b.name, 'ko-KR', { sensitivity: 'base' });
    });
  }, [companySuggestions]);

  const setField = <K extends keyof FullSurveyAnswers>(key: K, val: FullSurveyAnswers[K]) => {
    setAns((prev) => ({ ...prev, [key]: val }));
    if (err) setErr('');
  };

  const toggleMulti = (
    key:
      | 'q5_secondary_categories'
      | 'q8_certs_ip'
      | 'q10_urgent_pains'
      | 'q14_1_current_regions'
      | 'q14_2_planned_regions'
      | 'q15_global_demands'
      | 'q17_preferred_programs',
    val: string,
    maxLimit?: number
  ) => {
    setAns((prev) => {
      const curr = prev[key] || [];
      if (curr.includes(val)) {
        return { ...prev, [key]: curr.filter((x) => x !== val) };
      }
      if (maxLimit && curr.length >= maxLimit) {
        setErr(`최대 ${maxLimit}개까지만 선택할 수 있습니다.`);
        return prev;
      }
      return { ...prev, [key]: [...curr, val] };
    });
  };

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (!ans.q3_1_name.trim()) return 'Q1-1. 응답자 성함을 입력해 주세요.';
      if (!ans.q3_2_position.trim()) return 'Q1-2. 직위를 입력해 주세요.';
      if (!ans.q3_4_company_phone.trim()) return 'Q1-3. 회사 전화번호를 입력해 주세요.';
      if (!COMPANY_PHONE_REGEX.test(ans.q3_4_company_phone.trim())) {
        return 'Q1-3. 회사 전화번호 형식을 맞춰 입력해 주세요. (예: 02-000-0000, 055-000-0000, 1577-0000)';
      }
      if (!ans.q3_5_mobile.trim()) return 'Q1-4. 개인 휴대폰 번호를 입력해 주세요.';
      if (!MOBILE_PHONE_REGEX.test(ans.q3_5_mobile.trim())) {
        return 'Q1-4. 개인 휴대폰 번호를 010-0000-0000 형식으로 정확히 입력해 주세요.';
      }
      if (!ans.q3_6_email.trim()) return 'Q1-5. 이메일 주소를 입력해 주세요.';
      if (!ans.q1_1_company_name.trim()) return 'Q2-1. 기업명을 입력해 주세요.';
      if (!ans.q1_2_founded_year.trim()) return 'Q2-2. 설립연도를 입력해 주세요.';
      if (!ans.q1_3_region) return 'Q2-3. 본사 소재지(시/도)를 선택해 주세요.';
      if (!ans.q3_3_department) return 'Q2-4. 부서를 선택해 주세요.';
      if (ans.q3_3_department === '기타' && !ans.q3_3_department_other.trim()) {
        return 'Q2-4. 기타 부서명을 입력해 주세요.';
      }
      for (const r of Q1_4_REVENUE_ROWS) {
        if (!ans.q1_4_revenue_grid[r]) return `Q2-5. '${r}' 매출 구간을 선택해 주세요.`;
      }
      for (const r of Q1_5_STAFF_ROWS) {
        if (!ans.q1_5_staff_grid[r]) return `Q2-6. '${r}' 구간을 선택해 주세요.`;
      }
      if (!ans.q2_company_size) return 'Q3. 기업 규모를 선택해 주세요.';
    }
    if (s === 2) {
      if (!ans.q4_primary_category) return 'Q4. 주력 분야(1순위)를 선택해 주세요.';
      if (!ans.q5_secondary_categories.length) return 'Q5. 추가 해당 분야를 1개 이상 선택해 주세요.';
      if (!ans.q6_1_product_name.trim()) return 'Q6-1. 주력 제품/서비스명을 입력해 주세요.';
      if (!ans.q6_2_tech_desc.trim()) return 'Q6-2. 핵심 기술 및 제품·서비스 특징을 입력해 주세요.';
      if (!ans.q7_stage) return 'Q7. 현재 사업화 단계를 선택해 주세요.';
      if (!ans.q8_certs_ip.length) return 'Q8. 보유 중인 인증·인허가 및 지식재산권 현황을 선택해 주세요.';
    }
    if (s === 3) {
      for (const r of Q9_SEVERITY_ROWS) {
        if (!ans.q9_severity_grid[r]) return `Q9. '${r}' 항목의 심각도를 선택해 주세요.`;
      }
      if (!ans.q10_urgent_pains.length) return 'Q10. 가장 시급한 애로사항을 1~2개 선택해 주세요.';
      if (!ans.q11_cert_clinical_detail.trim()) return 'Q11. 구체적 애로사항을 입력해 주세요. (없으면 "없음")';
      if (!ans.q12_gov_exp) return 'Q12. 정부·지자체 R&D 또는 기업지원사업 참여 경험을 선택해 주세요.';
      if (!ans.q12_1_gov_feedback.trim()) return 'Q12-1. 개선 항목 또는 건의사항을 입력해 주세요. (없으면 "없음")';
    }
    if (s === 4) {
      if (!ans.q13_global_exp) return 'Q13. 해외 시장 진출 경험 여부를 선택해 주세요.';
      if (!ans.q14_1_current_regions.length) return 'Q14-1. 현재 진출한 국가·지역을 선택해 주세요.';
      if (!ans.q14_2_planned_regions.length) return 'Q14-2. 향후 진출 계획 국가·지역을 선택해 주세요.';
      if (!ans.q15_global_demands.length) return 'Q15. 해외 진출 핵심 수요를 선택해 주세요.';
      if (!ans.q16_program_interest) return 'Q16. 국제협력·해외실증 지원사업 참여 의향을 선택해 주세요.';
      if (!ans.q17_preferred_programs.length) return 'Q17. 우선 희망 지원 프로그램을 선택해 주세요.';
      if (!ans.q18_collab_demand) return 'Q18. 산·학·연·병 협력 및 기술 매칭 수요를 선택해 주세요.';
      if (!ans.q19_other_opinions.trim()) return 'Q19. 기타 의견·건의사항을 입력해 주세요. (없으면 "없음")';
    }
    if (s === 5) {
      if (!ans.privacy_consent) return '개인정보 수집 및 이용 동의 여부를 선택해 주세요.';
    }
    return null;
  };

  const handleNext = () => {
    const v = validateStep(step);
    if (v) {
      setErr(v);
      return;
    }
    setErr('');
    setStep((prev) => Math.min(5, prev + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validateStep(step);
    if (v) {
      setErr(v);
      return;
    }
    setSubmitting(true);
    setErr('');
    try {
      await onSubmit(ans);
    } catch (ex: any) {
      setErr(ex?.response?.data?.detail || '설문 제출 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 상단 진행 스텝 바 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-brand-800">{STEPS[step].title}</span>
          <span className="text-slate-500 font-semibold">{step + 1} / 6 단계</span>
        </div>
        <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-blue-600 transition-all duration-300"
            style={{ width: `${((step + 1) / 6) * 100}%` }}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STEPS.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                if (isProxyMode || st.id <= step) {
                  setErr('');
                  setStep(st.id);
                }
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                step === st.id
                  ? 'bg-brand-700 text-white'
                  : st.id < step || isProxyMode
                  ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }`}
            >
              {st.id + 1}. {st.short}
            </button>
          ))}
        </div>
      </div>

      {err && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          {err}
        </div>
      )}

      <form onSubmit={handleFinalSubmit} className="space-y-5">
        {/* STEP 0: 조사 안내 */}
        {step === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="bg-gradient-to-r from-brand-800 to-blue-700 text-white px-7 py-6">
              <div className="inline-flex items-center gap-1.5 text-xs text-blue-200 font-semibold mb-1.5">
                <Moon className="w-4 h-4" /> 창원산업진흥원 · 서울대학교병원 · 삼성병원 공동 설문조사
              </div>
              <h1 className="text-xl font-bold">{SURVEY_TITLE}</h1>
            </div>
            <div className="p-7 space-y-4 text-sm text-slate-700 leading-relaxed">
              {SURVEY_INTRO_PARAGRAPHS.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <Gift className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong>사은품 안내:</strong> 설문 완료 후 입력하신 개인 휴대폰 번호로 모바일 상품권(사은품)이 발송됩니다.
                </div>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                <div><strong>■ 주관기관:</strong> 창원산업진흥원</div>
                <div><strong>■ 수행기관:</strong> ESG경영연구원 (문의: 010-3840-4889)</div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 1: PART 1 (Q1 응답자 정보 -> Q2 기업 일반현황 -> Q3 기업 규모) */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="bg-brand-800 text-white rounded-xl px-6 py-4">
              <h2 className="text-base font-bold">PART 1. 응답자 정보 및 기업 일반현황 (Q1~Q3)</h2>
              <p className="text-xs text-blue-200 mt-0.5">설문 응답 담당자 정보 및 귀사의 기본 현황을 입력해 주세요. (모든 항목 필수)</p>
            </div>

            {/* Q1 응답자 정보 (Q1-1~Q1-6, 부서는 Q1-6 마지막 위치) */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="font-bold text-slate-800">Q1-1. 응답자 성함 <span className="text-rose-500">*</span></label>
                  <input value={ans.q3_1_name} onChange={(e) => setField('q3_1_name', e.target.value)} className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label className="font-bold text-slate-800">Q1-2. 직위 <span className="text-rose-500">*</span></label>
                  <input value={ans.q3_2_position} onChange={(e) => setField('q3_2_position', e.target.value)} placeholder="예: 대표이사, 팀장, 연구소장" className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="font-bold text-slate-800">Q1-3. 회사 전화번호 <span className="text-rose-500">*</span></label>
                  <div className="text-[11px] text-slate-400">예: 02-000-0000 또는 055-000-0000 (숫자만 입력 시 자동 하이픈)</div>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={13}
                    placeholder="02-000-0000"
                    value={ans.q3_4_company_phone}
                    onChange={(e) => setField('q3_4_company_phone', formatCompanyPhone(e.target.value))}
                    className={`w-full mt-1 px-3 py-2 border rounded-lg font-mono ${
                      ans.q3_4_company_phone
                        ? COMPANY_PHONE_REGEX.test(ans.q3_4_company_phone)
                          ? 'border-emerald-400 bg-emerald-50/30'
                          : 'border-amber-400 bg-amber-50/30'
                        : ''
                    }`}
                  />
                  {ans.q3_4_company_phone && !COMPANY_PHONE_REGEX.test(ans.q3_4_company_phone) && (
                    <div className="text-[11px] text-amber-700 mt-1">
                      형식: 02-000-0000 / 055-000-0000 / 055-0000-0000
                    </div>
                  )}
                </div>
                <div>
                  <label className="font-bold text-slate-800">Q1-4. 개인 휴대폰 번호 (사은품 발송용) <span className="text-rose-500">*</span></label>
                  <div className="text-[11px] text-slate-400">예: 010-0000-0000 (숫자 11자리 자동 하이픈)</div>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={13}
                    placeholder="010-0000-0000"
                    value={ans.q3_5_mobile}
                    onChange={(e) => setField('q3_5_mobile', formatMobilePhone(e.target.value))}
                    className={`w-full mt-1 px-3 py-2 border rounded-lg font-mono ${
                      ans.q3_5_mobile
                        ? MOBILE_PHONE_REGEX.test(ans.q3_5_mobile)
                          ? 'border-emerald-400 bg-emerald-50/30'
                          : 'border-amber-400 bg-amber-50/30'
                        : ''
                    }`}
                  />
                  {ans.q3_5_mobile && !MOBILE_PHONE_REGEX.test(ans.q3_5_mobile) && (
                    <div className="text-[11px] text-amber-700 mt-1">
                      010-0000-0000 형식으로 11자리를 입력해 주세요.
                    </div>
                  )}
                </div>
                <div>
                  <label className="font-bold text-slate-800">Q1-5. 이메일 주소 <span className="text-rose-500">*</span></label>
                  <div className="text-[11px] text-slate-400">공식 회사 또는 담당자 이메일</div>
                  <input type="email" value={ans.q3_6_email} onChange={(e) => setField('q3_6_email', e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg" />
                </div>
              </div>
            </div>

            {/* Q2 기업 일반현황 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="font-bold text-slate-800">Q2-1. 기업명 <span className="text-rose-500">*</span></label>
                <input
                  list="company-name-datalist"
                  autoComplete="off"
                  readOnly={lockCompanyName}
                  value={ans.q1_1_company_name}
                  onChange={(e) => setField('q1_1_company_name', e.target.value)}
                  placeholder="예: 세라젬"
                  className={`w-full mt-1.5 px-3 py-2 border rounded-lg ${lockCompanyName ? 'bg-slate-100 text-slate-600' : ''}`}
                />
                {sortedCompanySuggestions.length > 0 && (
                  <datalist id="company-name-datalist">
                    {sortedCompanySuggestions.map((c) => (
                      <option key={c.id} value={c.name} />
                    ))}
                  </datalist>
                )}
              </div>
              <div>
                <label className="font-bold text-slate-800">Q2-2. 설립연도 (예: 2020) <span className="text-rose-500">*</span></label>
                <input
                  value={ans.q1_2_founded_year}
                  onChange={(e) => setField('q1_2_founded_year', e.target.value)}
                  placeholder="예: 2020"
                  className="w-full mt-1.5 px-3 py-2 border rounded-lg"
                />
              </div>
              <div>
                <label className="font-bold text-slate-800">Q2-3. 본사 소재지 (시/도 선택) <span className="text-rose-500">*</span></label>
                <select
                  value={ans.q1_3_region}
                  onChange={(e) => setField('q1_3_region', e.target.value)}
                  className="w-full mt-1.5 px-3 py-2 border rounded-lg bg-white"
                >
                  <option value="">선택</option>
                  {Q1_3_REGIONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Q2-4 부서 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5 text-xs">
              <div className="font-bold text-slate-800">Q2-4. 부서 <span className="text-rose-500">*</span></div>
              <div className="flex flex-wrap items-center gap-2">
                {Q3_3_DEPARTMENTS.map((opt) => (
                  <label
                    key={opt}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer ${
                      ans.q3_3_department === opt
                        ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="q3_3_dept"
                      checked={ans.q3_3_department === opt}
                      onChange={() => setField('q3_3_department', opt)}
                      className="accent-blue-600"
                    />
                    {opt}
                  </label>
                ))}
                {ans.q3_3_department === '기타' && (
                  <input
                    value={ans.q3_3_department_other}
                    onChange={(e) => setField('q3_3_department_other', e.target.value)}
                    placeholder="기타 부서명 직접 입력"
                    className="px-3 py-2 border border-blue-300 rounded-lg min-w-[200px]"
                  />
                )}
              </div>
            </div>

            {/* Q2-5 3개년 매출 현황 그리드 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div>
                <div className="text-xs font-bold text-slate-800">Q2-5. 3개년 매출 현황 (2026년 12월 기준) <span className="text-rose-500">*</span></div>
                <div className="text-[11px] text-slate-500">연도별 해당 매출 구간을 선택해 주세요.</div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-[11px] text-center border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y text-slate-600">
                      <th className="p-2 text-left w-40">구분</th>
                      {Q1_4_REVENUE_COLS.map((col) => (
                        <th key={col} className="p-2 whitespace-nowrap">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {Q1_4_REVENUE_ROWS.map((row) => (
                      <tr key={row} className="hover:bg-blue-50/40">
                        <td className="p-2.5 text-left font-semibold text-slate-700 whitespace-nowrap">{row}</td>
                        {Q1_4_REVENUE_COLS.map((col) => (
                          <td key={col} className="p-2">
                            <input
                              type="radio"
                              name={`q1_4_${row}`}
                              checked={ans.q1_4_revenue_grid[row] === col}
                              onChange={() =>
                                setField('q1_4_revenue_grid', { ...ans.q1_4_revenue_grid, [row]: col })
                              }
                              className="w-4 h-4 accent-blue-600 cursor-pointer"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Q2-6 인원 현황 그리드 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div>
                <div className="text-xs font-bold text-slate-800">Q2-6. 인원 현황 (2026년 12월 기준) <span className="text-rose-500">*</span></div>
                <div className="text-[11px] text-slate-500">총 인원 및 슬립테크 종사 인원 구간을 선택해 주세요.</div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-[11px] text-center border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y text-slate-600">
                      <th className="p-2 text-left w-40">구분</th>
                      {Q1_5_STAFF_COLS.map((col) => (
                        <th key={col} className="p-2 whitespace-nowrap">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {Q1_5_STAFF_ROWS.map((row) => (
                      <tr key={row} className="hover:bg-blue-50/40">
                        <td className="p-2.5 text-left font-semibold text-slate-700 whitespace-nowrap">{row}</td>
                        {Q1_5_STAFF_COLS.map((col) => (
                          <td key={col} className="p-2">
                            <input
                              type="radio"
                              name={`q1_5_${row}`}
                              checked={ans.q1_5_staff_grid[row] === col}
                              onChange={() =>
                                setField('q1_5_staff_grid', { ...ans.q1_5_staff_grid, [row]: col })
                              }
                              className="w-4 h-4 accent-blue-600 cursor-pointer"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Q3 기업 규모 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5 text-xs">
              <div className="font-bold text-slate-800">Q3. 기업 규모 <span className="text-rose-500">*</span></div>
              <div className="flex flex-wrap gap-2">
                {Q2_SIZES.map((opt) => (
                  <label
                    key={opt}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border cursor-pointer ${
                      ans.q2_company_size === opt
                        ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="q2_size"
                      checked={ans.q2_company_size === opt}
                      onChange={() => setField('q2_company_size', opt)}
                      className="accent-blue-600"
                    />
                    {opt}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: PART 2 (Q4~Q8) */}
        {step === 2 && (
          <div className="space-y-4 text-xs">
            <div className="bg-brand-800 text-white rounded-xl px-6 py-4">
              <h2 className="text-base font-bold">PART 2. 슬립테크 기술·제품 및 사업화 현황 (Q4~Q8)</h2>
              <p className="text-xs text-blue-200 mt-0.5">귀사의 주력 분야와 핵심 기술, 인증·인허가 및 지식재산권 현황을 선택·기재해 주세요.</p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q4. 슬립테크 5대 분류 중 귀사의 주력 분야 (1순위) <span className="text-rose-500">*</span></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Q4_CATEGORIES.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2.5 p-3 rounded-lg border cursor-pointer ${ans.q4_primary_category === opt ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="radio" name="q4_cat" checked={ans.q4_primary_category === opt} onChange={() => setField('q4_primary_category', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q5. 추가 해당 분야 (복수 선택 가능) <span className="text-rose-500">*</span></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Q5_SECONDARY_CATEGORIES.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2.5 p-3 rounded-lg border cursor-pointer ${ans.q5_secondary_categories.includes(opt) ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={ans.q5_secondary_categories.includes(opt)} onChange={() => toggleMulti('q5_secondary_categories', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div>
                <label className="font-bold text-slate-800">Q6-1. 주력 제품/서비스명 <span className="text-rose-500">*</span></label>
                <div className="text-[11px] text-slate-500">슬립테크 관련 대표 제품 또는 서비스명을 입력해 주세요.</div>
                <input value={ans.q6_1_product_name} onChange={(e) => setField('q6_1_product_name', e.target.value)} className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-bold text-slate-800">Q6-2. 핵심 기술 및 제품·서비스 특징 설명 <span className="text-rose-500">*</span></label>
                <div className="text-[11px] text-slate-500">적용된 핵심 기술, 차별성, 주요 기능 등을 자세히 작성해 주세요.</div>
                <textarea rows={4} value={ans.q6_2_tech_desc} onChange={(e) => setField('q6_2_tech_desc', e.target.value)} className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q7. 주력 제품·서비스의 현재 사업화 단계 <span className="text-rose-500">*</span></div>
              <div className="space-y-2">
                {Q7_STAGES.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2.5 p-3 rounded-lg border cursor-pointer ${ans.q7_stage === opt ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="radio" name="q7_stage" checked={ans.q7_stage === opt} onChange={() => setField('q7_stage', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q8. 보유 중인 인증·인허가 및 지식재산권 현황 (복수 선택 가능) <span className="text-rose-500">*</span></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Q8_CERTS_IP.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2.5 p-3 rounded-lg border cursor-pointer ${ans.q8_certs_ip.includes(opt) ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={ans.q8_certs_ip.includes(opt)} onChange={() => toggleMulti('q8_certs_ip', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: PART 3 (Q9~Q12-1) */}
        {step === 3 && (
          <div className="space-y-4 text-xs">
            <div className="bg-brand-800 text-white rounded-xl px-6 py-4">
              <h2 className="text-base font-bold">PART 3. R&D·인증·사업화 애로사항 (Q9~Q12-1)</h2>
              <p className="text-xs text-blue-200 mt-0.5">제품 개발부터 임상·실증, 인증, 사업화 과정에서 겪는 어려움을 평가해 주세요.</p>
            </div>

            {/* Q9 심각도 6x5 그리드 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="font-bold text-slate-800">Q9. 분야별 애로사항 심각도 (1점: 매우 낮음 ~ 5점: 매우 높음) <span className="text-rose-500">*</span></div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-[11px] text-center border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y text-slate-600">
                      <th className="p-2.5 text-left">애로사항 분야</th>
                      {Q9_SEVERITY_COLS.map((col) => (
                        <th key={col} className="p-2 whitespace-nowrap">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {Q9_SEVERITY_ROWS.map((row) => (
                      <tr key={row} className="hover:bg-blue-50/40">
                        <td className="p-2.5 text-left font-semibold text-slate-700">{row}</td>
                        {Q9_SEVERITY_COLS.map((col) => (
                          <td key={col} className="p-2">
                            <input
                              type="radio"
                              name={`q9_${row}`}
                              checked={ans.q9_severity_grid[row] === col}
                              onChange={() =>
                                setField('q9_severity_grid', { ...ans.q9_severity_grid, [row]: col })
                              }
                              className="w-4 h-4 accent-blue-600 cursor-pointer"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Q10 최대 2개 */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">Q10. 가장 시급히 해결이 필요한 애로사항 (최대 2개 선택) <span className="text-rose-500">*</span></span>
                <span className="text-[11px] font-semibold text-blue-700">{ans.q10_urgent_pains.length} / 2 선택됨</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Q10_URGENT_PAINS.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2.5 p-3 rounded-lg border cursor-pointer ${ans.q10_urgent_pains.includes(opt) ? 'bg-rose-50 border-rose-400 text-rose-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={ans.q10_urgent_pains.includes(opt)} onChange={() => toggleMulti('q10_urgent_pains', opt, 2)} className="accent-rose-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div>
                <label className="font-bold text-slate-800">Q11. 인증·인허가 및 임상·실증 과정에서의 구체적 애로사항 <span className="text-rose-500">*</span></label>
                <div className="text-[11px] text-slate-500">해당 사항이 없는 경우 "없음"으로 입력해 주세요.</div>
                <textarea rows={3} value={ans.q11_cert_clinical_detail} onChange={(e) => setField('q11_cert_clinical_detail', e.target.value)} className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <div className="font-bold text-slate-800 mb-2">Q12. 최근 3년 내(2024~2026년) 정부·지자체 R&D 또는 기업지원사업 참여 경험 <span className="text-rose-500">*</span></div>
                <div className="flex flex-wrap gap-2">
                  {Q12_GOV_EXP.map((opt) => (
                    <label key={opt} className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer ${ans.q12_gov_exp === opt ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                      <input type="radio" name="q12_gov" checked={ans.q12_gov_exp === opt} onChange={() => setField('q12_gov_exp', opt)} className="accent-blue-600" />
                      {opt}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className="font-bold text-slate-800">Q12-1. 개선이 필요했던 지원 항목이나 추가 건의사항 <span className="text-rose-500">*</span></label>
                <div className="text-[11px] text-slate-500">참여 경험이 없거나 특별한 의견이 없는 경우 "없음"으로 입력해 주세요.</div>
                <textarea rows={3} value={ans.q12_1_gov_feedback} onChange={(e) => setField('q12_1_gov_feedback', e.target.value)} className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: PART 4 (Q13~Q19) */}
        {step === 4 && (
          <div className="space-y-4 text-xs">
            <div className="bg-brand-800 text-white rounded-xl px-6 py-4">
              <h2 className="text-base font-bold">PART 4. 해외 진출 및 국제협력·지원 수요 (Q13~Q19)</h2>
              <p className="text-xs text-blue-200 mt-0.5">해외 진출 계획 및 국가지원사업·해외실증 수요를 응답해 주세요.</p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q13. 현재 해외 시장 진출(수출·현지실증·MOU 등) 경험 여부 <span className="text-rose-500">*</span></div>
              <div className="flex flex-wrap gap-2">
                {Q13_GLOBAL_EXP.map((opt) => (
                  <label key={opt} className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer ${ans.q13_global_exp === opt ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="radio" name="q13_global" checked={ans.q13_global_exp === opt} onChange={() => setField('q13_global_exp', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div>
                <div className="font-bold text-slate-800 mb-2">Q14-1. 현재 진출한 국가·지역 (복수 선택 가능) <span className="text-rose-500">*</span></div>
                <div className="flex flex-wrap gap-2">
                  {Q14_1_CURRENT_REGIONS.map((opt) => (
                    <label key={opt} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border cursor-pointer ${ans.q14_1_current_regions.includes(opt) ? 'bg-emerald-50 border-emerald-500 text-emerald-800 font-semibold' : 'hover:bg-slate-50'}`}>
                      <input type="checkbox" checked={ans.q14_1_current_regions.includes(opt)} onChange={() => toggleMulti('q14_1_current_regions', opt)} className="accent-emerald-600" />
                      {opt}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="font-bold text-slate-800 mb-2">Q14-2. 향후 진출 계획이 있는 국가·지역 (복수 선택 가능) <span className="text-rose-500">*</span></div>
                <div className="flex flex-wrap gap-2">
                  {Q14_2_PLANNED_REGIONS.map((opt) => (
                    <label key={opt} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border cursor-pointer ${ans.q14_2_planned_regions.includes(opt) ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                      <input type="checkbox" checked={ans.q14_2_planned_regions.includes(opt)} onChange={() => toggleMulti('q14_2_planned_regions', opt)} className="accent-blue-600" />
                      {opt}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q15. 해외 진출 및 사업화 관련 핵심 수요 파악 (복수 선택 가능) <span className="text-rose-500">*</span></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Q15_GLOBAL_DEMANDS.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer ${ans.q15_global_demands.includes(opt) ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={ans.q15_global_demands.includes(opt)} onChange={() => toggleMulti('q15_global_demands', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q16. AI 기반 슬립테크 국제협력·해외실증 지원사업 참여 의향 <span className="text-rose-500">*</span></div>
              <div className="flex flex-wrap gap-2">
                {Q16_PROGRAM_INTEREST.map((opt) => (
                  <label key={opt} className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border cursor-pointer ${ans.q16_program_interest === opt ? 'bg-brand-700 border-brand-700 text-white font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="radio" name="q16_interest" checked={ans.q16_program_interest === opt} onChange={() => setField('q16_program_interest', opt)} className="accent-blue-400" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <div className="font-bold text-slate-800">Q17. 우선적으로 희망하는 지원 프로그램 (복수 선택 가능) <span className="text-rose-500">*</span></div>
              <div className="space-y-2">
                {Q17_PREFERRED_PROGRAMS.map((opt) => (
                  <label key={opt} className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer ${ans.q17_preferred_programs.includes(opt) ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={ans.q17_preferred_programs.includes(opt)} onChange={() => toggleMulti('q17_preferred_programs', opt)} className="accent-blue-600" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div>
                <div className="font-bold text-slate-800 mb-2">Q18. 산·학·연·병 협력 및 기술 매칭 수요 <span className="text-rose-500">*</span></div>
                <div className="space-y-2">
                  {Q18_COLLAB_DEMAND.map((opt) => (
                    <label key={opt} className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer ${ans.q18_collab_demand === opt ? 'bg-blue-50 border-blue-500 text-blue-800 font-semibold' : 'hover:bg-slate-50'}`}>
                      <input type="radio" name="q18_collab" checked={ans.q18_collab_demand === opt} onChange={() => setField('q18_collab_demand', opt)} className="accent-blue-600" />
                      {opt}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className="font-bold text-slate-800">Q19. 국가지원사업 발굴 및 중소기업 지원을 위한 기타 의견·건의사항 <span className="text-rose-500">*</span></label>
                <div className="text-[11px] text-slate-500">특별한 의견이 없는 경우 "없음"으로 입력해 주세요.</div>
                <textarea rows={3} value={ans.q19_other_opinions} onChange={(e) => setField('q19_other_opinions', e.target.value)} className="w-full mt-1.5 px-3 py-2 border rounded-lg" />
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: 개인정보 수집·이용 동의 */}
        {step === 5 && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="bg-brand-800 text-white px-6 py-4 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-300" />
              <h2 className="text-base font-bold">개인정보 수집·이용 동의</h2>
            </div>
            <div className="p-6 space-y-5 text-xs">
              <p className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 leading-relaxed">
                {PRIVACY_CONSENT_DESC}
              </p>
              <div className="space-y-2">
                <div className="font-bold text-slate-800 text-sm">
                  개인정보 수집 및 이용에 동의하십니까? <span className="text-rose-500">*</span>
                </div>
                <div className="flex gap-3">
                  {['동의함', '동의하지 않음'].map((opt) => (
                    <label
                      key={opt}
                      className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl border cursor-pointer font-semibold ${
                        ans.privacy_consent === opt
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="privacy_consent"
                        checked={ans.privacy_consent === opt}
                        onChange={() => setField('privacy_consent', opt)}
                        className="accent-emerald-600"
                      />
                      {opt}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 하단 이전/다음/제출 버튼 */}
        <div className="flex items-center justify-between pt-2">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => {
                setErr('');
                setStep((s) => Math.max(0, s - 1));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-semibold"
            >
              <ArrowLeft className="w-4 h-4" /> 이전 단계
            </button>
          ) : (
            <div />
          )}

          {step < 5 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-sm"
            >
              {step === 0 ? '설문 시작하기' : '다음 단계'} <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-7 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? '제출 중...' : isProxyMode ? '설문결과 저장 및 기업DB 반영' : '설문조사 최종 제출'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
