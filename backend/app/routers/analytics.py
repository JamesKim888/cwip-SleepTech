from collections import Counter, defaultdict
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session, selectinload

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import Company, DiscoveryCandidate, SurveyInvitation, User
from app.services.scoring_service import (
    ACTIVITY_LABELS,
    CATEGORY_LABELS,
    PAIN_POINT_LABELS,
    SIZE_LABELS,
    STAGE_LABELS,
)

router = APIRouter(prefix="/api/analytics", tags=["analytics"])

Q1_4_REVENUE_ROWS = ["2024년 연간 매출액", "2025년 연간 매출액", "2026년 연간 예상 매출액"]
Q1_4_REVENUE_COLS = [
    "5억 미만", "5억~10억 미만", "10억~30억 미만", "30억~50억 미만",
    "50억~100억 미만", "100억~300억 미만", "300억~500억 미만", "500억 이상",
]
Q1_5_STAFF_ROWS = ["총 인원", "슬립테크 종사 인원"]
Q1_5_STAFF_COLS = [
    "10명 이하", "11명~30명", "31명~50명", "51명~100명",
    "101명~300명", "301명~499명", "500명 이상",
]
Q2_SIZES = ["대기업", "중견기업", "중소기업", "스타트업/벤처", "기타"]
Q4_CATEGORIES = [
    "스마트 침구·수면환경 개선",
    "AI·뇌과학·수면 소프트웨어",
    "수면장애 진단·치료 의료기기",
    "수면 건기식·바이오·치유소재",
    "수면 측정·모니터링 센서/기기",
    "기타 연관 산업",
]
Q7_STAGES = [
    "기초 연구·아이디어 기획 단계",
    "R&D 및 시제품 제작 단계",
    "임상·실증 및 인증·인허가 추진 단계",
    "국내 상용화(출시·판매) 단계",
    "해외 진출 및 글로벌 사업화 단계",
]
Q8_CERTS = [
    "국내 특허 등록/출원",
    "해외 특허 등록/출원",
    "식약처(MFDS) 의료기기/DTx 인허가",
    "식약처 건강기능식품 개별인정",
    "KC / ISO / GMP 등 품질인증",
    "FDA / CE 등 해외 인증",
    "해당 없음",
]
Q9_ROWS = [
    "R&D 자금 및 연구개발 인력 확보",
    "시제품 제작 및 시험·평가",
    "임상·실증 및 데이터 확보·활용",
    "국내외 인증·인허가 절차 및 비용",
    "판로 개척 및 마케팅·홍보",
    "해외 파트너 발굴 및 현지화",
]
Q10_PAINS = [
    "R&D 및 기술 고도화 자금 부족",
    "병원 연계 임상·실증 기회 부족",
    "수면 데이터 확보·표준화 및 AI 학습 환경",
    "국내외 인증·인허가 기간 및 비용 부담",
    "해외 시장 정보·바이어·파트너 부족",
    "전문 인력(AI·임상·규제 등) 부족",
    "기타",
]
Q13_EXP = ["진출 경험 있음", "준비 중", "계획 없음"]
Q14_REGIONS = [
    "북미 (미국, 캐나다)", "남미", "유럽 (독일, 영국 등)", "일본",
    "중국·중화권", "동남아시아", "중동", "아프리카", "기타",
]
Q15_DEMANDS = [
    "해외 파트너 발굴", "현지 실증 (PoC)", "기술협력 (공동 R&D 등)",
    "판로개척 (마케팅·전시회·수출)", "해외 인증·인허가 취득", "해당 없음",
]
Q16_INTEREST = ["적극참여희망", "조건부검토", "참여의향낮음"]
Q16_LEGACY_NORMALIZE = {
    "1 적극참여희망": "적극참여희망",
    "2 조건부검토": "조건부검토",
    "3 참여의향낮음": "참여의향낮음",
    "1_적극참여희망": "적극참여희망",
    "2_조건부검토": "조건부검토",
    "3_참여의향낮음": "참여의향낮음",
}
Q17_PROGRAMS = [
    "해외 현지 실증(PoC) 및 테스트베드 지원",
    "서울대학교병원·삼성병원 등 국내외 병원 연계 임상·검증",
    "KTC 등 시험·평가·국내외 인증·인허가 취득 지원",
    "AI 고도화 및 수면 데이터 활용 기술협력 지원",
    "해외 바이어·파트너 매칭 및 글로벌 전시회 참가",
    "시제품 제작·고도화 및 사업화 자금 지원",
]
Q18_COLLAB = [
    "적극 희망 (임상·시험·AI 공동 R&D 등)",
    "조건부 희망 (구체적 과제에 따라 검토)",
    "현재 계획 없음",
]


