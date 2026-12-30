from datetime import datetime, timezone
import secrets
from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user, record_audit, require_roles
from app.core.security_guard import format_survey_response_out
from app.models.entities import (
    Company,
    CompanyProduct,
    DiscoveryCandidate,
    MatchingNote,
    Survey,
    SurveyInvitation,
    User,
)
from app.schemas.schemas import (
    ActivityVerifyRequest,
    CompanyCreate,
    CompanyOut,
    CompanySurveySummary,
    CompanyUpdate,
    DiscoverySourceRecord,
    MatchingNoteCreate,
    MatchingNoteOut,
    ProductCreate,
    ProductOut,
    SurveyExclusionSaveRequest,
    SurveyResponseOut,
)
from app.services.discovery_service import analyze_with_llm_if_configured, fetch_homepage_snippet
from app.services.enrichment_service import (
    get_enrichment_job,
    get_latest_enrichment_job,
    start_batch_enrichment,
)
from app.services.excel_service import generate_import_template, import_companies_from_excel
from app.services.kipris_service import verify_company_patents_via_kipris
from app.services.master_import_service import clean_company_display_name, merge_discovery_sources
from app.services.ntis_service import verify_company_rnd_via_ntis
from app.services.nts_service import (
    apply_nts_status_to_company,
    check_business_status_batch,
    normalize_brn_digits,
)
from app.services.opendart_service import apply_opendart_to_company, fetch_opendart_company_info
from app.services.public_data_service import (
    extract_address_from_homepage,
    fetch_fsc_corp_info,
    fetch_nps_workplace_info,
    is_detailed_address,
    merge_financial_history,
    sync_company_latest_metrics_from_history,
)
from app.services.scoring_service import compute_global_fit_score

settings = get_settings()
router = APIRouter(prefix="/api/companies", tags=["companies"])


def _serialize_company(company: Company, mask_pii: bool = False) -> CompanyOut:
    out = CompanyOut.model_validate(company)
    invs = sorted(company.invitations or [], key=lambda i: i.id, reverse=True)
    if invs:
        latest = invs[0]
        raw_resp = (
            SurveyResponseOut.model_validate(latest.response).model_dump()
            if latest.response
            else None
        )
        resp_dict = format_survey_response_out(raw_resp, mask_pii=mask_pii) if raw_resp else None
        out.survey_summary = CompanySurveySummary(
            invitation_id=latest.id,
            survey_id=latest.survey_id,
            survey_title=latest.survey.title if latest.survey else "",
            token=latest.token,
            survey_url=f"{settings.public_base_url.rstrip('/')}/s/{latest.token}",
            status=latest.status,
            submitted_at=latest.submitted_at,
            email_status=latest.email_status or "NOT_SENT",
            phone_called=bool(latest.phone_called),
            receipt_confirmed=bool(latest.receipt_confirmed),
            progress_memo=latest.progress_memo or "",
            progress_updated_by=latest.progress_updated_by or "",
            progress_updated_at=latest.progress_updated_at,
            response=resp_dict,
        )
    return out


