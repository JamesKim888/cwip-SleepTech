import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Gift } from 'lucide-react';
import { api } from '../api/client';
import SleepTechSurveyForm from '../components/SleepTechSurveyForm';
import {
  createEmptyAnswers,
  FullSurveyAnswers,
  normalizeRegionToFullName,
  SURVEY_TITLE,
} from '../data/surveyFormSchema';
import { CATEGORY_LABELS } from '../types';

export default function PublicSurveyPage() {
  const { token } = useParams();
  const isOpenMode = !token;

  // 다층 봇 방어: 마운트 시각 측정(초고속 제출 차단) + Honeypot 숨김 필드
  const mountedAtRef = useRef<number>(Date.now());
  const [hpWebsite, setHpWebsite] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submittedCompany, setSubmittedCompany] = useState('');
  const [initialAnswers, setInitialAnswers] = useState<FullSurveyAnswers>(createEmptyAnswers());
  const [companySuggestions, setCompanySuggestions] = useState<
    { id: number; name: string; region_sido: string }[]
  >([]);

  useEffect(() => {
    mountedAtRef.current = Date.now();
    if (isOpenMode) {
      api
        .get('/api/public/survey-companies')
        .then((res) => setCompanySuggestions(res.data))
        .catch(() => {})
        .finally(() => setLoading(false));
      return;
    }

    api
      .get(`/api/public/survey/${token}`)
      .then((res) => {
        const d = res.data;
        const existingAns = d.existing_response?.answers_json;
        if (existingAns && Object.keys(existingAns).length > 0) {
          setInitialAnswers(createEmptyAnswers(existingAns));
        } else {
          setInitialAnswers(
            createEmptyAnswers({
              q1_1_company_name: d.company_name || '',
              q1_1_business_reg_no: d.company_business_reg_no || '',
              q1_2_founded_year: d.company_founded_year ? String(d.company_founded_year) : '',
              q1_3_region: normalizeRegionToFullName(d.company_region || ''),
              q3_4_company_phone: d.company_phone || '',
              q3_6_email: d.company_email || '',
              q4_primary_category: CATEGORY_LABELS[d.company_category] || '',
              q6_1_product_name: (d.company_products || '').slice(0, 80),
              q6_2_tech_desc: d.company_core_tech || '',
            })
          );
        }
      })
      .catch(() => setError('유효하지 않거나 만료된 설문 링크입니다.'))
      .finally(() => setLoading(false));
  }, [token, isOpenMode]);

  const handleSubmit = async (answers: FullSurveyAnswers) => {
    const elapsedMs = Math.max(0, Date.now() - mountedAtRef.current);
    const payload = {
      respondent_name: answers.q3_1_name,
      respondent_position: answers.q3_2_position,
      respondent_phone: answers.q3_4_company_phone,
      respondent_email: answers.q3_6_email,
      answers_json: answers,
      sleeptech_activity_confirmed: true,
      hp_website: hpWebsite,
      form_elapsed_ms: elapsedMs,
    };

    if (isOpenMode) {
      await api.post('/api/public/survey-open', payload);
    } else {
      await api.post(`/api/public/survey/${token}`, payload);
    }
    setSubmittedCompany(answers.q1_1_company_name);
  };

  if (error) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow-md p-8 max-w-md w-full text-center text-rose-700 font-semibold">
          {error}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6 text-slate-500 text-sm">
        설문지를 불러오는 중...
      </div>
    );
  }

  if (submittedCompany) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white rounded-2xl shadow-lg p-8 text-center space-y-4">
          <CheckCircle2 className="w-16 h-16 text-emerald-500 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900">설문 응답이 정상적으로 제출되었습니다</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            <strong>{submittedCompany}</strong>의 소중한 응답에 감사드립니다.
            <br />
            응답해 주신 내용은 <strong>{SURVEY_TITLE}</strong> 분석 및 중소기업 지원사업 기획에 귀중하게 활용됩니다.
          </p>
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 inline-flex items-center gap-2">
            <Gift className="w-4 h-4 text-amber-600 shrink-0" />
            <span>입력하신 휴대폰 번호(AES-256 암호화 보호)로 모바일 상품권이 발송될 예정입니다.</span>
          </div>
          <div className="text-xs text-slate-400 pt-2">
            주관기관: 창원산업진흥원 · 수행기관: ESG경영연구원 (010-3840-4889)
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 py-8 px-4">
      {/* 자동화 봇 차단용 비가시 Honeypot 필드 */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}>
        <label htmlFor="hp_website">Website</label>
        <input
          id="hp_website"
          name="hp_website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={hpWebsite}
          onChange={(e) => setHpWebsite(e.target.value)}
        />
      </div>

      <div className="max-w-4xl mx-auto">
        <SleepTechSurveyForm
          initialAnswers={initialAnswers}
          companySuggestions={companySuggestions}
          lockCompanyName={!isOpenMode}
          isProxyMode={false}
          onSubmit={handleSubmit}
        />
      </div>
    </div>
  );
}