def _pct(cnt: int, denom: int) -> float:
    return round((cnt / denom) * 100, 1) if denom > 0 else 0.0


def _dist_list(counter: Counter, order: list[str] | None, denom: int) -> list[dict]:
    if order:
        return [
            {"label": label, "count": counter.get(label, 0), "ratio": _pct(counter.get(label, 0), denom)}
            for label in order
        ]
    return [
        {"label": label, "count": cnt, "ratio": _pct(cnt, denom)}
        for label, cnt in counter.most_common()
    ]


def compute_survey_item_analytics(
    db: Session,
    category_q4: str = "",
    company_size_q2: str = "",
    stage_q7: str = "",
    interest_q16: str = "",
) -> dict:
    """과업지시서 보고서 작성용 구글 설문지 Q1~Q19 항목별·교차 분석 데이터 집계."""
    invs = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company), selectinload(SurveyInvitation.response))
        .all()
    )
    all_submitted = [i for i in invs if i.status == "SUBMITTED" and i.response is not None]

    def _get_ans(inv: SurveyInvitation) -> dict:
        r = inv.response
        a = dict(r.answers_json or {})
        c = inv.company
        if not a.get("q1_1_company_name") and c:
            a["q1_1_company_name"] = c.name
        if not a.get("q4_primary_category"):
            a["q4_primary_category"] = CATEGORY_LABELS.get(r.confirmed_category, r.confirmed_category or "")
        if not a.get("q7_stage"):
            a["q7_stage"] = STAGE_LABELS.get(r.confirmed_stage, r.confirmed_stage or "")
        if not a.get("q16_program_interest"):
            rev_int = {"HIGH": "적극참여희망", "MEDIUM": "조건부검토", "LOW": "참여의향낮음"}
            a["q16_program_interest"] = rev_int.get(r.program_interest, r.program_interest or "")
        else:
            a["q16_program_interest"] = Q16_LEGACY_NORMALIZE.get(a["q16_program_interest"], a["q16_program_interest"])
        return a

    norm_interest_q16 = Q16_LEGACY_NORMALIZE.get(interest_q16, interest_q16) if interest_q16 else ""

    # 필터 적용
    filtered: list[tuple[SurveyInvitation, dict]] = []
    for inv in all_submitted:
        a = _get_ans(inv)
        if category_q4 and a.get("q4_primary_category") != category_q4:
            continue
        if company_size_q2 and a.get("q2_company_size") != company_size_q2:
            continue
        if stage_q7 and a.get("q7_stage") != stage_q7:
            continue
        if norm_interest_q16 and a.get("q16_program_interest") != norm_interest_q16:
            continue
        filtered.append((inv, a))

    n = len(filtered)

    # Counters
    c_founded = Counter()
    c_region = Counter()
    c_size = Counter()
    c_dept = Counter()
    c_rev = {row: Counter() for row in Q1_4_REVENUE_ROWS}
    c_staff = {row: Counter() for row in Q1_5_STAFF_ROWS}

    c_q4 = Counter()
    c_q5 = Counter()
    c_q7 = Counter()
    c_q8 = Counter()

    q9_scores: dict[str, list[int]] = {row: [] for row in Q9_ROWS}
    q9_dist: dict[str, Counter] = {row: Counter() for row in Q9_ROWS}
    c_q10 = Counter()
    c_q12 = Counter()

    c_q13 = Counter()
    c_q14_1 = Counter()
    c_q14_2 = Counter()
    c_q15 = Counter()
    c_q16 = Counter()
    c_q17 = Counter()
    c_q18 = Counter()

    # Cross-tabs
    ct_size_int: dict[str, Counter] = defaultdict(Counter)
    ct_cat_stage: dict[str, Counter] = defaultdict(Counter)
    ct_cat_int: dict[str, Counter] = defaultdict(Counter)
    ct_stage_prog: dict[str, Counter] = defaultdict(Counter)

    open_ended: list[dict] = []

    for inv, a in filtered:
        # PART 1
        fy_raw = str(a.get("q1_2_founded_year") or "").strip()
        try:
            fy = int("".join(ch for ch in fy_raw if ch.isdigit())[:4])
            if fy <= 2010:
                c_founded["2010년 이전"] += 1
            elif fy <= 2015:
                c_founded["2011~2015년"] += 1
            elif fy <= 2020:
                c_founded["2016~2020년"] += 1
            else:
                c_founded["2021~2026년"] += 1
        except Exception:
            c_founded["미기재"] += 1

        if a.get("q1_3_region"):
            c_region[a["q1_3_region"]] += 1
        if a.get("q2_company_size"):
            c_size[a["q2_company_size"]] += 1
        if a.get("q3_3_department"):
            c_dept[a["q3_3_department"]] += 1

        rev_grid = a.get("q1_4_revenue_grid") or {}
        for r in Q1_4_REVENUE_ROWS:
            if rev_grid.get(r):
                c_rev[r][rev_grid[r]] += 1

        staff_grid = a.get("q1_5_staff_grid") or {}
        for r in Q1_5_STAFF_ROWS:
            if staff_grid.get(r):
                c_staff[r][staff_grid[r]] += 1

        # PART 2
        q4 = a.get("q4_primary_category") or ""
        q7 = a.get("q7_stage") or ""
        q2 = a.get("q2_company_size") or ""
        q16 = a.get("q16_program_interest") or ""

        if q4:
            c_q4[q4] += 1
        for x in (a.get("q5_secondary_categories") or []):
            c_q5[x] += 1
        if q7:
            c_q7[q7] += 1
        for x in (a.get("q8_certs_ip") or []):
            c_q8[x] += 1

        # PART 3
        sev_grid = a.get("q9_severity_grid") or {}
        for r in Q9_ROWS:
            raw_v = sev_grid.get(r)
            if raw_v is not None and str(raw_v).strip():
                digits = "".join(ch for ch in str(raw_v)[:2] if ch.isdigit())
                if digits:
                    val = int(digits)
                    q9_scores[r].append(val)
                    q9_dist[r][val] += 1

        for x in (a.get("q10_urgent_pains") or []):
            c_q10[x] += 1
        if a.get("q12_gov_exp"):
            c_q12[a["q12_gov_exp"]] += 1

        # PART 4
        if a.get("q13_global_exp"):
            c_q13[a["q13_global_exp"]] += 1
        for x in (a.get("q14_1_current_regions") or []):
            c_q14_1[x] += 1
        for x in (a.get("q14_2_planned_regions") or []):
            c_q14_2[x] += 1
        for x in (a.get("q15_global_demands") or []):
            c_q15[x] += 1
        if q16:
            c_q16[q16] += 1
        for x in (a.get("q17_preferred_programs") or []):
            c_q17[x] += 1
            if q7:
                ct_stage_prog[q7][x] += 1
        if a.get("q18_collab_demand"):
            c_q18[a["q18_collab_demand"]] += 1

        # Cross-tabs
        if q2 and q16:
            ct_size_int[q2][q16] += 1
        if q4 and q7:
            ct_cat_stage[q4][q7] += 1
        if q4 and q16:
            ct_cat_int[q4][q16] += 1

        # 주관식 응답 모음 (보고서 인용용)
        open_ended.append(
            {
                "company_id": inv.company_id,
                "company_name": inv.company.name if inv.company else a.get("q1_1_company_name", ""),
                "q4_category": q4,
                "q2_size": q2,
                "q7_stage": q7,
                "q16_interest": q16,
                "q6_1_product_name": a.get("q6_1_product_name", ""),
                "q6_2_tech_desc": a.get("q6_2_tech_desc") or inv.response.core_products_text or "",
                "q11_cert_clinical_detail": a.get("q11_cert_clinical_detail") or inv.response.cert_clinical_issues or "",
                "q12_gov_exp": a.get("q12_gov_exp", ""),
                "q12_1_gov_feedback": a.get("q12_1_gov_feedback") or inv.response.pain_point_detail or "",
                "q19_other_opinions": a.get("q19_other_opinions") or inv.response.needed_supports or "",
            }
        )

    # Q1-4 매출 구간별 연도 비교 테이블/차트
    q1_4_chart = [
        {
            "bracket": col,
            "y2024": c_rev["2024년 연간 매출액"].get(col, 0),
            "y2025": c_rev["2025년 연간 매출액"].get(col, 0),
            "y2026": c_rev["2026년 연간 예상 매출액"].get(col, 0),
        }
        for col in Q1_4_REVENUE_COLS
    ]

    # Q1-5 인원 구간 비교
    q1_5_chart = [
        {
            "bracket": col,
            "total_staff": c_staff["총 인원"].get(col, 0),
            "sleep_staff": c_staff["슬립테크 종사 인원"].get(col, 0),
        }
        for col in Q1_5_STAFF_COLS
    ]

    # Q9 심각도 5점 평균 및 4~5점 고위험 비중
    q9_summary = []
    for r in Q9_ROWS:
        scores = q9_scores[r]
        avg = round(sum(scores) / len(scores), 2) if scores else 0.0
        high_cnt = sum(1 for s in scores if s >= 4)
        q9_summary.append(
            {
                "item": r,
                "avg_score": avg,
                "high_count": high_cnt,
                "high_ratio": _pct(high_cnt, len(scores)),
                "n": len(scores),
                "dist": {str(k): q9_dist[r].get(k, 0) for k in range(1, 6)},
            }
        )
    q9_summary.sort(key=lambda x: x["avg_score"], reverse=True)

    # Q14-1 현재 vs Q14-2 향후 진출국 비교
    q14_compare = [
        {
            "region": reg,
            "current_count": c_q14_1.get(reg, 0),
            "current_ratio": _pct(c_q14_1.get(reg, 0), n),
            "planned_count": c_q14_2.get(reg, 0),
            "planned_ratio": _pct(c_q14_2.get(reg, 0), n),
        }
        for reg in Q14_REGIONS
    ]

    # 교차분석 테이블 빌더
    def _build_ct(row_keys: list[str], col_keys: list[str], data_map: dict[str, Counter]) -> dict:
        rows = []
        for rk in row_keys:
            row = {"row_label": rk, "total": 0}
            for ck in col_keys:
                v = data_map[rk].get(ck, 0)
                row[ck] = v
                row["total"] += v
            rows.append(row)
        return {"columns": col_keys, "rows": rows}

    # 보고서 초안 자동 생성 문구 (한글 보고서 복사·붙여넣기용)
    top_size = c_size.most_common(1)[0] if c_size else ("-", 0)
    top_region = c_region.most_common(1)[0] if c_region else ("-", 0)
    top_q4 = c_q4.most_common(1)[0] if c_q4 else ("-", 0)
    top_q7 = c_q7.most_common(1)[0] if c_q7 else ("-", 0)
    top_q8 = c_q8.most_common(1)[0] if c_q8 else ("-", 0)
    top_q9 = q9_summary[0] if q9_summary else {"item": "-", "avg_score": 0, "high_ratio": 0}
    top_q10 = c_q10.most_common(2)
    top_q14_2 = sorted(q14_compare, key=lambda x: x["planned_count"], reverse=True)[:3]
    top_q17 = c_q17.most_common(2)
    high_int_cnt = c_q16.get("적극참여희망", 0)
    collab_high_cnt = c_q18.get("적극 희망 (임상·시험·AI 공동 R&D 등)", 0)

    draft_part1 = (
        f"본 수요조사 응답기업 총 {n}개사를 분석한 결과, 기업 규모별로는 '{top_size[0]}'이 "
        f"{top_size[1]}개사({_pct(top_size[1], n)}%)로 가장 높은 비중을 차지하였으며, "
        f"소재지별로는 '{top_region[0]}'이 {top_region[1]}개사({_pct(top_region[1], n)}%)로 최다 분포를 보였다."
    )
    draft_part2 = (
        f"슬립테크 5대 주력 분야(Q4)는 '{top_q4[0]}'({top_q4[1]}개사, {_pct(top_q4[1], n)}%)가 가장 높았으며, "
        f"사업화 단계(Q7)는 '{top_q7[0]}'({top_q7[1]}개사, {_pct(top_q7[1], n)}%) 비중이 가장 컸다. "
        f"인증·지식재산권(Q8)은 '{top_q8[0]}'({top_q8[1]}개사, {_pct(top_q8[1], n)}%) 보유율이 가장 높게 나타났다."
    )
    q10_str = ", ".join(f"'{k}'({v}건, {_pct(v, n)}%)" for k, v in top_q10) or "데이터 집계 중"
    draft_part3 = (
        f"분야별 애로사항 심각도(Q9, 5점 척도)에서는 '{top_q9['item']}'이 평균 {top_q9['avg_score']}점"
        f"(심각 응답 4~5점 비중 {top_q9['high_ratio']}%)으로 가장 높게 평가되었다. "
        f"가장 시급히 해결이 필요한 애로사항(Q10, 복수응답)으로는 {q10_str} 순으로 응답이 집중되었다."
    )
    q14_str = ", ".join(f"{r['region']}({r['planned_count']}개사, {r['planned_ratio']}%)" for r in top_q14_2 if r["planned_count"] > 0) or "집계 중"
    q17_str = ", ".join(f"'{k}'({v}건, {_pct(v, n)}%)" for k, v in top_q17) or "집계 중"
    draft_part4 = (
        f"향후 해외 진출 희망 지역(Q14-2)은 {q14_str} 순으로 나타났으며, "
        f"AI 기반 슬립테크 국제협력·해외실증 지원사업(Q16)에 '적극 참여 희망' 의사를 밝힌 기업이 "
        f"{high_int_cnt}개사({_pct(high_int_cnt, n)}%)에 달했다. "
        f"우선 희망 지원 프로그램(Q17)은 {q17_str} 순으로 수요가 높았으며, "
        f"산·학·연·병 협력(Q18) 적극 희망 기업은 {collab_high_cnt}개사({_pct(collab_high_cnt, n)}%)로 조사되었다."
    )

    eligible_invs = [i for i in invs if not (i.company and bool(i.company.survey_excluded))]
    return {
        "meta": {
            "total_invitations": len(eligible_invs),
            "total_submitted": len(all_submitted),
            "filtered_count": n,
            "response_rate": _pct(len(all_submitted), len(eligible_invs)),
            "filter_options": {
                "categories": Q4_CATEGORIES,
                "sizes": Q2_SIZES,
                "stages": Q7_STAGES,
                "interests": Q16_INTEREST,
            },
        },
        "part1": {
            "q1_2_founded": _dist_list(c_founded, ["2010년 이전", "2011~2015년", "2016~2020년", "2021~2026년", "미기재"], n),
            "q1_3_regions": _dist_list(c_region, None, n),
            "q1_4_revenue": q1_4_chart,
            "q1_5_staff": q1_5_chart,
            "q2_sizes": _dist_list(c_size, Q2_SIZES, n),
            "q3_3_departments": _dist_list(c_dept, None, n),
        },
        "part2": {
            "q4_primary_category": _dist_list(c_q4, Q4_CATEGORIES, n),
            "q5_secondary_category": _dist_list(c_q5, None, n),
            "q7_stage": _dist_list(c_q7, Q7_STAGES, n),
            "q8_certs_ip": _dist_list(c_q8, Q8_CERTS, n),
        },
        "part3": {
            "q9_severity": q9_summary,
            "q10_urgent_pains": _dist_list(c_q10, Q10_PAINS, n),
            "q12_gov_exp": _dist_list(c_q12, ["참여 경험 있음", "참여 경험 없음"], n),
        },
        "part4": {
            "q13_global_exp": _dist_list(c_q13, Q13_EXP, n),
            "q14_regions_compare": q14_compare,
            "q15_global_demands": _dist_list(c_q15, Q15_DEMANDS, n),
            "q16_program_interest": _dist_list(c_q16, Q16_INTEREST, n),
            "q17_preferred_programs": _dist_list(c_q17, Q17_PROGRAMS, n),
            "q18_collab_demand": _dist_list(c_q18, Q18_COLLAB, n),
        },
        "cross_tabs": {
            "size_x_interest": _build_ct(Q2_SIZES, Q16_INTEREST, ct_size_int),
            "category_x_stage": _build_ct(Q4_CATEGORIES, Q7_STAGES, ct_cat_stage),
            "category_x_interest": _build_ct(Q4_CATEGORIES, Q16_INTEREST, ct_cat_int),
            "stage_x_program": _build_ct(Q7_STAGES, Q17_PROGRAMS, ct_stage_prog),
        },
        "open_ended": open_ended,
        "report_draft_snippets": {
            "part1": draft_part1,
            "part2": draft_part2,
            "part3": draft_part3,
            "part4": draft_part4,
            "full_summary": f"[1. 기업 일반현황]\n{draft_part1}\n\n[2. 기술·제품 및 사업화 현황]\n{draft_part2}\n\n[3. R&D·인증·사업화 애로사항]\n{draft_part3}\n\n[4. 해외 진출 및 국제협력·지원 수요]\n{draft_part4}",
        },
    }


