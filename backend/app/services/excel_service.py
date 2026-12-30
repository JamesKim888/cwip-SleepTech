from collections import Counter
from io import BytesIO
from typing import Any
from openpyxl import Workbook, load_workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy.orm import Session

from app.models.entities import Company, SurveyInvitation
from app.core.security_guard import decrypt_answers_dict, decrypt_pii
from app.services.master_import_service import (
    clean_company_display_name,
    import_master_rows,
    normalize_company_name,
)
from app.services.scoring_service import (
    ACTIVITY_LABELS,
    CATEGORY_LABELS,
    PAIN_POINT_LABELS,
    SIZE_LABELS,
    STAGE_LABELS,
    compute_global_fit_score,
)

HEADER_FILL = PatternFill(start_color="1E3A5F", end_color="1E3A5F", fill_type="solid")
HEADER_FONT = Font(color="FFFFFF", bold=True, size=10)
SUB_FILL = PatternFill(start_color="E8F0FE", end_color="E8F0FE", fill_type="solid")
EXCLUDED_ROW_FILL = PatternFill(start_color="FFF1F2", end_color="FFF1F2", fill_type="solid")
EXCLUDED_CELL_FONT = Font(color="9F1239", bold=True, size=10)

SURVEY_EXCLUDE_REASON_ORDER = [
    "대기업",
    "금융·보험사",
    "제약회사",
    "식품회사",
    "화장품",
    "중복법인",
    "이메일 누락",
    "기타",
]


def _style_header(ws, row_idx: int = 1) -> None:
    for cell in ws[row_idx]:
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[row_idx].height = 24


def _auto_fit_columns(ws, max_width: int = 42) -> None:
    for col in ws.columns:
        max_len = 10
        col_letter = col[0].column_letter
        for cell in col:
            val = str(cell.value or "")
            max_len = max(max_len, min(max_width, len(val) + 4))
        ws.column_dimensions[col_letter].width = max_len