@router.get("", response_model=list[CompanyOut])
def list_companies(
    q: str = Query("", description="기업명/기술/제품/소재지/사업자번호/대표자 검색"),
    category: str = Query(""),
    region: str = Query(""),
    size: str = Query(""),
    stage: str = Query(""),
    activity_status: str = Query(""),
    source_channel: str = Query(""),
    survey_status: str = Query(""),
    survey_excluded: str = Query(""),
    missing_field: str = Query(""),
    has_global_exp: str = Query(""),
    min_fit_score: int = Query(0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(Company).options(
        selectinload(Company.products),
        selectinload(Company.matching_notes),
        selectinload(Company.invitations).selectinload(SurveyInvitation.response),
        selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
    )
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            or_(
                Company.name.ilike(like),
                Company.ceo_name.ilike(like),
                Company.business_reg_no.ilike(like),
                Company.business_features.ilike(like),
                Company.core_tech.ilike(like),
                Company.main_products.ilike(like),
                Company.region_sido.ilike(like),
                Company.region_sigungu.ilike(like),
                Company.address.ilike(like),
                Company.data_source.ilike(like),
                Company.certifications.ilike(like),
            )
        )
    if category:
        query = query.filter(Company.primary_category == category)
    if region:
        query = query.filter(Company.region_sido == region)
    if size:
        query = query.filter(Company.company_size == size)
    if stage:
        query = query.filter(Company.business_stage == stage)
    if activity_status:
        query = query.filter(Company.activity_status == activity_status)
    if has_global_exp in ("true", "false"):
        query = query.filter(Company.has_global_exp == (has_global_exp == "true"))
    if min_fit_score > 0:
        query = query.filter(Company.global_fit_score >= min_fit_score)

    companies = query.order_by(Company.seq_no.asc().nullslast(), Company.id.asc()).all()
    is_viewer = current_user.role == "VIEWER"
    results = [_serialize_company(c, mask_pii=is_viewer) for c in companies]

    if source_channel:
        results = [
            c
            for c in results
            if any(r.get("channel") == source_channel for r in (c.discovery_sources or []))
        ]
    if survey_status:
        results = [c for c in results if c.survey_summary.status == survey_status]
    if survey_excluded == "excluded":
        results = [c for c in results if c.survey_excluded]
    elif survey_excluded == "included":
        results = [c for c in results if not c.survey_excluded]
    if missing_field:
        if missing_field == "brn":
            results = [c for c in results if not normalize_brn_digits(c.business_reg_no)]
        elif missing_field == "email":
            results = [c for c in results if not (c.company_email or c.contact_email or "").strip()]
        elif missing_field == "phone":
            results = [c for c in results if not (c.company_phone or c.contact_phone or "").strip()]
        elif missing_field == "website":
            results = [c for c in results if not (c.website or "").strip()]
        elif missing_field == "ceo":
            results = [c for c in results if not (c.ceo_name or "").strip()]
        elif missing_field == "address":
            results = [c for c in results if not is_detailed_address(c.address)]
        elif missing_field == "financials":
            results = [
                c
                for c in results
                if not (c.financial_history or [])
                and c.revenue_krw_million is None
                and c.employee_count is None
            ]
        elif missing_field == "needs_review":
            results = [c for c in results if c.activity_status in ("NEEDS_REVIEW", "UNVERIFIED")]
        elif missing_field == "inactive":
            results = [c for c in results if c.activity_status in ("INACTIVE", "NON_SLEEPTECH")]
    return results


@router.get("/quality-summary")
def get_companies_quality_summary(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """최종 기업 DB 데이터 결측·최신화 품질 현황 집계."""
    all_c = db.query(Company).all()
    total = len(all_c)
    return {
        "total": total,
        "valid_brn": sum(1 for c in all_c if normalize_brn_digits(c.business_reg_no)),
        "missing_brn": sum(1 for c in all_c if not normalize_brn_digits(c.business_reg_no)),
        "missing_email": sum(1 for c in all_c if not (c.company_email or c.contact_email or "").strip()),
        "missing_phone": sum(1 for c in all_c if not (c.company_phone or c.contact_phone or "").strip()),
        "missing_website": sum(1 for c in all_c if not (c.website or "").strip()),
        "missing_ceo": sum(1 for c in all_c if not (c.ceo_name or "").strip()),
        "missing_address": sum(1 for c in all_c if not is_detailed_address(c.address)),
        "missing_financials": sum(
            1
            for c in all_c
            if not (c.financial_history or [])
            and c.revenue_krw_million is None
            and c.employee_count is None
        ),
        "needs_review": sum(1 for c in all_c if c.activity_status in ("NEEDS_REVIEW", "UNVERIFIED")),
        "inactive": sum(1 for c in all_c if c.activity_status in ("INACTIVE", "NON_SLEEPTECH")),
        "survey_excluded_count": sum(1 for c in all_c if bool(c.survey_excluded)),
        "nts_configured": bool(settings.nts_businessman_api_key),
        "opendart_configured": bool(settings.effective_opendart_key),
        "kipris_configured": bool(settings.kipris_api_key),
        "ntis_configured": bool(settings.ntis_api_key),
    }


@router.post("/batch-enrich")
def run_companies_batch_enrich(
    payload: dict = Body(default_factory=dict),
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """최종 기업 DB 일괄 최신화 작업 시작 (국세청 휴·폐업 / OpenDART / 홈페이지 / KIPRIS 건별 / NTIS 건별 / AI)."""
    scope = str(payload.get("scope", "ALL"))
    company_ids = payload.get("company_ids") or []
    run_nts = bool(payload.get("run_nts_status", True))
    run_opendart = bool(payload.get("run_opendart", False))
    run_financials = bool(payload.get("run_financials", False))
    run_address = bool(payload.get("run_address", False))
    run_hp = bool(payload.get("run_homepage", False))
    run_kipris = bool(payload.get("run_kipris", False))
    run_ntis = bool(payload.get("run_ntis", False))
    run_ai = bool(payload.get("run_ai", False))

    if run_nts and not settings.nts_businessman_api_key:
        raise HTTPException(status_code=400, detail="국세청 API 키(NTS_BUSINESSMAN_API_KEY)가 설정되지 않았습니다.")
    if run_opendart and not settings.effective_opendart_key:
        raise HTTPException(status_code=400, detail="OpenDART API 키(OPENDART_API_KEY)가 설정되지 않았습니다.")

    job = start_batch_enrichment(
        scope=scope,
        company_ids=company_ids,
        run_nts_status=run_nts,
        run_opendart=run_opendart,
        run_financials=run_financials,
        run_address=run_address,
        run_homepage=run_hp,
        run_kipris=run_kipris,
        run_ntis=run_ntis,
        run_ai=run_ai,
        actor_email=current_user.email,
    )
    record_audit(
        db,
        current_user,
        "BATCH_ENRICH",
        "Company",
        job["job_id"],
        f"범위={scope}, 국세청={run_nts}, OpenDART={run_opendart}, 3개년재무인원={run_financials}, 전체주소={run_address}, 홈페이지={run_hp}, KIPRIS={run_kipris}, NTIS={run_ntis}, AI={run_ai}",
        request,
    )
    return job


@router.get("/batch-enrich/latest")
def get_latest_batch_enrich(_: User = Depends(get_current_user)):
    return get_latest_enrichment_job() or {"status": "IDLE"}


@router.get("/batch-enrich/{job_id}")
def get_batch_enrich_status(job_id: str, _: User = Depends(get_current_user)):
    job = get_enrichment_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="일괄 최신화 작업을 찾을 수 없습니다.")
    return job


@router.post("/survey-exclusions/save")
def save_survey_exclusions(
    payload: SurveyExclusionSaveRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """기업별 설문대상 제외 여부 및 제외사유 변경분 저장 (저장 버튼 클릭 시 반영)."""
    if not payload.items:
        return {"status": "ok", "updated": 0, "message": "변경된 항목이 없습니다."}

    updated_names: list[str] = []
    for item in payload.items:
        comp = db.get(Company, item.company_id)
        if not comp:
            continue
        excluded = bool(item.survey_excluded)
        reason = (item.survey_exclude_reason or "").strip()
        if excluded and not reason:
            if comp.company_size == "LARGE":
                reason = "대기업"
            elif not (comp.company_email or comp.contact_email or "").strip():
                reason = "이메일 누락"
        comp.survey_excluded = excluded
        comp.survey_exclude_reason = reason if excluded else ""
        updated_names.append(f"{comp.name}({'제외:' + reason if excluded else '대상복원'})")

    db.commit()
    record_audit(
        db,
        current_user,
        "SURVEY_EXCLUDE_UPDATE",
        "Company",
        f"{len(updated_names)}건",
        ", ".join(updated_names[:20]),
        request,
    )
    return {
        "status": "ok",
        "updated": len(updated_names),
        "message": f"설문대상 제외 설정 {len(updated_names)}건이 저장되었습니다.",
    }


@router.post("", response_model=CompanyOut)
def create_company(
    payload: CompanyCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    data = payload.model_dump()
    data["name"] = clean_company_display_name(data.get("name", ""))
    if data.get("business_reg_no") == "":
        data["business_reg_no"] = None
    if data.get("business_reg_no"):
        exists = db.query(Company).filter(Company.business_reg_no == data["business_reg_no"]).first()
        if exists:
            raise HTTPException(status_code=400, detail="동일한 사업자등록번호의 기업이 이미 존재합니다.")

    company = Company(**data)
    company.global_fit_score = compute_global_fit_score(company)
    db.add(company)
    db.commit()
    db.refresh(company)
    record_audit(db, current_user, "CREATE", "Company", str(company.id), company.name, request)
    return company


@router.get("/excel/template")
def download_template(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = generate_import_template()
    record_audit(db, current_user, "DOWNLOAD_TEMPLATE", "Company", "", "기업DB 엑셀 업로드 양식", request)
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="sleeptech_company_template.xlsx"'},
    )


@router.post("/excel/import")
async def upload_companies_excel(
    request: Request,
    file: UploadFile = File(...),
    update_existing: bool = Query(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    file_bytes = await file.read()
    result = import_companies_from_excel(db, file_bytes, update_existing=update_existing)
    record_audit(
        db,
        current_user,
        "IMPORT_EXCEL",
        "Company",
        "",
        f"엑셀 업로드(업서트={update_existing}): 신규 {result['created']}건, 보강 {result.get('updated', 0)}건, 중복제외 {result['skipped_duplicates']}건",
        request,
    )
    return result


@router.get("/{company_id}", response_model=CompanyOut)
def get_company(
    company_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")
    return _serialize_company(company, mask_pii=(current_user.role == "VIEWER"))


@router.post("/{company_id}/discovery-sources", response_model=CompanyOut)
def add_discovery_source(
    company_id: int,
    payload: DiscoverySourceRecord,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """기업 세부정보에 발굴처별 기록 추가."""
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    updated = merge_discovery_sources(company.discovery_sources or [], [payload.model_dump()])
    company.discovery_sources = updated
    company.data_source = " / ".join(r.get("label", "") for r in updated)
    if payload.url:
        urls = list(company.source_urls or [])
        if payload.url not in urls:
            urls.append(payload.url)
        company.source_urls = urls
    db.commit()
    db.refresh(company)
    record_audit(
        db,
        current_user,
        "ADD_DISCOVERY_SOURCE",
        "Company",
        str(company.id),
        f"{company.name}: [{payload.channel}] {payload.label}",
        request,
    )
    return _serialize_company(company)


@router.post("/{company_id}/ensure-survey", response_model=CompanyOut)
def ensure_company_survey(
    company_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """해당 기업의 활성 설문 링크가 없으면 자동 발급 후 설문 연동 정보를 반환."""
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    if not company.invitations:
        survey = db.query(Survey).order_by(Survey.id.asc()).first()
        if not survey:
            survey = Survey(
                title="2026 국내 슬립테크 연관 기업 현황 및 국제협력 수요조사",
                description="창원산업진흥원 슬립테크 현황조사",
                status="ACTIVE",
            )
            db.add(survey)
            db.flush()
        inv = SurveyInvitation(
            survey_id=survey.id,
            company_id=company.id,
            token=f"sleep-{company.id:04d}-{secrets.token_hex(4)}",
            respondent_name=company.contact_name or "",
            respondent_email=company.company_email or company.contact_email or "",
            status="PENDING",
        )
        db.add(inv)
        db.commit()
        db.refresh(company)

    return _serialize_company(company)


@router.patch("/{company_id}", response_model=CompanyOut)
def update_company(
    company_id: int,
    payload: CompanyUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    updates = payload.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"]:
        updates["name"] = clean_company_display_name(updates["name"])
    if "business_reg_no" in updates and updates["business_reg_no"] == "":
        updates["business_reg_no"] = None
    if "financial_history" in updates and updates["financial_history"] is not None:
        updates["financial_history"] = merge_financial_history([], updates["financial_history"])
    for k, v in updates.items():
        setattr(company, k, v)
    if "financial_history" in updates and updates["financial_history"]:
        sync_company_latest_metrics_from_history(company)
    company.global_fit_score = compute_global_fit_score(company)
    db.commit()
    db.refresh(company)
    record_audit(db, current_user, "UPDATE", "Company", str(company.id), company.name, request)
    return company


@router.delete("/{company_id}")
def delete_company(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")
    name = company.name
    db.query(DiscoveryCandidate).filter(
        DiscoveryCandidate.promoted_company_id == company.id
    ).update({DiscoveryCandidate.promoted_company_id: None}, synchronize_session=False)
    db.query(DiscoveryCandidate).filter(
        DiscoveryCandidate.duplicate_company_id == company.id
    ).update({DiscoveryCandidate.duplicate_company_id: None}, synchronize_session=False)
    db.delete(company)
    db.commit()
    record_audit(db, current_user, "DELETE", "Company", str(company_id), name, request)
    return {"deleted": True, "id": company_id}


@router.post("/{company_id}/verify-activity", response_model=CompanyOut)
def verify_company_activity(
    company_id: int,
    payload: ActivityVerifyRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """슬립테크 관련 기업활동 여부 연구원 최종 검증."""
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    company.activity_status = payload.activity_status
    company.evidence_checklist = payload.evidence_checklist
    company.activity_evidence_note = payload.activity_evidence_note
    company.exclusion_reason = payload.exclusion_reason
    company.verify_status = payload.verify_status
    company.verified_by = current_user.name
    company.verified_at = datetime.now(timezone.utc)

    # 체크리스트 기반 적합도 보정
    checked = sum(1 for v in payload.evidence_checklist.values() if v)
    if payload.activity_status == "ACTIVE_SLEEPTECH":
        company.sleeptech_relevance_score = max(company.sleeptech_relevance_score or 0, 60 + checked * 8)
        company.sleeptech_relevance_score = min(100, company.sleeptech_relevance_score)
    elif payload.activity_status in ("NON_SLEEPTECH", "INACTIVE"):
        company.sleeptech_relevance_score = min(company.sleeptech_relevance_score or 20, 20)

    company.global_fit_score = compute_global_fit_score(company)
    db.commit()
    db.refresh(company)
    record_audit(
        db,
        current_user,
        "VERIFY_ACTIVITY",
        "Company",
        str(company.id),
        f"{company.name} → {payload.activity_status}",
        request,
    )
    return company


@router.post("/{company_id}/ai-analyze", response_model=CompanyOut)
def ai_reanalyze_company(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """등록 기업에 대해 AI 자동 요약·분류 및 슬립테크 기업활동 여부 재평가 실행."""
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    hp_snippet = ""
    if company.website:
        _, fetched = fetch_homepage_snippet(company.website)
        if fetched and not fetched.startswith("홈페이지 접속 확인 실패"):
            hp_snippet = fetched
            chk = dict(company.evidence_checklist or {})
            chk["homepage_product"] = True
            company.evidence_checklist = chk

    raw_text = " ".join(
        filter(
            None,
            [
                company.business_features,
                company.core_tech,
                company.main_products,
                company.patent_highlights,
                company.certifications,
                company.related_industries,
                company.activity_evidence_note,
                hp_snippet,
            ],
        )
    )
    analysis = analyze_with_llm_if_configured(
        company_name=company.name,
        raw_text=raw_text,
        source_type="HOMEPAGE",
        patent_count=company.patent_count or 0,
        rnd_text=company.rnd_track_record or "",
    )
    company.ai_summary = analysis["ai_summary"]
    company.sleeptech_relevance_score = int(analysis["relevance_score"])
    if company.verify_status != "VERIFIED":
        company.activity_status = analysis["predicted_activity"]
        company.evidence_checklist = analysis["evidence_checklist"]
    company.activity_evidence_note = (
        f"[AI 판정 ({analysis['engine_used']})] {analysis['activity_rationale']}"
    )
    company.global_fit_score = compute_global_fit_score(company)
    db.commit()
    db.refresh(company)
    record_audit(db, current_user, "AI_ANALYZE", "Company", str(company.id), company.name, request)
    return company


@router.post("/{company_id}/kipris-verify")
def kipris_verify_company(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """KIPRIS Plus 실시간 REST API로 해당 기업의 슬립테크 특허 및 최근 3년 출원 실적을 조회·반영."""
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    result = verify_company_patents_via_kipris(company.name)
    if not result["success"]:
        raise HTTPException(status_code=502, detail=result["error"] or "KIPRIS API 조회 실패")

    if result["total_patents"] > 0:
        company.patent_count = max(company.patent_count or 0, result["total_patents"])
    records = result.get("records") or []
    if records:
        company.patent_records = records
        company.patent_highlights = " / ".join(
            f"{r['title']}({r['application_date'][:4]})" for r in records[:3]
        )
        company.discovery_sources = merge_discovery_sources(
            company.discovery_sources or [],
            [
                {
                    "channel": "KIPRIS 특허",
                    "label": f"KIPRIS 특허 {result['total_patents']}건 (슬립테크 {result['sleeptech_patents']}건)",
                    "url": records[0].get("link", "https://plus.kipris.or.kr/"),
                    "note": f"최근3년 슬립테크 {result['recent_3y_sleeptech_patents']}건",
                }
            ],
        )

    chk = dict(company.evidence_checklist or {})
    if result["recent_3y_sleeptech_patents"] > 0:
        chk["patent_recent_3y"] = True
        company.evidence_checklist = chk
        company.sleeptech_relevance_score = min(100, max(company.sleeptech_relevance_score or 0, 75))

    summary_note = (
        f"[KIPRIS 실시간 조회: '{result['query_applicant']}'] 전체 특허 {result['total_patents']}건, "
        f"슬립테크 관련 {result['sleeptech_patents']}건(최근3년 {result['recent_3y_sleeptech_patents']}건)"
    )
    company.activity_evidence_note = (
        f"{summary_note}\n{company.activity_evidence_note}".strip()
        if company.activity_evidence_note
        else summary_note
    )
    company.global_fit_score = compute_global_fit_score(company)
    db.commit()
    db.refresh(company)
    record_audit(db, current_user, "KIPRIS_VERIFY", "Company", str(company.id), summary_note, request)
    return {
        "kipris": result,
        "company": _serialize_company(company),
    }


@router.post("/{company_id}/ntis-verify")
def ntis_verify_company(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """NTIS 국가R&D 과제검색 서비스(전체용) API로 해당 기업의 R&D 과제 실적을 실시간 조회·반영."""
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    result = verify_company_rnd_via_ntis(company.name)
    if not result["success"]:
        raise HTTPException(status_code=502, detail=result["error"] or "NTIS API 조회 실패")

    records = result.get("records") or []
    if records:
        company.rnd_records = records
        rnd_str = " / ".join(
            f"[{r['year'] or '-'}] {r['title']}" for r in records[:3]
        )
        company.rnd_track_record = rnd_str
        company.discovery_sources = merge_discovery_sources(
            company.discovery_sources or [],
            [
                {
                    "channel": "NTIS R&D",
                    "label": f"NTIS 국가R&D {result['total_projects']}건 (슬립테크 {result['sleeptech_projects']}건)",
                    "url": records[0].get("link", "https://www.ntis.go.kr/"),
                    "note": f"최근3년 슬립테크 {result['recent_3y_sleeptech_projects']}건",
                }
            ],
        )

    chk = dict(company.evidence_checklist or {})
    if result["recent_3y_sleeptech_projects"] > 0:
        chk["rnd_recent_3y"] = True
        company.evidence_checklist = chk
        company.sleeptech_relevance_score = min(100, max(company.sleeptech_relevance_score or 0, 78))

    summary_note = (
        f"[NTIS 실시간 조회: '{result['query_org']}'] 전체 R&D {result['total_projects']}건, "
        f"슬립테크 관련 {result['sleeptech_projects']}건(최근3년 {result['recent_3y_sleeptech_projects']}건)"
    )
    company.activity_evidence_note = (
        f"{summary_note}\n{company.activity_evidence_note}".strip()
        if company.activity_evidence_note
        else summary_note
    )
    company.global_fit_score = compute_global_fit_score(company)
    db.commit()
    db.refresh(company)
    record_audit(db, current_user, "NTIS_VERIFY", "Company", str(company.id), summary_note, request)
    return {
        "ntis": result,
        "company": _serialize_company(company),
    }


@router.post("/{company_id}/nts-status")
def verify_company_nts_status(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """국세청 사업자등록정보 상태조회 API로 단건 기업의 계속/휴업/폐업 상태를 실시간 조회·반영."""
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    digits = normalize_brn_digits(company.business_reg_no)
    if not digits:
        raise HTTPException(status_code=400, detail="유효한 10자리 사업자등록번호가 등록되어 있지 않습니다.")

    res_map, err = check_business_status_batch([digits])
    if err:
        raise HTTPException(status_code=502, detail=err)

    item = res_map.get(digits) or {
        "b_no": digits,
        "b_stt": "국세청 미등록",
        "b_stt_cd": "",
        "tax_type": "",
        "end_dt": "",
        "status_category": "UNREGISTERED",
    }
    cat = apply_nts_status_to_company(company, item)
    db.commit()
    db.refresh(company)
    record_audit(
        db,
        current_user,
        "NTS_STATUS_VERIFY",
        "Company",
        str(company.id),
        f"{company.name} ({company.business_reg_no}): {item['b_stt']} ({cat})",
        request,
    )
    return {
        "nts_status": item,
        "company": _serialize_company(company),
    }


@router.post("/{company_id}/opendart-verify")
def verify_company_opendart(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """금융감독원 OpenDART API로 단건 기업의 공시 개황(대표자·사업자번호·주소·홈페이지·매출액)을 최신화."""
    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    info = fetch_opendart_company_info(company.name)
    if not info.get("success"):
        raise HTTPException(status_code=502, detail=info.get("error") or "OpenDART API 조회 실패")

    if info.get("found"):
        apply_res = apply_opendart_to_company(company, info, db=db)
        if apply_res.get("duplicate_company"):
            info["duplicate_company"] = apply_res["duplicate_company"]

    # OpenDART에 3개년 재무/인원이 없는 비상장 기업은 공공데이터(금융위 요약재무 + 국민연금 인원)로 추가 보강
    extra_sources: list[str] = []
    if not info.get("financial_history"):
        fsc = fetch_fsc_corp_info(company.name, company.business_reg_no)
        if fsc.get("found"):
            if fsc.get("financial_history"):
                company.financial_history = merge_financial_history(
                    company.financial_history, fsc["financial_history"]
                )
                extra_sources.append("금융위 3개년 재무")
            if fsc.get("employee_count") is not None and company.employee_count is None:
                company.employee_count = int(fsc["employee_count"])
            if fsc.get("founded_year") and not company.founded_year:
                company.founded_year = int(fsc["founded_year"])
            if fsc.get("address") and not is_detailed_address(company.address):
                company.address = fsc["address"]

    if info.get("employee_count") is None:
        nps = fetch_nps_workplace_info(company.name, company.business_reg_no)
        if nps.get("found") and nps.get("employee_count") is not None:
            company.financial_history = merge_financial_history(
                company.financial_history,
                [{
                    "year": nps.get("year") or datetime.now().year,
                    "employee_count": nps["employee_count"],
                    "source": "국민연금",
                }],
            )
            extra_sources.append(f"국민연금 인원 {nps['employee_count']}명")

    if info.get("found") or extra_sources:
        sync_company_latest_metrics_from_history(company)
        db.commit()
        db.refresh(company)
        record_audit(
            db,
            current_user,
            "OPENDART_VERIFY",
            "Company",
            str(company.id),
            f"{company.name} ({info.get('corp_cls', '')}) {', '.join(extra_sources) if extra_sources else 'OpenDART 반영'}",
            request,
        )
    if extra_sources:
        info["found"] = True
        info["extra_sources"] = extra_sources
    return {
        "opendart": info,
        "company": _serialize_company(company),
    }


@router.post("/{company_id}/enrich-address")
def enrich_company_address(
    company_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """단건 기업 전체주소 자동 최신화 (OpenDART -> 국민연금/금융위 공공API -> 홈페이지 하단 주소 추출)."""
    from app.services.master_import_service import parse_region

    company = (
        db.query(Company)
        .options(
            selectinload(Company.products),
            selectinload(Company.matching_notes),
            selectinload(Company.invitations).selectinload(SurveyInvitation.response),
            selectinload(Company.invitations).selectinload(SurveyInvitation.survey),
        )
        .filter(Company.id == company_id)
        .first()
    )
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")

    found_addr = ""
    found_src = ""
    sido = ""
    sigungu = ""

    # 1) OpenDART 공식 주소
    if settings.effective_opendart_key:
        dinfo = fetch_opendart_company_info(company.name)
        if dinfo.get("found") and is_detailed_address(dinfo.get("adres")):
            found_addr = dinfo["adres"]
            found_src = "OpenDART"
            sido, sigungu, _ = parse_region(found_addr)

    # 2) 공공데이터 국민연금 / 금융위
    if not found_addr:
        nps = fetch_nps_workplace_info(company.name, company.business_reg_no)
        if nps.get("found") and nps.get("address"):
            found_addr = nps["address"]
            found_src = "국민연금"
            sido, sigungu, _ = parse_region(found_addr)
    if not found_addr:
        fsc = fetch_fsc_corp_info(company.name, company.business_reg_no)
        if fsc.get("found") and fsc.get("address"):
            found_addr = fsc["address"]
            found_src = "금융위(공공)"
            sido, sigungu, _ = parse_region(found_addr)

    # 3) 홈페이지 하단 주소 자동 추출
    if not found_addr and company.website:
        hp = extract_address_from_homepage(company.website)
        if hp.get("found") and hp.get("address"):
            found_addr = hp["address"]
            found_src = "홈페이지"
            sido = hp.get("region_sido", "")
            sigungu = hp.get("region_sigungu", "")

    if found_addr:
        company.address = found_addr
        if sido and sido != "미확인":
            company.region_sido = sido
        if sigungu:
            company.region_sigungu = sigungu
        db.commit()
        db.refresh(company)
        record_audit(
            db,
            current_user,
            "ENRICH_ADDRESS",
            "Company",
            str(company.id),
            f"{company.name}: {found_addr} ({found_src})",
            request,
        )

    return {
        "found": bool(found_addr),
        "address": found_addr,
        "source": found_src,
        "company": _serialize_company(company),
    }


@router.post("/{company_id}/products", response_model=ProductOut)
def add_product(
    company_id: int,
    payload: ProductCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")
    product = CompanyProduct(company_id=company_id, **payload.model_dump())
    db.add(product)
    db.commit()
    db.refresh(product)
    return product


@router.delete("/{company_id}/products/{product_id}")
def delete_product(
    company_id: int,
    product_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    prod = (
        db.query(CompanyProduct)
        .filter(CompanyProduct.id == product_id, CompanyProduct.company_id == company_id)
        .first()
    )
    if not prod:
        raise HTTPException(status_code=404, detail="제품을 찾을 수 없습니다.")
    db.delete(prod)
    db.commit()
    return {"deleted": True}


@router.post("/{company_id}/notes", response_model=MatchingNoteOut)
def add_matching_note(
    company_id: int,
    payload: MatchingNoteCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(status_code=404, detail="기업을 찾을 수 없습니다.")
    note = MatchingNote(company_id=company_id, created_by=current_user.name, **payload.model_dump())
    db.add(note)
    db.commit()
    db.refresh(note)
    return note
