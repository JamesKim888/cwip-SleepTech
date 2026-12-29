from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session, selectinload

from app.core.database import get_db
from app.core.security import get_current_user, record_audit, require_roles
from app.models.entities import Company, DiscoveryCandidate, DiscoveryJob, User
from app.schemas.schemas import (
    CandidateReviewRequest,
    DiscoveryCandidateOut,
    DiscoveryJobOut,
    DiscoveryRunRequest,
)
from app.services.discovery_service import run_discovery_pipeline
from app.services.master_import_service import (
    classify_source_channel,
    clean_company_display_name,
    merge_discovery_sources,
)
from app.services.scoring_service import compute_global_fit_score

router = APIRouter(prefix="/api/discovery", tags=["discovery"])


@router.get("/jobs", response_model=list[DiscoveryJobOut])
def list_discovery_jobs(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    return (
        db.query(DiscoveryJob)
        .options(selectinload(DiscoveryJob.candidates))
        .order_by(DiscoveryJob.id.desc())
        .limit(30)
        .all()
    )


@router.post("/run", response_model=DiscoveryJobOut)
def trigger_discovery(
    payload: DiscoveryRunRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """5대 소스(홈페이지·특허·R&D·협회·전시회) AI 기업 발굴 + 자동 요약·분류·활동 검증 실행."""
    job = run_discovery_pipeline(
        db=db,
        source_type=payload.source_type,
        query_keyword=payload.query_keyword,
        urls=payload.urls,
        raw_entries=payload.raw_entries,
        use_live_fetch=payload.use_live_fetch,
        actor_name=current_user.name,
    )
    record_audit(
        db,
        current_user,
        "DISCOVERY_RUN",
        "DiscoveryJob",
        str(job.id),
        f"소스={job.source_type}, 키워드={job.query_keyword}, 발굴={job.found_count}건",
        request,
    )
    return (
        db.query(DiscoveryJob)
        .options(selectinload(DiscoveryJob.candidates))
        .filter(DiscoveryJob.id == job.id)
        .first()
    )


@router.get("/candidates", response_model=list[DiscoveryCandidateOut])
def list_candidates(
    review_status: str = Query(""),
    predicted_activity: str = Query(""),
    source_type: str = Query(""),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    q = db.query(DiscoveryCandidate)
    if review_status:
        q = q.filter(DiscoveryCandidate.review_status == review_status)
    if predicted_activity:
        q = q.filter(DiscoveryCandidate.predicted_activity == predicted_activity)
    if source_type:
        q = q.filter(DiscoveryCandidate.source_type == source_type)
    return q.order_by(DiscoveryCandidate.relevance_score.desc(), DiscoveryCandidate.id.desc()).all()


@router.post("/candidates/{candidate_id}/review", response_model=DiscoveryCandidateOut)
def review_candidate(
    candidate_id: int,
    payload: CandidateReviewRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """발굴 후보 검토: 승인 시 기업 마스터 DB에 자동 편입(중복 시 기존 기업에 AI 요약·근거 보강)."""
    cand = db.get(DiscoveryCandidate, candidate_id)
    if not cand:
        raise HTTPException(status_code=404, detail="발굴 후보를 찾을 수 없습니다.")

    if payload.action == "REJECT":
        cand.review_status = "REJECTED"
        cand.rejection_reason = payload.rejection_reason or "비슬립테크 또는 활동 중단으로 제외"
        db.commit()
        db.refresh(cand)
        record_audit(
            db,
            current_user,
            "DISCOVERY_REJECT",
            "DiscoveryCandidate",
            str(cand.id),
            f"{cand.company_name} 제외 ({cand.rejection_reason})",
            request,
        )
        return cand

    if payload.action != "APPROVE":
        raise HTTPException(status_code=400, detail="action은 APPROVE 또는 REJECT여야 합니다.")

    final_activity = payload.activity_status or cand.predicted_activity
    final_category = payload.primary_category or cand.predicted_category

    # 중복 기업이 이미 존재하면 보강 업데이트 + 발굴처별 기록 누적, 없으면 신규 편입
    new_source_rec = {
        "channel": classify_source_channel(cand.source_label or cand.source_type),
        "label": cand.source_label or cand.source_type,
        "url": cand.source_url or "",
        "note": cand.activity_rationale or "",
    }
    target_company = db.get(Company, cand.duplicate_company_id) if cand.duplicate_company_id else None
    if target_company:
        target_company.ai_summary = cand.ai_summary or target_company.ai_summary
        target_company.sleeptech_relevance_score = max(
            target_company.sleeptech_relevance_score or 0, cand.relevance_score
        )
        if cand.patent_count_found > (target_company.patent_count or 0):
            target_company.patent_count = cand.patent_count_found
        if cand.rnd_projects_found and cand.rnd_projects_found not in (target_company.rnd_track_record or ""):
            target_company.rnd_track_record = (
                f"{target_company.rnd_track_record}\n{cand.rnd_projects_found}".strip()
            )
        merged_sources = merge_discovery_sources(target_company.discovery_sources or [], [new_source_rec])
        target_company.discovery_sources = merged_sources
        target_company.data_source = " / ".join(r.get("label", "") for r in merged_sources)
        urls = list(target_company.source_urls or [])
        if cand.source_url and cand.source_url not in urls:
            urls.append(cand.source_url)
        target_company.source_urls = urls
        target_company.global_fit_score = compute_global_fit_score(target_company)
    else:
        target_company = Company(
            name=clean_company_display_name(cand.company_name),
            website=cand.website,
            region_sido=cand.region_sido or "미확인",
            primary_category=final_category,
            business_stage=cand.predicted_stage or "COMMERCIAL",
            business_features=cand.raw_snippet[:400],
            core_tech=cand.extracted_tech,
            main_products=cand.extracted_products,
            patent_count=cand.patent_count_found,
            rnd_track_record=cand.rnd_projects_found,
            data_source=cand.source_label or cand.source_type,
            discovery_sources=[new_source_rec],
            source_urls=[cand.source_url] if cand.source_url else [],
            ai_summary=cand.ai_summary,
            sleeptech_relevance_score=cand.relevance_score,
            activity_status=final_activity,
            evidence_checklist=cand.evidence_checklist or {},
            activity_evidence_note=cand.activity_rationale,
            verify_status="VERIFIED" if final_activity == "ACTIVE_SLEEPTECH" else "DRAFT",
            verified_by=current_user.name if final_activity == "ACTIVE_SLEEPTECH" else "",
            verified_at=datetime.now(timezone.utc) if final_activity == "ACTIVE_SLEEPTECH" else None,
        )
        target_company.global_fit_score = compute_global_fit_score(target_company)
        db.add(target_company)
        db.flush()

    cand.review_status = "APPROVED"
    cand.promoted_company_id = target_company.id
    db.commit()
    db.refresh(cand)
    record_audit(
        db,
        current_user,
        "DISCOVERY_APPROVE",
        "Company",
        str(target_company.id),
        f"후보 승인 및 기업DB 편입: {target_company.name}",
        request,
    )
    return cand
