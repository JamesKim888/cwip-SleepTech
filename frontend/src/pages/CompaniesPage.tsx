import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ClipboardCheck,
  Download,
  FileText,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { api, downloadFile } from '../api/client';
import {
  ACTIVITY_META,
  CATEGORY_LABELS,
  CHANNEL_BADGE_STYLES,
  Company,
  STAGE_LABELS,
} from '../types';

const PAGE_SIZE = 30;

export default function CompaniesPage() {
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [sourceChannel, setSourceChannel] = useState('');
  const [activityStatus, setActivityStatus] = useState('');
  const [surveyStatus, setSurveyStatus] = useState('');
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const [newComp, setNewComp] = useState({
    name: '',
    business_reg_no: '',
    ceo_name: '',
    region_sido: '경남',
    region_sigungu: '창원시',
    company_phone: '',
    company_email: '',
    website: '',
    primary_category: 'SLEEP_MONITORING',
    business_stage: 'COMMERCIAL',
    business_features: '',
    core_tech: '',
    main_products: '',
    data_source: '수기등록',
  });

  const loadCompanies = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/companies', {
        params: {
          q,
          category,
          source_channel: sourceChannel,
          activity_status: activityStatus,
          survey_status: surveyStatus,
        },
      });
      setCompanies(res.data);
      setPage(1);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCompanies();
  }, [category, sourceChannel, activityStatus, surveyStatus]);

  const totalPages = Math.max(1, Math.ceil(companies.length / PAGE_SIZE));
  const pagedCompanies = useMemo(
    () => companies.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [companies, page]
  );

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.post('/api/companies', {
      ...newComp,
      discovery_sources: [{ channel: '기타', label: newComp.data_source || '수기등록', url: newComp.website, note: '' }],
    });
    setShowCreate(false);
    setNotice(`신규 기업 '${res.data.name}'이 등록되었습니다.`);
    await loadCompanies();
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    const res = await api.post('/api/companies/excel/import', form);
    setNotice(
      `엑셀 반영 완료: 신규 ${res.data.created}건 등록, 중복 통합 ${res.data.merged_duplicates ?? res.data.skipped_duplicates}건`
    );
    await loadCompanies();
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="space-y-5">
      {/* 3단계 연동 내비게이션 바 */}
      <div className="flex flex-wrap items-center gap-2 text-xs bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm">
        <span className="px-2.5 py-1 rounded-md bg-brand-700 text-white font-bold">1. 기업 리스트</span>
        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
        <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-500 font-medium">2. 기업 세부정보 (기업 선택)</span>
        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
        <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-500 font-medium">3. 설문조사 결과</span>
        <span className="ml-auto text-slate-500">
          검색 결과: <strong className="text-brand-800">{companies.length}개사</strong>
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">1. 슬립테크 연관 기업 리스트</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            기업을 클릭하면 <strong>2) 기업 세부정보(발굴처별 기록·기술·연락처·활동검증)</strong> 및 <strong>3) 설문조사 결과</strong>로 바로 이동합니다.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => downloadFile('/api/companies/excel/template', 'sleeptech_company_template.xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
          >
            <Download className="w-4 h-4" /> 엑셀 양식
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
          >
            <Upload className="w-4 h-4" /> 통합 엑셀 업로드(중복통합)
          </button>
          <input ref={fileRef} type="file" accept=".xlsx" onChange={handleExcelImport} className="hidden" />
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> 기업 직접 등록
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice('')}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* 필터 바 */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-2">
          {[
            { v: '', l: '전체 발굴처' },
            { v: '협회', l: '협회 회원사' },
            { v: '박람회', l: '박람회·CES' },
            { v: 'KIPRIS 특허', l: 'KIPRIS 특허' },
            { v: 'NTIS R&D', l: 'NTIS R&D' },
            { v: '보도/문헌', l: '보도·문헌' },
            { v: '홈페이지', l: '홈페이지' },
          ].map((ch) => (
            <button
              key={ch.v}
              onClick={() => setSourceChannel(ch.v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                sourceChannel === ch.v
                  ? 'bg-brand-700 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {ch.l}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex flex-1 min-w-[240px] gap-1.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadCompanies()}
                placeholder="기업명, 대표자, 사업자번호, 핵심기술, 소재지 검색..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <button onClick={loadCompanies} className="px-4 py-2 rounded-lg bg-slate-800 text-white text-xs font-semibold whitespace-nowrap">
              검색
            </button>
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">분류 전체</option>
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>

          <select
            value={activityStatus}
            onChange={(e) => setActivityStatus(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">활동상태 전체</option>
            <option value="ACTIVE_SLEEPTECH">활동 확인</option>
            <option value="NEEDS_REVIEW">추가 확인 필요</option>
            <option value="UNVERIFIED">미검증</option>
            <option value="NON_SLEEPTECH">비슬립테크(제외)</option>
            <option value="INACTIVE">활동 중단·휴폐업</option>
          </select>

          <select
            value={surveyStatus}
            onChange={(e) => setSurveyStatus(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">설문상태 전체</option>
            <option value="SUBMITTED">설문 응답완료</option>
            <option value="PENDING">설문 대기</option>
            <option value="NONE">미발급</option>
          </select>
        </div>
      </div>

      {/* 기업 리스트 테이블 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-xs text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-2.5 py-3 w-11 text-center whitespace-nowrap">연번</th>
                <th className="px-3 py-3 whitespace-nowrap">기업명 / 대표자 · 소재지</th>
                <th className="px-3 py-3 whitespace-nowrap">슬립테크 분류 / 특징</th>
                <th className="px-2.5 py-3 w-[124px] whitespace-nowrap">발굴처</th>
                <th className="px-2.5 py-3 w-[108px] whitespace-nowrap">활동 / 설문</th>
                <th className="px-2.5 py-3 w-[154px] text-center whitespace-nowrap">연결 이동</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-slate-400">기업 리스트를 불러오는 중...</td>
                </tr>
              ) : pagedCompanies.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-slate-400">조건에 해당하는 기업이 없습니다.</td>
                </tr>
              ) : (
                pagedCompanies.map((c) => {
                  const act = ACTIVITY_META[c.activity_status] || ACTIVITY_META.UNVERIFIED;
                  const shortActLabel =
                    c.activity_status === 'ACTIVE_SLEEPTECH'
                      ? '활동 확인'
                      : c.activity_status === 'NEEDS_REVIEW'
                      ? '추가 확인'
                      : c.activity_status === 'NON_SLEEPTECH'
                      ? '비슬립테크'
                      : c.activity_status === 'INACTIVE'
                      ? '활동 중단'
                      : '미검증';
                  const surv = c.survey_summary;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => navigate(`/companies/${c.id}`)}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors align-middle"
                    >
                      <td className="px-2.5 py-3 text-center font-mono text-slate-400 whitespace-nowrap">
                        {c.seq_no ?? c.id}
                      </td>
                      <td className="px-3 py-3 max-w-[215px]">
                        <div className="font-bold text-[13px] text-slate-900 hover:text-blue-700 truncate" title={c.name}>
                          {c.name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={`대표 ${c.ceo_name || '-'} · ${c.business_reg_no || '미확인'} · ${c.region_sido || '-'}`}>
                          {c.region_sido || '미확인'} · 대표 {c.ceo_name || '-'} · {c.business_reg_no || '미확인'}
                        </div>
                      </td>
                      <td className="px-3 py-3 max-w-[220px]">
                        <div className="font-semibold text-brand-700 truncate">
                          {CATEGORY_LABELS[c.primary_category] || c.primary_category}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5" title={c.business_features || c.core_tech}>
                          {c.business_features || c.core_tech || '-'}
                        </div>
                      </td>
                      <td className="px-2.5 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(c.discovery_sources || []).length > 0 ? (
                            c.discovery_sources.slice(0, 2).map((s, idx) => (
                              <span
                                key={idx}
                                title={s.label}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                                  CHANNEL_BADGE_STYLES[s.channel] || CHANNEL_BADGE_STYLES['기타']
                                }`}
                              >
                                {s.channel}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-400 whitespace-nowrap">{c.data_source || '-'}</span>
                          )}
                          {(c.discovery_sources || []).length > 2 && (
                            <span className="text-[10px] text-slate-400 whitespace-nowrap">+{c.discovery_sources.length - 2}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            title={act.label}
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${act.badge}`}
                          >
                            {shortActLabel}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${
                              surv?.status === 'SUBMITTED'
                                ? 'bg-blue-100 text-blue-800'
                                : surv?.status === 'PENDING'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-zinc-100 text-zinc-400'
                            }`}
                          >
                            {surv?.status === 'SUBMITTED'
                              ? '설문 완료'
                              : surv?.status === 'PENDING'
                              ? '설문 대기'
                              : '미발급'}
                          </span>
                        </div>
                      </td>
                      <td className="px-2.5 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <Link
                            to={`/companies/${c.id}`}
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-brand-700 hover:bg-brand-800 text-white font-semibold text-[11px] whitespace-nowrap shrink-0"
                          >
                            <FileText className="w-3 h-3 shrink-0" /> 세부정보
                          </Link>
                          <Link
                            to={`/companies/${c.id}/survey`}
                            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md font-semibold text-[11px] border whitespace-nowrap shrink-0 ${
                              surv?.status === 'SUBMITTED'
                                ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <ClipboardCheck className="w-3 h-3 shrink-0" /> 설문결과
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 페이지네이션 */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              전체 {companies.length}개사 중 {(page - 1) * PAGE_SIZE + 1}~{Math.min(page * PAGE_SIZE, companies.length)}번 표시
            </span>
            <div className="flex items-center gap-1">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border disabled:opacity-40 hover:bg-slate-50"
              >
                이전
              </button>
              <span className="px-3 font-semibold">{page} / {totalPages}</span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border disabled:opacity-40 hover:bg-slate-50"
              >
                다음
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 신규 기업 등록 모달 */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleCreateCompany} className="bg-white rounded-xl max-w-xl w-full p-6 space-y-3 shadow-2xl">
            <div className="flex justify-between items-center pb-2 border-b">
              <h3 className="font-bold text-slate-900">신규 슬립테크 기업 등록</h3>
              <button type="button" onClick={() => setShowCreate(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-600">기업명 *</label>
                <input required value={newComp.name} onChange={(e) => setNewComp({ ...newComp, name: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">사업자등록번호</label>
                <input value={newComp.business_reg_no} onChange={(e) => setNewComp({ ...newComp, business_reg_no: e.target.value })} placeholder="000-00-00000" className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">대표자</label>
                <input value={newComp.ceo_name} onChange={(e) => setNewComp({ ...newComp, ceo_name: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">확보 출처(발굴처)</label>
                <input value={newComp.data_source} onChange={(e) => setNewComp({ ...newComp, data_source: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">슬립테크 분류</label>
                <select value={newComp.primary_category} onChange={(e) => setNewComp({ ...newComp, primary_category: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">사업화 단계</label>
                <select value={newComp.business_stage} onChange={(e) => setNewComp({ ...newComp, business_stage: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg">
                  {Object.entries(STAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-600">회사전화번호</label>
                <input value={newComp.company_phone} onChange={(e) => setNewComp({ ...newComp, company_phone: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div>
                <label className="font-semibold text-slate-600">회사 이메일</label>
                <input value={newComp.company_email} onChange={(e) => setNewComp({ ...newComp, company_email: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-slate-600">핵심기술 (슬립테크 중점)</label>
                <input value={newComp.core_tech} onChange={(e) => setNewComp({ ...newComp, core_tech: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-slate-600">생산제품 (슬립테크 중점)</label>
                <input value={newComp.main_products} onChange={(e) => setNewComp({ ...newComp, main_products: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-lg border text-xs">취소</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-brand-700 text-white text-xs font-semibold">저장</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
