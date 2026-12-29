import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import SleepTechSurveyForm from '../components/SleepTechSurveyForm';
import SurveyResultView from '../components/SurveyResultView';
import {
  createEmptyAnswers,
  FullSurveyAnswers,
  normalizeRegionToFullName,
} from '../data/surveyFormSchema';
import { CATEGORY_LABELS, Company, User } from '../types';

export default function CompanySurveyResultPage() {
  const { id } = useParams();
  const [company, setCompany] = useState<Company | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const [initialAnswers, setInitialAnswers] = useState<FullSurveyAnswers>(createEmptyAnswers());

  const loadData = async () => {
    const [res, meRes] = await Promise.all([
      api.post(`/api/companies/${id}/ensure-survey`),
      api.get<User>('/api/auth/me').catch(() => ({ data: null })),
    ]);
    const c: Company = res.data;
    setCompany(c);
    if (meRes.data) setMe(meRes.data);

    const r = c.survey_summary?.response;
    const saved = r?.answers_json;
    if (saved && Object.keys(saved).length > 0) {
      setInitialAnswers(
        createEmptyAnswers({
          q1_1_business_reg_no: c.business_reg_no || '',
          ...saved,
        })
      );
      setEditing(false);
    } else {
      setInitialAnswers(
        createEmptyAnswers({
          q1_1_company_name: c.name,
          q1_1_business_reg_no: c.business_reg_no || '',
          q1_2_founded_year: c.founded_year ? String(c.founded_year) : '',
          q1_3_region: normalizeRegionToFullName(c.region_sido || ''),
          q3_1_name: c.contact_name || (c.ceo_name ? c.ceo_name.split(',')[0].trim() : ''),
          q3_4_company_phone: c.company_phone || c.contact_phone || '',
          q3_6_email: c.company_email || c.contact_email || '',
          q4_primary_category: CATEGORY_LABELS[c.primary_category] || '',
          q6_1_product_name: (c.main_products || '').slice(0, 80),
          q6_2_tech_desc: c.core_tech || c.business_features || '',
        })
      );
      setEditing(!r);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  const handleSaveProxy = async (answers: FullSurveyAnswers) => {
    if (!company?.survey_summary?.invitation_id) return;
    await api.post(`/api/surveys/invitations/${company.survey_summary.invitation_id}/proxy-response`, {
      respondent_name: answers.q3_1_name,
      respondent_position: answers.q3_2_position,
      respondent_phone: answers.q3_4_company_phone,
      respondent_email: answers.q3_6_email,
      answers_json: answers,
      sleeptech_activity_confirmed: true,
    });
    setNotice('구글 설문지 Q1~Q19 전체 항목이 저장되어 기업 세부정보 및 통계에 반영되었습니다.');
    await loadData();
  };

  const handleDeleteResponse = async () => {
    const invId = company?.survey_summary?.invitation_id;
    if (!invId || !company) return;
    if (!window.confirm(`'${company.name}'의 설문 응답 내용 전체를 삭제하시겠습니까?\n삭제 후 응답 대기 상태로 복원됩니다.`)) {
      return;
    }
    setDeleting(true);
    try {
      await api.delete(`/api/surveys/invitations/${invId}/response`);
      setNotice(`'${company.name}'의 설문 응답 내용이 전체 삭제되었습니다.`);
      await loadData();
    } finally {
      setDeleting(false);
    }
  };

  if (!company) {
    return <div className="py-20 text-center text-slate-500 text-sm">기업별 설문조사 결과를 불러오는 중...</div>;
  }

  const surv = company.survey_summary;
  const resp = surv?.response;

  return (
    <div className="space-y-6">
      {/* 3단계 연동 내비게이션 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/companies" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">
            <ArrowLeft className="w-3.5 h-3.5" /> 1. 기업 리스트
          </Link>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          <Link to={`/companies/${company.id}`} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">
            <FileText className="w-3.5 h-3.5" /> 2. 기업 세부정보 ({company.name})
          </Link>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="px-2.5 py-1 rounded-md bg-blue-600 text-white font-bold">3. 설문조사 결과 (Q1~Q19)</span>
        </div>

        <Link to="/surveys" className="text-blue-700 hover:underline font-semibold">
          기업별 설문결과 전체 조회 →
        </Link>
      </div>

      {/* 상단 기업 & 설문 링크 카드 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">{company.name} — 설문조사 결과 (Q1~Q19)</h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-bold whitespace-nowrap ${
                surv?.status === 'SUBMITTED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {surv?.status === 'SUBMITTED' ? '응답 완료' : '응답 대기'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {surv?.survey_title} · 고유 설문 링크를 전달하거나 아래에서 직접 Q1~Q19 전 문항을 대리 입력·수정할 수 있습니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {surv?.survey_url && (
            <>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(surv.survey_url);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? '링크 복사됨' : '기업 전용 설문링크 복사'}
              </button>
              <a
                href={`/s/${surv.token}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold whitespace-nowrap"
              >
                설문 작성화면 열기 <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </>
          )}
          {resp && (
            <>
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" /> {editing ? '결과 리포트 보기' : 'Q1~Q19 응답 수정'}
              </button>
              {me?.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={handleDeleteResponse}
                  disabled={deleting}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" /> {deleting ? '삭제 중...' : '설문내용 전체 삭제'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">
          {notice}
        </div>
      )}

      {resp && !editing ? (
        <SurveyResultView response={resp} />
      ) : (
        <SleepTechSurveyForm
          key={`${company.id}-${editing}`}
          initialAnswers={initialAnswers}
          lockCompanyName={true}
          isProxyMode={true}
          onSubmit={handleSaveProxy}
        />
      )}
    </div>
  );
}
