import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { api, downloadFile } from '../api/client';

type ExcelScope = 'all' | 'included' | 'excluded';
type DocxScope = 'all' | 'included';

export default function ExportsPage() {
  const [busy, setBusy] = useState('');
  const [excelScope, setExcelScope] = useState<ExcelScope>('all');
  const [docxScope, setDocxScope] = useState<DocxScope>('all');
  const [counts, setCounts] = useState<{ total: number; excluded: number } | null>(null);

  useEffect(() => {
    api
      .get('/api/companies/quality-summary')
      .then((res) => {
        setCounts({
          total: Number(res.data?.total ?? 0),
          excluded: Number(res.data?.survey_excluded_count ?? 0),
        });
      })
      .catch(() => {});
  }, []);

  const includedCount = counts ? Math.max(0, counts.total - counts.excluded) : null;

  const handleDownload = async (key: string, url: string, filename: string) => {
    setBusy(key);
    try {
      await downloadFile(url, filename);
    } finally {
      setBusy('');
    }
  };

  const excelFilename =
    excelScope === 'included'
      ? 'sleeptech_company_db_설문대상.xlsx'
      : excelScope === 'excluded'
      ? 'sleeptech_company_db_설문제외.xlsx'
      : 'sleeptech_company_db.xlsx';

  const docxFilename =
    docxScope === 'included'
      ? 'sleeptech_analysis_report_설문대상.docx'
      : 'sleeptech_analysis_report.docx';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">과업 성과물 자동 출력 센터</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            창원산업진흥원 과업지시서(IV. 과업의 성과물) 제출 규격에 맞춘 기업 DB 엑셀 및 보고서 초안을 원클릭 생성합니다.
          </p>
        </div>

        {counts && (
          <div className="flex flex-wrap items-center gap-2 text-xs bg-white px-4 py-2 rounded-xl border border-slate-200 shadow-sm">
            <span className="text-slate-500 font-semibold">현재 DB 현황:</span>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-bold">
              전체 {counts.total}개사
            </span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-bold">
              설문대상 {includedCount}개사
            </span>
            <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-bold">
              설문제외 {counts.excluded}개사
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">국내 슬립테크 기업 데이터베이스 (.xlsx)</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              설문대상·설문제외 구분과 제외 사유가 반영된 6개 시트 제출용 엑셀 파일입니다.
            </p>
            <ul className="text-xs text-slate-500 space-y-1 list-disc pl-4">
              <li>1_현황요약: 모수 검증 퍼널(설문대상·설문제외 포함) + 제외 사유별 현황 + 차트</li>
              <li>2_기업마스터DB: 설문대상구분·설문제외사유 컬럼 + 기본·기술·특허·R&amp;D·연락처 (자동필터)</li>
              <li>3_활동여부검증: 설문대상구분·설문제외사유 + 5대 근거 체크리스트</li>
              <li>4_설문응답데이터: 기업별 수요조사 응답 원본 (설문대상구분 포함)</li>
              <li>5_해외실증유망기업: 국제협력 실증 확산 지원사업 우선 후보 리스트</li>
              <li>6_설문제외기업: 설문제외 지정 기업 및 제외 사유 전용 목록</li>
            </ul>

            <div className="pt-2 space-y-1.5">
              <div className="text-xs font-bold text-slate-700">출력 범위 선택</div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {[
                  {
                    value: 'all' as ExcelScope,
                    label: `전체 기업 (설문제외 구분 포함)${counts ? ` · ${counts.total}` : ''}`,
                  },
                  {
                    value: 'included' as ExcelScope,
                    label: `설문대상만${includedCount !== null ? ` · ${includedCount}` : ''}`,
                  },
                  {
                    value: 'excluded' as ExcelScope,
                    label: `설문제외만${counts ? ` · ${counts.excluded}` : ''}`,
                  },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setExcelScope(opt.value)}
                    className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                      excelScope === opt.value
                        ? opt.value === 'excluded'
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={() =>
              handleDownload('excel', `/api/exports/excel?survey_scope=${excelScope}`, excelFilename)
            }
            disabled={busy === 'excel'}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busy === 'excel' ? '엑셀 생성 중...' : '기업 데이터베이스 엑셀 다운로드'}
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
              <FileText className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">설문결과 및 산업현황 분석 보고서 초안 (.docx)</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              한글(HWP)에서 바로 열어 최종 편집·제본할 수 있는 보고서 초안 문서입니다.
            </p>
            <ul className="text-xs text-slate-500 space-y-1 list-disc pl-4">
              <li>1장: 멀티소스 기업 발굴 및 설문대상·설문제외·활동 검증 결과표</li>
              <li>2장: 세부 분야별·사업화 단계별·규모별 생태계 분포표</li>
              <li>3장: 설문제외 사유별 현황표 + 수요조사 응답률·애로사항·해외진출 집계표</li>
              <li>4장: 국제협력·해외실증 우선 연계 후보기업 추천 리스트</li>
              <li>5장: 정책적 시사점 및 후속 지원과제 제언 초안</li>
            </ul>

            <div className="pt-2 space-y-1.5">
              <div className="text-xs font-bold text-slate-700">집계 기준 선택</div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {[
                  {
                    value: 'all' as DocxScope,
                    label: `전체 기준 (설문제외 구분·사유표 포함)`,
                  },
                  {
                    value: 'included' as DocxScope,
                    label: `설문대상 기업 기준${includedCount !== null ? ` · ${includedCount}개사` : ''}`,
                  },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDocxScope(opt.value)}
                    className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                      docxScope === opt.value
                        ? 'bg-brand-700 border-brand-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={() =>
              handleDownload('docx', `/api/exports/report-docx?survey_scope=${docxScope}`, docxFilename)
            }
            disabled={busy === 'docx'}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-brand-700 hover:bg-brand-800 text-white font-semibold text-sm disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busy === 'docx' ? '보고서 생성 중...' : '분석 보고서 초안(.docx) 다운로드'}
          </button>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
        <strong>보안 안내:</strong> 과업지시서 보안대책에 따라 모든 성과물 다운로드 이력은 사용자 계정·일시·IP와 함께 감사 로그에 자동 기록되며, 발주기관(창원산업진흥원)의 승인 없이 외부에 공표·유출할 수 없습니다.
      </div>
    </div>
  );
}