def generate_import_template() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "기업DB_업로드양식"
    headers = [
        "기업명*", "사업자등록번호", "대표자명", "시도", "시군구", "설립연도",
        "기업규모(STARTUP/SME/MID/LARGE)", "임직원수", "매출액(백만원)", "홈페이지",
        "담당자명", "담당자이메일", "담당자연락처",
        "주력분야(MEDICAL_DEVICE/DIGITAL_HEALTH/SLEEP_MONITORING/AI_SLEEP_ANALYSIS/SLEEP_ENVIRONMENT/BIO_PHARMA_FOOD)",
        "연관산업", "보유핵심기술", "주요제품서비스",
        "사업화단계(RND/PROTOTYPE/CLINICAL/CERT/COMMERCIAL/GLOBAL)",
        "특허건수", "주요인증인허가", "해외진출경험(Y/N)", "진출희망국가",
        "국제협력의향(HIGH/MEDIUM/LOW)", "수집출처",
        "슬립테크활동상태(ACTIVE_SLEEPTECH/NEEDS_REVIEW/UNVERIFIED/NON_SLEEPTECH/INACTIVE)",
    ]
    ws.append(headers)
    _style_header(ws)
    ws.append([
        "(주)예시슬립테크", "123-45-67890", "홍길동", "경남", "창원시", 2021,
        "STARTUP", 24, 1800, "https://example-sleep.kr",
        "김담당", "contact@example-sleep.kr", "010-1234-5678",
        "AI_SLEEP_ANALYSIS", "디지털헬스케어, ICT", "비접촉 레이더 기반 AI 수면단계 분석",
        "슬립가드 프로(수면모니터링 기기)", "COMMERCIAL",
        5, "식약처 2등급, KC", "Y", "미국, 일본",
        "HIGH", "홈페이지/전시회", "ACTIVE_SLEEPTECH",
    ])
    _auto_fit_columns(ws, max_width=32)
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def import_companies_from_excel(db: Session, file_bytes: bytes, update_existing: bool = True) -> dict[str, Any]:
    wb = load_workbook(filename=BytesIO(file_bytes), data_only=True)

    # 첨부 '통합' 시트 양식(5행 헤더, A~M열) 자동 감지 -> 중복 통합 + 발굴처별 기록
    if "통합" in wb.sheetnames:
        ws = wb["통합"]
        rows = list(ws.iter_rows(min_row=6, max_col=13, values_only=True))
        parsed_rows = [
            tuple(r[i] if i < len(r) else "" for i in range(13))
            for r in rows
            if r and len(r) > 1 and str(r[1] or "").strip()
        ]
        res = import_master_rows(db, parsed_rows, actor_name="통합시트 엑셀 업로드")
        return {
            "created": res["created"],
            "updated": res["merged_duplicates"],
            "skipped_duplicates": res["merged_duplicates"],
            "merged_duplicates": res["merged_duplicates"],
            "merged_details": res["merged_details"],
            "errors": [],
        }

    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    if len(rows) < 2:
        return {"created": 0, "updated": 0, "skipped_duplicates": 0, "errors": ["데이터 행이 없습니다."]}

    created = 0
    updated = 0
    skipped = 0
    errors: list[str] = []

    all_existing = db.query(Company).all()
    by_norm_name: dict[str, Company] = {normalize_company_name(c.name): c for c in all_existing}
    by_brn: dict[str, Company] = {c.business_reg_no.strip(): c for c in all_existing if c.business_reg_no}

    for idx, row in enumerate(rows[1:], start=2):
        raw_name = str(row[0] or "").strip() if len(row) > 0 else ""
        name = clean_company_display_name(raw_name)
        if not name:
            continue
        brn = str(row[1] or "").strip() if len(row) > 1 and row[1] else None
        norm_key = normalize_company_name(name)
        existing_comp = (by_brn.get(brn) if brn else None) or by_norm_name.get(norm_key)

        try:
            def _int_or_none(val):
                if val is None or str(val).strip() == "":
                    return None
                return int(float(str(val).replace(",", "")))

            def _str(i, default=""):
                return str(row[i]).strip() if len(row) > i and row[i] is not None else default

            if existing_comp is not None:
                if not update_existing:
                    skipped += 1
                    continue
                if brn and not existing_comp.business_reg_no:
                    existing_comp.business_reg_no = brn
                    by_brn[brn] = existing_comp
                for attr, col_i in [
                    ("ceo_name", 2),
                    ("region_sido", 3),
                    ("region_sigungu", 4),
                    ("company_size", 6),
                    ("website", 9),
                    ("contact_name", 10),
                    ("contact_email", 11),
                    ("contact_phone", 12),
                    ("primary_category", 13),
                    ("related_industries", 14),
                    ("core_tech", 15),
                    ("main_products", 16),
                    ("business_stage", 17),
                    ("certifications", 19),
                    ("target_countries", 21),
                    ("international_interest", 22),
                ]:
                    val = _str(col_i)
                    if val:
                        setattr(existing_comp, attr, val)
                        if attr == "contact_email" and not existing_comp.company_email:
                            existing_comp.company_email = val
                        if attr == "contact_phone" and not existing_comp.company_phone:
                            existing_comp.company_phone = val
                for int_attr, col_i in [("founded_year", 5), ("employee_count", 7), ("revenue_krw_million", 8), ("patent_count", 18)]:
                    ival = _int_or_none(row[col_i]) if len(row) > col_i else None
                    if ival is not None:
                        setattr(existing_comp, int_attr, ival)
                existing_comp.global_fit_score = compute_global_fit_score(existing_comp)
                updated += 1
                continue

            has_global = _str(20, "N").upper() in ("Y", "YES", "TRUE", "1", "있음")
            comp = Company(
                name=name,
                business_reg_no=brn,
                ceo_name=_str(2),
                region_sido=_str(3),
                region_sigungu=_str(4),
                founded_year=_int_or_none(row[5]) if len(row) > 5 else None,
                company_size=_str(6, "SME") or "SME",
                employee_count=_int_or_none(row[7]) if len(row) > 7 else None,
                revenue_krw_million=_int_or_none(row[8]) if len(row) > 8 else None,
                website=_str(9),
                company_email=_str(11),
                company_phone=_str(12),
                contact_name=_str(10),
                contact_email=_str(11),
                contact_phone=_str(12),
                primary_category=_str(13, "SLEEP_MONITORING") or "SLEEP_MONITORING",
                related_industries=_str(14),
                core_tech=_str(15),
                main_products=_str(16),
                business_stage=_str(17, "COMMERCIAL") or "COMMERCIAL",
                patent_count=_int_or_none(row[18]) or 0 if len(row) > 18 else 0,
                certifications=_str(19),
                has_global_exp=has_global,
                target_countries=_str(21),
                international_interest=_str(22, "MEDIUM") or "MEDIUM",
                data_source=_str(23, "엑셀일괄업로드") or "엑셀일괄업로드",
                activity_status=_str(24, "UNVERIFIED") or "UNVERIFIED",
                sleeptech_relevance_score=70 if _str(24) == "ACTIVE_SLEEPTECH" else 40,
            )
            comp.global_fit_score = compute_global_fit_score(comp)
            db.add(comp)
            by_norm_name[norm_key] = comp
            if brn:
                by_brn[brn] = comp
            created += 1
        except Exception as exc:
            errors.append(f"{idx}행({name}): {exc}")

    db.commit()
    return {"created": created, "updated": updated, "skipped_duplicates": skipped, "errors": errors}


