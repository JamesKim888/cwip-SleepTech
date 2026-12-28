from collections import Counter, defaultdict
from fastapi import APIRouter, Depends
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


@router.get("/overview")
def get_analytics_overview(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    companies = db.query(Company).order_by(Company.global_fit_score.desc()).all()
    invs = db.query(SurveyInvitation).options(selectinload(SurveyInvitation.response)).all()
    pending_candidates = db.query(DiscoveryCandidate).filter(DiscoveryCandidate.review_status == "PENDING").count()

    total = len(companies)
    active_list = [c for c in companies if c.activity_status == "ACTIVE_SLEEPTECH"]
    review_list = [c for c in companies if c.activity_status in ("NEEDS_REVIEW", "UNVERIFIED")]
    excluded_list = [c for c in companies if c.activity_status in ("NON_SLEEPTECH", "INACTIVE")]
    submitted_invs = [i for i in invs if i.status == "SUBMITTED" and i.response is not None]
    global_candidates = [c for c in active_list if c.global_fit_score >= 65]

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
            "ratio": round(len(submitted_invs) / max(1, len(invs)) * 100, 1) if invs else 0.0,
        },
        {
            "stage": "해외실증·국제협력 유망(65점+)",
            "count": len(global_candidates),
            "ratio": round(len(global_candidates) / max(1, len(active_list)) * 100, 1) if active_list else 0.0,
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

    stage_counter = Counter(c.business_stage for c in active_list)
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

    # 기업규모 × 사업화단계 교차분석 매트릭스
    cross_matrix: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for c in active_list:
        cross_matrix[SIZE_LABELS.get(c.company_size, c.company_size)][
            STAGE_LABELS.get(c.business_stage, c.business_stage)
        ] += 1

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
            "survey_invitations": len(invs),
            "survey_submitted": len(submitted_invs),
            "survey_response_rate": round(len(submitted_invs) / max(1, len(invs)) * 100, 1) if invs else 0.0,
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
