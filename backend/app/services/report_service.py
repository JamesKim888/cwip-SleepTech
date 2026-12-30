from collections import Counter
from datetime import datetime
from io import BytesIO

from docx import Document
from docx.shared import Pt, RGBColor
from sqlalchemy.orm import Session

from app.models.entities import Company, SurveyInvitation
from app.services.scoring_service import (
    ACTIVITY_LABELS,
    CATEGORY_LABELS,
    PAIN_POINT_LABELS,
    SIZE_LABELS,
    STAGE_LABELS,
)


def _add_styled_table(doc: Document, headers: list[str], rows: list[list[str]]) -> None:
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    hdr_cells = table.rows[0].cells
    for i, text in enumerate(headers):
        hdr_cells[i].text = text
        for p in hdr_cells[i].paragraphs:
            for run in p.runs:
                run.bold = True
                run.font.size = Pt(9.5)
    for r in rows:
        cells = table.add_row().cells
        for i, val in enumerate(r):
            cells[i].text = str(val)
            for p in cells[i].paragraphs:
                for run in p.runs:
                    run.font.size = Pt(9)


def generate_analysis_report_docx(db: Session, survey_scope: str = "all") -> bytes:
    """과업지시서 IV. 성과품 규격: 설문조사 결과 및 산업현황 분석 보고서 초안(.docx, HWP 호환)."""
    scope = survey_scope if survey_scope in ("all", "included") else "all"
    all_companies = db.query(Company).order_by(Company.global_fit_score.desc()).all()
    survey_included = [c for c in all_companies if not bool(c.survey_excluded)]
    survey_excluded = [c for c in all_companies if bool(c.survey_excluded)]
    companies = survey_included if scope == "included" else all_companies

    invitations = db.query(SurveyInvitation).all()
    eligible_invs = [i for i in invitations if not (i.company and bool(i.company.survey_excluded))]
    submitted = [i for i in invitations if i.status == "SUBMITTED" and i.response is not None]

    submitted_ids = {i.company_id for i in submitted}
    active_companies = [c for c in companies if c.activity_status == "ACTIVE_SLEEPTECH"]
    excluded_companies = [c for c in companies if c.activity_status in ("NON_SLEEPTECH", "INACTIVE")]
    review_companies = [c for c in companies if c.activity_status in ("NEEDS_REVIEW", "UNVERIFIED")]
    global_top = [c for c in active_companies if c.id in submitted_ids and c.global_fit_score >= 65][:10]

    doc = Document()

    title = doc.add_heading("슬립테크 연관 기업 및 산업 현황조사 분석 보고서 (초안)", level=0)
    for run in title.runs:
        run.font.color.rgb = RGBColor(0x1E, 0x3A, 0x5F)

    scope_desc = "설문대상 기업 기준" if scope == "included" else "전체 기업 기준 (설문대상·설문제외 구분)"
    meta = doc.add_paragraph(
        f"발주기관: 창원산업진흥원  |  생성일시: {datetime.now().strftime('%Y-%m-%d %H:%M')}  |  "
        f"집계기준: {scope_desc}  |  "
        "비고: 본 문서는 한글(HWP)에서 바로 열어 최종 편집할 수 있도록 구조화되었습니다."
    )
    meta.runs[0].font.size = Pt(9.5)

    # 1. 기업 발굴 및 슬립테크 활동 여부 검증 요약
    doc.add_heading("1. 기업 발굴 및 슬립테크 기업활동 검증 결과", level=1)
    doc.add_paragraph(
        f"홈페이지, 특허(KIPRIS), 국가R&D(NTIS), 협회 회원사, 전시박람회 등 다중 소스를 통해 "
        f"총 {len(all_companies)}개 기업을 확보하였으며, 이 중 설문대상은 {len(survey_included)}개사, "
        f"설문제외는 {len(survey_excluded)}개사로 구분되었습니다. "
        f"AI 자동 분석 및 연구원 검증 결과 실제 슬립테크 기업활동을 영위하는 적합 기업은 {len(active_companies)}개사"
        f"({round(len(active_companies)/max(1,len(companies))*100, 1)}%)로 확인되었습니다."
    )
    _add_styled_table(
        doc,
        ["검증·대상 구분", "기업 수", "비율(%)", "비고"],
        [
            ["총 확보·등록 기업", f"{len(all_companies)}개사", "100.0%", "멀티소스 발굴 + 기존 DB"],
            ["설문대상 기업", f"{len(survey_included)}개사", f"{round(len(survey_included)/max(1,len(all_companies))*100,1)}%", "수요조사 발송·응답률 모수"],
            ["설문제외 기업", f"{len(survey_excluded)}개사", f"{round(len(survey_excluded)/max(1,len(all_companies))*100,1)}%", "대기업·이메일 누락·기타 제외사유 적용"],
            ["슬립테크 활동 확인(적합)", f"{len(active_companies)}개사", f"{round(len(active_companies)/max(1,len(companies))*100,1)}%", "활동 검증 적합 모수"],
            ["추가 확인·미검증", f"{len(review_companies)}개사", f"{round(len(review_companies)/max(1,len(companies))*100,1)}%", "후속 확인 진행"],
            ["비슬립테크·활동중단(활동제외)", f"{len(excluded_companies)}개사", f"{round(len(excluded_companies)/max(1,len(companies))*100,1)}%", "단순유통·사업중단 등 제외"],
        ],
    )

    # 2. 산업 분야 및 사업화 단계 분포
    doc.add_heading("2. 국내 슬립테크 산업 생태계 분포 (활동 확인 기업 기준)", level=1)
    cat_counter = Counter(c.primary_category for c in active_companies)
    cat_rows = [
        [
            CATEGORY_LABELS.get(code, code),
            f"{cat_counter.get(code, 0)}개사",
            f"{round(cat_counter.get(code, 0)/max(1, len(active_companies))*100, 1)}%",
        ]
        for code in CATEGORY_LABELS
    ]
    _add_styled_table(doc, ["슬립테크 세부 분야", "기업 수", "비중(%)"], cat_rows)

    doc.add_paragraph("")
    stage_counter = Counter(
        (i.response.confirmed_stage or (i.company.business_stage if i.company else ""))
        for i in submitted
        if i.response
    )
    size_counter = Counter(c.company_size for c in active_companies)
    stage_rows = [
        [STAGE_LABELS.get(code, code), f"{stage_counter.get(code, 0)}개사"]
        for code in STAGE_LABELS
    ]
    _add_styled_table(doc, ["사업화 단계 (설문 응답 기준)", "기업 수"], stage_rows)

    doc.add_paragraph(
        "기업 규모별 분포: "
        + ", ".join(f"{SIZE_LABELS.get(k, k)} {v}개사" for k, v in size_counter.items())
    )

    # 3. 기업 수요조사 및 애로사항 분석 (구글 설문지 Q1~Q19 문항별 정량 집계)
    from app.routers.analytics import compute_survey_item_analytics

    sa = compute_survey_item_analytics(db)
    draft = sa["report_draft_snippets"]

    doc.add_heading("3. 기업 대상 수요조사 항목별 분석 (Q1~Q19)", level=1)
    doc.add_paragraph(
        f"전체 등록 기업 {len(all_companies)}개사 중 설문제외 {len(survey_excluded)}개사를 제외한 "
        f"설문대상 {len(eligible_invs)}개사 중 {len(submitted)}개사가 응답을 완료하였습니다 "
        f"(응답률 {round(len(submitted)/max(1,len(eligible_invs))*100, 1)}%)."
    )
    if survey_excluded:
        reason_counter = Counter((c.survey_exclude_reason or "미지정").strip() or "미지정" for c in survey_excluded)
        ex_rows = [
            [
                reason,
                f"{cnt}개사",
                f"{round(cnt / len(survey_excluded) * 100, 1)}%",
            ]
            for reason, cnt in reason_counter.most_common()
        ]
        ex_rows.append(["합계 (설문제외 전체)", f"{len(survey_excluded)}개사", "100.0%"])
        _add_styled_table(doc, ["설문제외 사유", "기업 수", "제외기업 내 비중(%)"], ex_rows)
        doc.add_paragraph("")
    doc.add_paragraph(draft["part1"])
    doc.add_paragraph(draft["part2"])

    doc.add_heading("3-1. 분야별 애로사항 심각도 (Q9, 5점 척도) 및 시급 과제 (Q10)", level=2)
    doc.add_paragraph(draft["part3"])
    q9_rows = [
        [r["item"], f"{r['avg_score']}점", f"{r['high_count']}개사 ({r['high_ratio']}%)"]
        for r in sa["part3"]["q9_severity"]
    ] or [["응답 없음", "-", "-"]]
    _add_styled_table(doc, ["애로사항 분야 (Q9)", "평균 심각도(5점)", "심각(4~5점) 응답"], q9_rows)

    doc.add_paragraph("")
    q10_rows = [
        [r["label"], f"{r['count']}건", f"{r['ratio']}%"]
        for r in sa["part3"]["q10_urgent_pains"]
        if r["count"] > 0
    ] or [["응답 없음", "0건", "0.0%"]]
    _add_styled_table(doc, ["가장 시급한 애로사항 (Q10, 최대 2개)", "응답 수", "응답기업 대비 비중"], q10_rows)

    doc.add_heading("3-2. 해외 진출 현황·계획 (Q14) 및 국제협력·지원 수요 (Q16~Q18)", level=2)
    doc.add_paragraph(draft["part4"])
    q14_rows = [
        [r["region"], f"{r['current_count']}개사 ({r['current_ratio']}%)", f"{r['planned_count']}개사 ({r['planned_ratio']}%)"]
        for r in sa["part4"]["q14_regions_compare"]
        if r["current_count"] > 0 or r["planned_count"] > 0
    ] or [["응답 없음", "-", "-"]]
    _add_styled_table(doc, ["권역 (Q14)", "현재 진출(Q14-1)", "향후 진출계획(Q14-2)"], q14_rows)

    doc.add_paragraph("")
    q17_rows = [
        [r["label"], f"{r['count']}건", f"{r['ratio']}%"]
        for r in sa["part4"]["q17_preferred_programs"]
        if r["count"] > 0
    ] or [["응답 없음", "0건", "0.0%"]]
    _add_styled_table(doc, ["우선 희망 지원 프로그램 (Q17)", "응답 수", "비중"], q17_rows)

    doc.add_paragraph("")
    pain_counter: Counter = Counter()
    for inv in submitted:
        for p in (inv.response.pain_points or []):
            pain_counter[p] += 1

    # 4. 국제협력·해외실증 우선 연계 후보기업
    doc.add_heading("4. 국제협력 및 해외실증 확산 지원사업 우선 연계 후보기업", level=1)
    top_rows = [
        [
            str(idx),
            c.name,
            CATEGORY_LABELS.get(c.primary_category, c.primary_category),
            STAGE_LABELS.get(c.business_stage, c.business_stage),
            f"{c.global_fit_score}점",
            c.certifications or "-",
            c.target_countries or "-",
        ]
        for idx, c in enumerate(global_top, start=1)
    ] or [["-", "후보기업 없음", "-", "-", "-", "-", "-"]]
    _add_styled_table(
        doc,
        ["순위", "기업명", "세부분야", "사업화단계", "적합도", "보유인증", "희망국가"],
        top_rows,
    )

    # 5. 정책 시사점 및 추진방향 제언
    doc.add_heading("5. 정책적 시사점 및 향후 지원과제 제언", level=1)
    top_pain = PAIN_POINT_LABELS.get(pain_counter.most_common(1)[0][0], "인증·인허가 및 임상실증") if pain_counter else "인증·인허가 및 임상실증"
    suggestions = [
        f"1) 최다 애로사항인 '{top_pain}' 해소를 위한 국내외 인허가(식약처·FDA·CE) 및 병원 연계 임상·실증 패키지 지원",
        "2) AI 수면 분석 및 웨어러블·센서 기업을 중심으로 수면 데이터 표준화 및 공동 실증 테스트베드 구축",
        "3) 해외 진출 의향이 높은 유망 기업(적합도 65점 이상)을 우선 선발하여 해외 파트너 매칭 및 현지 실증(PoC) 연계",
        "4) 창원·경남 지역 제조·바이오 기업과 수도권 AI·디지털헬스케어 기업 간 산·학·연·병 융합 컨소시엄 활성화",
    ]
    for s in suggestions:
        doc.add_paragraph(s)

    buf = BytesIO()
    doc.save(buf)
    return buf.getvalue()