@router.get("/survey-items")
def get_survey_item_analytics(
    category_q4: str = Query(""),
    company_size_q2: str = Query(""),
    stage_q7: str = Query(""),
    interest_q16: str = Query(""),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """구글 설문지 Q1~Q19 문항별 정량·교차 분석 및 보고서 초안 서술문 반환."""
    return compute_survey_item_analytics(
        db=db,
        category_q4=category_q4,
        company_size_q2=company_size_q2,
        stage_q7=stage_q7,
        interest_q16=interest_q16,
    )


@router.get("/overview")
def get_analytics_overview(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    companies = db.query(Company).order_by(Company.global_fit_score.desc()).all()
    invs = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.response), selectinload(SurveyInvitation.company))
        .all()
    )
    pending_candidates = db.query(DiscoveryCandidate).filter(DiscoveryCandidate.review_status == "PENDING").count()

    total = len(companies)
    active_list = [c for c in companies if c.activity_status == "ACTIVE_SLEEPTECH"]
    review_list = [c for c in companies if c.activity_status in ("NEEDS_REVIEW", "UNVERIFIED")]
    excluded_list = [c for c in companies if c.activity_status in ("NON_SLEEPTECH", "INACTIVE")]
    eligible_invs = [i for i in invs if not (i.company and bool(i.company.survey_excluded))]
    submitted_invs = [i for i in invs if i.status == "SUBMITTED" and i.response is not None]
    submitted_company_ids = {i.company_id for i in submitted_invs}
    # 국제협력·해외실증 유망기업(65점+)은 설문조사 응답 완료 기업 기준으로만 집계
    global_candidates = [
        c for c in active_list
        if c.id in submitted_company_ids and c.global_fit_score >= 65
    ]

    # 모수 검증 퍼널 (과업지시서 + 슬립테크 활동여부 검증 핵심 KPI)
    funnel = [
        {"stage": "총 확보·등록 기업", "count": total, "ratio": 100.0 if total else 0.0},
        {
            "stage": "슬립테크 활동 확인(적합)",
            "count": len(active_list),
            "ratio": round(len(active_list) / total * 100, 1) if total else 0.0,
        },
        {
            "stage": "수요조사(설문) 응답 완료",
            "count": len(submitted_invs),
            "ratio": round(len(submitted_invs) / max(1, len(eligible_invs)) * 100, 1) if eligible_invs else 0.0,
        },
        {
            "stage": "해외실증·국제협력 유망(65점+)",
            "count": len(global_candidates),
            "ratio": round(len(global_candidates) / max(1, len(submitted_invs)) * 100, 1) if submitted_invs else 0.0,
        },
    ]

    # 분야/지역/규모/사업화단계 분포 (활동 확인 기업 기준 + 전체 비교)
    cat_active = Counter(c.primary_category for c in active_list)
    cat_all = Counter(c.primary_category for c in companies)
    by_category = [
        {
            "code": code,
            "label": label,
            "active_count": cat_active.get(code, 0),
            "total_count": cat_all.get(code, 0),
        }
        for code, label in CATEGORY_LABELS.items()
    ]

    region_counter = Counter(c.region_sido or "미확인" for c in active_list)
    by_region = [{"region": r, "count": cnt} for r, cnt in region_counter.most_common()]

    # 사업화 단계 분포는 설문조사 응답 완료 기업 기준으로만 집계
    stage_counter = Counter(
        (i.response.confirmed_stage or (i.company.business_stage if i.company else ""))
        for i in submitted_invs
        if i.response
    )
    by_stage = [
        {"code": code, "label": label, "count": stage_counter.get(code, 0)}
        for code, label in STAGE_LABELS.items()
    ]

    size_counter = Counter(c.company_size for c in active_list)
    by_size = [
        {"code": code, "label": label, "count": size_counter.get(code, 0)}
        for code, label in SIZE_LABELS.items()
    ]

    activity_counter = Counter(c.activity_status for c in companies)
    by_activity = [
        {"code": code, "label": label, "count": activity_counter.get(code, 0)}
        for code, label in ACTIVITY_LABELS.items()
    ]

    # 설문 애로사항 / 해외진출 수요 / 진출희망지역 집계
    pain_counter: Counter = Counter()
    demand_counter: Counter = Counter()
    target_region_counter: Counter = Counter()
    interest_counter: Counter = Counter()
    for inv in submitted_invs:
        r = inv.response
        for p in (r.pain_points or []):
            pain_counter[p] += 1
        for d in (r.global_demands or []):
            demand_counter[d] += 1
        for reg in (r.target_regions or []):
            target_region_counter[reg] += 1
        interest_counter[r.program_interest] += 1

    pain_points = [
        {"code": k, "label": PAIN_POINT_LABELS.get(k, k), "count": cnt}
        for k, cnt in pain_counter.most_common()
    ]
    global_demands = [{"label": k, "count": cnt} for k, cnt in demand_counter.most_common()]
    target_regions = [{"label": k, "count": cnt} for k, cnt in target_region_counter.most_common()]

    # 기업규모 × 사업화단계 교차분석 매트릭스 (설문조사 응답 완료 기업 기준)
    q2_size_normalize = {
        "스타트업/벤처": "스타트업",
        "스타트업": "스타트업",
        "중소기업": "중소기업",
        "중견기업": "중견기업",
        "대기업": "대기업",
    }
    cross_matrix: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for inv in submitted_invs:
        r = inv.response
        c = inv.company
        ans = r.answers_json or {}
        raw_q2 = str(ans.get("q2_company_size") or "").strip()
        size_label = q2_size_normalize.get(raw_q2) or (
            SIZE_LABELS.get(c.company_size, c.company_size) if c else "중소기업"
        )
        stage_code = r.confirmed_stage or (c.business_stage if c else "")
        stage_label = STAGE_LABELS.get(stage_code, stage_code)
        if stage_label in STAGE_LABELS.values():
            cross_matrix[size_label][stage_label] += 1

    cross_rows = []
    stage_names = list(STAGE_LABELS.values())
    for size_name in SIZE_LABELS.values():
        row: dict = {"size": size_name, "total": 0}
        for st in stage_names:
            val = cross_matrix[size_name].get(st, 0)
            row[st] = val
            row["total"] += val
        cross_rows.append(row)

    top_global_companies = [
        {
            "id": c.id,
            "name": c.name,
            "primary_category": CATEGORY_LABELS.get(c.primary_category, c.primary_category),
            "region": f"{c.region_sido} {c.region_sigungu}".strip(),
            "business_stage": STAGE_LABELS.get(c.business_stage, c.business_stage),
            "global_fit_score": c.global_fit_score,
            "sleeptech_relevance_score": c.sleeptech_relevance_score,
            "patent_count": c.patent_count,
            "certifications": c.certifications,
            "target_countries": c.target_countries,
            "international_interest": c.international_interest,
        }
        for c in global_candidates[:15]
    ]

    return {
        "kpis": {
            "total_companies": total,
            "active_sleeptech": len(active_list),
            "needs_review": len(review_list),
            "excluded_companies": len(excluded_list),
            "pending_discovery_candidates": pending_candidates,
            "survey_invitations": len(eligible_invs),
            "survey_submitted": len(submitted_invs),
            "survey_response_rate": round(len(submitted_invs) / max(1, len(eligible_invs)) * 100, 1) if eligible_invs else 0.0,
            "global_candidates": len(global_candidates),
            "high_interest_count": interest_counter.get("HIGH", 0),
        },
        "funnel": funnel,
        "by_category": by_category,
        "by_region": by_region,
        "by_stage": by_stage,
        "by_size": by_size,
        "by_activity": by_activity,
        "pain_points": pain_points,
        "global_demands": global_demands,
        "target_regions": target_regions,
        "cross_matrix": {"stages": stage_names, "rows": cross_rows},
        "top_global_companies": top_global_companies,
    }