def export_deliverable_excel(db: Session, survey_scope: str = "all") -> bytes:
    """과업지시서 IV. 성과품 규격: 다중 시트 기업 데이터베이스 엑셀 생성 (설문제외 구분 포함)."""
    scope = survey_scope if survey_scope in ("all", "included", "excluded") else "all"
    all_companies = db.query(Company).order_by(Company.global_fit_score.desc(), Company.id.asc()).all()
    invitations = db.query(SurveyInvitation).all()

    survey_included_all = [c for c in all_companies if not bool(c.survey_excluded)]
    survey_excluded_all = [c for c in all_companies if bool(c.survey_excluded)]

    if scope == "included":
        companies = survey_included_all
        scope_label = "설문대상 기업만"
    elif scope == "excluded":
        companies = survey_excluded_all
        scope_label = "설문제외 기업만"
    else:
        companies = all_companies
        scope_label = "전체 기업 (설문대상·설문제외 구분 포함)"

    wb = Workbook()

    # Sheet 1: 요약 통계 & 모수 검증 퍼널
    ws1 = wb.active
    ws1.title = "1_현황요약"
    ws1.append(["창원산업진흥원 슬립테크 연관 기업 및 산업 현황조사 - 기업 DB 요약"])
    ws1["A1"].font = Font(bold=True, size=14, color="1E3A5F")
    ws1.append([f"출력 범위: {scope_label} (전체 {len(all_companies)}개사 · 설문대상 {len(survey_included_all)}개사 · 설문제외 {len(survey_excluded_all)}개사)"])
    ws1["A2"].font = Font(size=10, color="475569")

    total = len(all_companies)
    active_list = [c for c in all_companies if c.activity_status == "ACTIVE_SLEEPTECH"]
    review_list = [c for c in all_companies if c.activity_status in ("NEEDS_REVIEW", "UNVERIFIED")]
    inactive_excluded_list = [c for c in all_companies if c.activity_status in ("NON_SLEEPTECH", "INACTIVE")]
    eligible_invs = [i for i in invitations if not (i.company and bool(i.company.survey_excluded))]
    submitted_invs = [i for i in invitations if i.status == "SUBMITTED" and i.response is not None]
    if scope == "included":
        filtered_submitted_invs = [i for i in submitted_invs if not (i.company and bool(i.company.survey_excluded))]
    elif scope == "excluded":
        filtered_submitted_invs = [i for i in submitted_invs if i.company and bool(i.company.survey_excluded)]
    else:
        filtered_submitted_invs = submitted_invs
    global_candidates = [c for c in companies if c.activity_status == "ACTIVE_SLEEPTECH" and c.global_fit_score >= 65]

    ws1.append(["구분 (모수 검증 퍼널)", "기업 수(개사)", "비중(%)"])
    _style_header(ws1, 3)
    funnel_rows = [
        ("총 발굴·등록 기업", total, 100.0 if total else 0.0),
        ("설문대상 기업", len(survey_included_all), round(len(survey_included_all) / total * 100, 1) if total else 0.0),
        ("설문제외 기업", len(survey_excluded_all), round(len(survey_excluded_all) / total * 100, 1) if total else 0.0),
        ("슬립테크 기업활동 확인(적합)", len(active_list), round(len(active_list) / total * 100, 1) if total else 0.0),
        ("추가 확인·미검증", len(review_list), round(len(review_list) / total * 100, 1) if total else 0.0),
        ("비슬립테크·활동중단(활동제외)", len(inactive_excluded_list), round(len(inactive_excluded_list) / total * 100, 1) if total else 0.0),
        ("수요조사(설문) 응답 완료 (설문대상 모수 대비)", len(submitted_invs), round(len(submitted_invs) / max(1, len(eligible_invs)) * 100, 1) if eligible_invs else 0.0),
        ("국제협력·해외실증 유망기업(65점+)", len(global_candidates), round(len(global_candidates) / max(1, len(active_list)) * 100, 1) if active_list else 0.0),
    ]
    for r in funnel_rows:
        ws1.append(list(r))

    ws1.append([])
    cat_start = ws1.max_row + 1
    ws1.append(["슬립테크 세부 분야", "활동확인 기업수", "설문대상 기업수", "전체 등록수"])
    _style_header(ws1, cat_start)
    for code, label in CATEGORY_LABELS.items():
        act_cnt = sum(1 for c in active_list if c.primary_category == code)
        inc_cnt = sum(1 for c in survey_included_all if c.primary_category == code)
        all_cnt = sum(1 for c in all_companies if c.primary_category == code)
        ws1.append([label, act_cnt, inc_cnt, all_cnt])

    # 설문제외 사유별 현황 표
    ws1.append([])
    ex_reason_start = ws1.max_row + 1
    ws1.append(["설문제외 사유별 현황", "기업 수(개사)", "제외기업 내 비중(%)"])
    _style_header(ws1, ex_reason_start)
    reason_counts = Counter((c.survey_exclude_reason or "미지정").strip() or "미지정" for c in survey_excluded_all)
    ordered_reasons = list(SURVEY_EXCLUDE_REASON_ORDER)
    for extra_r in sorted(reason_counts.keys()):
        if extra_r not in ordered_reasons:
            ordered_reasons.append(extra_r)
    for reason in ordered_reasons:
        cnt = reason_counts.get(reason, 0)
        if cnt == 0 and reason not in SURVEY_EXCLUDE_REASON_ORDER:
            continue
        pct = round(cnt / len(survey_excluded_all) * 100, 1) if survey_excluded_all else 0.0
        ws1.append([reason, cnt, pct])
    ws1.append(["합계 (설문제외 전체)", len(survey_excluded_all), 100.0 if survey_excluded_all else 0.0])

    chart = BarChart()
    chart.title = "세부 분야별 슬립테크 기업 분포"
    chart.y_axis.title = "기업 수"
    data_ref = Reference(ws1, min_col=2, max_col=4, min_row=cat_start, max_row=cat_start + len(CATEGORY_LABELS))
    cats_ref = Reference(ws1, min_col=1, min_row=cat_start + 1, max_row=cat_start + len(CATEGORY_LABELS))
    chart.add_data(data_ref, titles_from_data=True)
    chart.set_categories(cats_ref)
    chart.width = 16
    chart.height = 10
    ws1.add_chart(chart, "F3")
    _auto_fit_columns(ws1)

    # Sheet 2: 기업 마스터 DB (설문대상/설문제외 구분 및 사유 포함)
    ws2 = wb.create_sheet("2_기업마스터DB")
    ws2.append([
        "연번", "기업명", "설문대상구분", "설문제외사유",
        "사업자등록번호", "대표자", "시도", "시군구", "본사주소",
        "기업규모", "주력분야", "사업화단계", "주요기술및사업특징",
        "핵심기술", "생산제품", "특허건수", "인증·인허가", "R&D실적",
        "해외진출경험", "진출희망국가", "국제협력의향", "해외실증적합도",
        "슬립테크활동여부", "AI적합도점수", "확보출처(발굴처별)", "홈페이지", "회사전화번호", "회사이메일",
    ])
    _style_header(ws2)
    for idx, c in enumerate(companies, start=1):
        src_str = " / ".join(
            f"[{r.get('channel','')}] {r.get('label','')}" for r in (c.discovery_sources or [])
        ) or c.data_source
        is_ex = bool(c.survey_excluded)
        ws2.append([
            c.seq_no or idx,
            c.name,
            "설문제외" if is_ex else "설문대상",
            (c.survey_exclude_reason or "") if is_ex else "",
            c.business_reg_no or "", c.ceo_name, c.region_sido, c.region_sigungu,
            c.address, SIZE_LABELS.get(c.company_size, c.company_size),
            CATEGORY_LABELS.get(c.primary_category, c.primary_category),
            STAGE_LABELS.get(c.business_stage, c.business_stage),
            c.business_features, c.core_tech, c.main_products, c.patent_count, c.certifications, c.rnd_track_record,
            "있음" if c.has_global_exp else "없음", c.target_countries,
            c.international_interest, c.global_fit_score,
            ACTIVITY_LABELS.get(c.activity_status, c.activity_status), c.sleeptech_relevance_score,
            src_str, c.website, c.company_phone or c.contact_phone, c.company_email or c.contact_email,
        ])
        if is_ex:
            cur_row = ws2.max_row
            for cell in ws2[cur_row]:
                cell.fill = EXCLUDED_ROW_FILL
            ws2.cell(row=cur_row, column=3).font = EXCLUDED_CELL_FONT
            ws2.cell(row=cur_row, column=4).font = EXCLUDED_CELL_FONT
    ws2.auto_filter.ref = ws2.dimensions
    _auto_fit_columns(ws2)

    # Sheet 3: 슬립테크 기업활동 검증 근거
    ws3 = wb.create_sheet("3_활동여부검증")
    ws3.append([
        "기업명", "설문대상구분", "설문제외사유",
        "활동판정", "AI적합도(0~100)", "홈페이지·제품확인", "최근3년특허",
        "최근3년R&D", "협회·전시회참가", "정상영업확인", "검증근거메모", "활동검증 제외사유", "검증자",
    ])
    _style_header(ws3)
    for c in companies:
        chk = c.evidence_checklist or {}
        is_ex = bool(c.survey_excluded)
        ws3.append([
            c.name,
            "설문제외" if is_ex else "설문대상",
            (c.survey_exclude_reason or "") if is_ex else "",
            ACTIVITY_LABELS.get(c.activity_status, c.activity_status),
            c.sleeptech_relevance_score,
            "O" if chk.get("homepage_product") else "X",
            "O" if chk.get("patent_recent_3y") else "X",
            "O" if chk.get("rnd_recent_3y") else "X",
            "O" if chk.get("association_or_exhibition") else "X",
            "O" if chk.get("active_business_status") else "X",
            c.activity_evidence_note,
            c.exclusion_reason,
            c.verified_by,
        ])
        if is_ex:
            cur_row = ws3.max_row
            for cell in ws3[cur_row]:
                cell.fill = EXCLUDED_ROW_FILL
            ws3.cell(row=cur_row, column=2).font = EXCLUDED_CELL_FONT
            ws3.cell(row=cur_row, column=3).font = EXCLUDED_CELL_FONT
    ws3.auto_filter.ref = ws3.dimensions
    _auto_fit_columns(ws3)

    # Sheet 4: 수요조사(설문) 응답 데이터 (구글 설문지 Q1~Q19 전 문항)
    ws4 = wb.create_sheet("4_설문응답데이터")
    ws4.append([
        "기업명(Q2-1)", "설문대상구분", "설문제외사유",
        "설립연도(Q2-2)", "본사소재지(Q2-3)",
        "2024매출(Q2-5)", "2025매출(Q2-5)", "2026예상매출(Q2-5)",
        "총인원(Q2-6)", "슬립테크인원(Q2-6)", "기업규모(Q3)",
        "응답자(Q1-1)", "직위(Q1-2)", "부서(Q2-4)", "회사전화(Q1-3)", "휴대폰(Q1-4)", "이메일(Q1-5)",
        "주력분야(Q4)", "추가분야(Q5)", "주력제품명(Q6-1)", "핵심기술설명(Q6-2)",
        "사업화단계(Q7)", "인증·지식재산권(Q8)", "시급애로사항(Q10)", "인증임상애로(Q11)",
        "정부사업참여(Q12)", "개선건의(Q12-1)", "해외진출경험(Q13)",
        "기진출지역(Q14-1)", "진출계획지역(Q14-2)", "해외핵심수요(Q15)",
        "지원사업참여의향(Q16)", "희망프로그램(Q17)", "산학연병협력(Q18)", "기타의견(Q19)",
        "개인정보동의", "응답채널",
    ])
    _style_header(ws4)
    for inv in filtered_submitted_invs:
        r = inv.response
        a = decrypt_answers_dict(r.answers_json, mask_pii=False)
        rev = a.get("q1_4_revenue_grid") or {}
        stf = a.get("q1_5_staff_grid") or {}
        dept = a.get("q3_3_department", "")
        if dept == "기타" and a.get("q3_3_department_other"):
            dept = f"기타({a.get('q3_3_department_other')})"
        is_ex = bool(inv.company and inv.company.survey_excluded)
        ws4.append([
            a.get("q1_1_company_name") or (inv.company.name if inv.company else ""),
            "설문제외" if is_ex else "설문대상",
            (inv.company.survey_exclude_reason or "") if is_ex and inv.company else "",
            a.get("q1_2_founded_year", ""),
            a.get("q1_3_region", ""),
            rev.get("2024년 연간 매출액", ""),
            rev.get("2025년 연간 매출액", ""),
            rev.get("2026년 연간 예상 매출액", ""),
            stf.get("총 인원", ""),
            stf.get("슬립테크 종사 인원", ""),
            a.get("q2_company_size", ""),
            a.get("q3_1_name") or r.respondent_name,
            a.get("q3_2_position") or r.respondent_position,
            dept,
            a.get("q3_4_company_phone") or decrypt_pii(r.respondent_phone),
            a.get("q3_5_mobile", ""),
            a.get("q3_6_email") or decrypt_pii(r.respondent_email),
            a.get("q4_primary_category") or CATEGORY_LABELS.get(r.confirmed_category, r.confirmed_category),
            ", ".join(a.get("q5_secondary_categories") or []),
            a.get("q6_1_product_name", ""),
            a.get("q6_2_tech_desc") or r.core_products_text,
            a.get("q7_stage") or STAGE_LABELS.get(r.confirmed_stage, r.confirmed_stage),
            ", ".join(a.get("q8_certs_ip") or []),
            ", ".join(a.get("q10_urgent_pains") or [PAIN_POINT_LABELS.get(p, p) for p in (r.pain_points or [])]),
            a.get("q11_cert_clinical_detail") or r.cert_clinical_issues,
            a.get("q12_gov_exp", ""),
            a.get("q12_1_gov_feedback") or r.pain_point_detail,
            a.get("q13_global_exp") or ("진출 경험 있음" if r.has_global_exp else "계획 없음"),
            ", ".join(a.get("q14_1_current_regions") or []),
            ", ".join(a.get("q14_2_planned_regions") or (r.target_regions or [])),
            ", ".join(a.get("q15_global_demands") or (r.global_demands or [])),
            a.get("q16_program_interest") or r.program_interest,
            ", ".join(a.get("q17_preferred_programs") or []),
            a.get("q18_collab_demand", ""),
            a.get("q19_other_opinions") or r.needed_supports,
            a.get("privacy_consent", ""),
            r.submitted_channel,
        ])
    _auto_fit_columns(ws4)

    # Sheet 5: 국제협력·해외실증 유망기업
    ws5 = wb.create_sheet("5_해외실증유망기업")
    ws5.append([
        "순위", "기업명", "설문대상구분", "주력분야", "소재지", "사업화단계", "해외실증적합도",
        "특허수", "보유인증", "진출희망국가", "국제협력의향", "핵심기술",
    ])
    _style_header(ws5)
    for rank, c in enumerate(global_candidates, start=1):
        ws5.append([
            rank, c.name,
            "설문제외" if bool(c.survey_excluded) else "설문대상",
            CATEGORY_LABELS.get(c.primary_category, c.primary_category),
            f"{c.region_sido} {c.region_sigungu}".strip(),
            STAGE_LABELS.get(c.business_stage, c.business_stage),
            c.global_fit_score, c.patent_count, c.certifications,
            c.target_countries, c.international_interest, c.core_tech,
        ])
    _auto_fit_columns(ws5)

    # Sheet 6: 설문제외 기업 전용 목록
    ws6 = wb.create_sheet("6_설문제외기업")
    ws6.append([
        "연번", "기업명", "설문제외사유", "사업자등록번호", "대표자",
        "기업규모", "주력분야", "소재지", "전체주소", "회사전화번호", "회사이메일", "슬립테크활동여부",
    ])
    _style_header(ws6)
    for idx, c in enumerate(survey_excluded_all, start=1):
        ws6.append([
            c.seq_no or idx,
            c.name,
            c.survey_exclude_reason or "",
            c.business_reg_no or "",
            c.ceo_name,
            SIZE_LABELS.get(c.company_size, c.company_size),
            CATEGORY_LABELS.get(c.primary_category, c.primary_category),
            c.region_sido,
            c.address,
            c.company_phone or c.contact_phone,
            c.company_email or c.contact_email,
            ACTIVITY_LABELS.get(c.activity_status, c.activity_status),
        ])
        cur_row = ws6.max_row
        ws6.cell(row=cur_row, column=3).font = EXCLUDED_CELL_FONT
    ws6.auto_filter.ref = ws6.dimensions
    _auto_fit_columns(ws6)

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
