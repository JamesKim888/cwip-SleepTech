from datetime import datetime, timezone
import re
import secrets
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user, record_audit, require_roles
from app.core.security_guard import (
    decrypt_pii,
    encrypt_survey_data_pii,
    format_survey_response_out,
    mask_email,
    raise_if_bot_blocked,
    send_security_alert,
)
from app.models.entities import Company, Survey, SurveyInvitation, SurveyResponse, User
from app.schemas.schemas import (
    InvitationBatchCreate,
    InvitationOut,
    SurveyCreate,
    SurveyOut,
    SurveyResponseIn,
    SurveyResponseOut,
)
from app.services.master_import_service import (
    CATEGORY_NAME_TO_CODE,
    clean_company_display_name,
    korean_company_sort_key,
    normalize_company_name,
    parse_region,
)
from app.services.scoring_service import compute_global_fit_score

settings = get_settings()
router = APIRouter(tags=["surveys"])

Q7_STAGE_MAP = {
    "기초 연구·아이디어 기획 단계": "RND",
    "R&D 및 시제품 제작 단계": "PROTOTYPE",
    "임상·실증 및 인증·인허가 추진 단계": "CLINICAL",
    "국내 상용화(출시·판매) 단계": "COMMERCIAL",
    "해외 진출 및 글로벌 사업화 단계": "GLOBAL",
}

Q2_SIZE_MAP = {
    "대기업": "LARGE",
    "중견기업": "MID",
    "중소기업": "SME",
    "스타트업/벤처": "STARTUP",
    "기타": "SME",
}

Q10_PAIN_MAP = {
    "R&D 및 기술 고도화 자금 부족": "RND",
    "병원 연계 임상·실증 기회 부족": "CLINICAL",
    "수면 데이터 확보·표준화 및 AI 학습 환경": "DATA",
    "국내외 인증·인허가 기간 및 비용 부담": "CERT",
    "해외 시장 정보·바이어·파트너 부족": "MARKETING",
    "전문 인력(AI·임상·규제 등) 부족": "FUNDING",
    "기타": "PROTOTYPE",
}

Q16_INTEREST_MAP = {
    "1 적극참여희망": "HIGH",
    "2 조건부검토": "MEDIUM",
    "3 참여의향낮음": "LOW",
    "1_적극참여희망": "HIGH",
    "2_조건부검토": "MEDIUM",
    "3_참여의향낮음": "LOW",
}


def _to_response_out(resp: SurveyResponse, mask_pii: bool = False) -> SurveyResponseOut:
    raw = SurveyResponseOut.model_validate(resp).model_dump()
    formatted = format_survey_response_out(raw, mask_pii=mask_pii)
    return SurveyResponseOut.model_validate(formatted)


def _extract_survey_save_data(payload: SurveyResponseIn) -> dict[str, Any]:
    raw = payload.model_dump(exclude={"hp_website", "form_elapsed_ms"})
    return _derive_summary_from_answers(raw)


def _build_survey_url(token: str) -> str:
    return f"{settings.public_base_url.rstrip('/')}/s/{token}"


def _derive_summary_from_answers(data: dict[str, Any]) -> dict[str, Any]:
    """구글 설문지 Q1-1~Q19 answers_json에서 분석·집계용 정규 필드를 자동 추출."""
    ans: dict[str, Any] = data.get("answers_json") or {}
    if not ans:
        return data

    if ans.get("q3_1_name") and not data.get("respondent_name"):
        data["respondent_name"] = str(ans["q3_1_name"]).strip()
    if ans.get("q3_2_position") and not data.get("respondent_position"):
        data["respondent_position"] = str(ans["q3_2_position"]).strip()
    if ans.get("q3_4_company_phone") and not data.get("respondent_phone"):
        data["respondent_phone"] = str(ans["q3_4_company_phone"]).strip()
    if ans.get("q3_6_email") and not data.get("respondent_email"):
        data["respondent_email"] = str(ans["q3_6_email"]).strip()

    q4 = str(ans.get("q4_primary_category", "")).strip()
    if q4 in CATEGORY_NAME_TO_CODE:
        data["confirmed_category"] = CATEGORY_NAME_TO_CODE[q4]

    q7 = str(ans.get("q7_stage", "")).strip()
    if q7 in Q7_STAGE_MAP:
        data["confirmed_stage"] = Q7_STAGE_MAP[q7]

    q6_name = str(ans.get("q6_1_product_name", "")).strip()
    q6_desc = str(ans.get("q6_2_tech_desc", "")).strip()
    if q6_name or q6_desc:
        data["core_products_text"] = f"{q6_name} — {q6_desc}".strip(" —")

    q9 = ans.get("q9_severity_grid") or {}
    if isinstance(q9, dict) and q9:
        parsed_scores: dict[str, int] = {}
        for k, v in q9.items():
            m = re.match(r"(\d+)", str(v))
            if m:
                parsed_scores[k] = int(m.group(1))
        data["pain_point_scores"] = parsed_scores

    q10 = ans.get("q10_urgent_pains") or []
    if isinstance(q10, list) and q10:
        mapped = []
        for item in q10:
            code = Q10_PAIN_MAP.get(item)
            if code and code not in mapped:
                mapped.append(code)
        if mapped:
            data["pain_points"] = mapped

    if ans.get("q11_cert_clinical_detail"):
        data["cert_clinical_issues"] = str(ans["q11_cert_clinical_detail"]).strip()
    if ans.get("q12_1_gov_feedback"):
        data["pain_point_detail"] = str(ans["q12_1_gov_feedback"]).strip()

    q13 = str(ans.get("q13_global_exp", "")).strip()
    if q13:
        data["has_global_exp"] = q13 == "진출 경험 있음"

    q14_1 = [x for x in (ans.get("q14_1_current_regions") or []) if x != "해당 없음"]
    if q14_1:
        data["global_exp_detail"] = ", ".join(q14_1)

    q14_2 = [x for x in (ans.get("q14_2_planned_regions") or []) if x != "계획 없음"]
    if q14_2:
        data["target_regions"] = q14_2

    q15 = [x for x in (ans.get("q15_global_demands") or []) if x != "해당 없음"]
    if q15:
        data["global_demands"] = q15

    q16 = str(ans.get("q16_program_interest", "")).strip()
    if q16 in Q16_INTEREST_MAP:
        data["program_interest"] = Q16_INTEREST_MAP[q16]

    q17 = ans.get("q17_preferred_programs") or []
    q19 = str(ans.get("q19_other_opinions", "")).strip()
    if q17 or q19:
        parts = []
        if q17:
            parts.append("희망 프로그램: " + ", ".join(q17))
        if q19 and q19 != "없음":
            parts.append("건의사항: " + q19)
        if parts:
            data["needed_supports"] = " | ".join(parts)

    return data


def _sync_company_from_response(
    company: Company,
    resp: SurveyResponse,
    plain_answers: dict[str, Any] | None = None,
) -> None:
    ans: dict[str, Any] = plain_answers if plain_answers is not None else (resp.answers_json or {})

    if ans.get("q1_2_founded_year"):
        m = re.search(r"(19|20)\d{2}", str(ans["q1_2_founded_year"]))
        if m:
            company.founded_year = int(m.group(0))
    if ans.get("q1_3_region"):
        sido, sigungu, full_addr = parse_region(str(ans["q1_3_region"]))
        if sido and sido != "미확인":
            company.region_sido = sido
            if sigungu and not company.region_sigungu:
                company.region_sigungu = sigungu
            if not company.address:
                company.address = full_addr
    if ans.get("q2_company_size") in Q2_SIZE_MAP:
        company.company_size = Q2_SIZE_MAP[ans["q2_company_size"]]
    if ans.get("q3_1_name"):
        company.contact_name = str(ans["q3_1_name"]).strip()
    if ans.get("q3_4_company_phone") and not company.company_phone:
        company.company_phone = str(ans["q3_4_company_phone"]).strip()
    if ans.get("q3_6_email"):
        company.contact_email = str(ans["q3_6_email"]).strip()
        if not company.company_email:
            company.company_email = company.contact_email
    if ans.get("q6_2_tech_desc"):
        company.core_tech = str(ans["q6_2_tech_desc"]).strip()
    if ans.get("q8_certs_ip"):
        certs_list = [x for x in ans["q8_certs_ip"] if x != "해당 없음"]
        if certs_list:
            company.certifications = ", ".join(certs_list)

    if resp.confirmed_category:
        company.primary_category = resp.confirmed_category
    if resp.confirmed_stage:
        company.business_stage = resp.confirmed_stage
    if resp.core_products_text:
        company.main_products = resp.core_products_text
    company.has_global_exp = bool(resp.has_global_exp)
    if resp.global_exp_detail:
        company.global_exp_countries = resp.global_exp_detail
    if resp.target_regions:
        company.target_countries = ", ".join(resp.target_regions)
    if resp.program_interest:
        company.international_interest = resp.program_interest
    if resp.sleeptech_activity_confirmed and company.activity_status in ("UNVERIFIED", "NEEDS_REVIEW"):
        company.activity_status = "ACTIVE_SLEEPTECH"
        chk = dict(company.evidence_checklist or {})
        chk["active_business_status"] = True
        company.evidence_checklist = chk
    company.global_fit_score = compute_global_fit_score(company)


@router.get("/api/surveys", response_model=list[SurveyOut])
def list_surveys(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    surveys = db.query(Survey).options(selectinload(Survey.invitations)).order_by(Survey.id.desc()).all()
    out: list[SurveyOut] = []
    for s in surveys:
        inv_cnt = len(s.invitations)
        sub_cnt = sum(1 for i in s.invitations if i.status == "SUBMITTED")
        item = SurveyOut.model_validate(s)
        item.invitation_count = inv_cnt
        item.submitted_count = sub_cnt
        out.append(item)
    return out


@router.post("/api/surveys", response_model=SurveyOut)
def create_survey(
    payload: SurveyCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    survey = Survey(**payload.model_dump())
    db.add(survey)
    db.commit()
    db.refresh(survey)
    record_audit(db, current_user, "CREATE", "Survey", str(survey.id), survey.title, request)
    return SurveyOut.model_validate(survey)


@router.get("/api/surveys/{survey_id}/invitations", response_model=list[InvitationOut])
def list_invitations(
    survey_id: int,
    q: str = Query(""),
    status_filter: str = Query(""),
    interest: str = Query(""),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    is_viewer = current_user.role == "VIEWER"
    invs = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company), selectinload(SurveyInvitation.response))
        .filter(SurveyInvitation.survey_id == survey_id)
        .order_by(SurveyInvitation.submitted_at.desc().nullslast(), SurveyInvitation.id.asc())
        .all()
    )
    results: list[InvitationOut] = []
    for inv in invs:
        cname = inv.company.name if inv.company else ""
        if q.strip() and q.strip().lower() not in cname.lower():
            continue
        if status_filter and inv.status != status_filter:
            continue
        if interest and (not inv.response or inv.response.program_interest != interest):
            continue
        inv_email_plain = decrypt_pii(inv.respondent_email)
        results.append(
            InvitationOut(
                id=inv.id,
                survey_id=inv.survey_id,
                company_id=inv.company_id,
                company_name=cname,
                token=inv.token,
                survey_url=_build_survey_url(inv.token),
                respondent_name=inv.respondent_name,
                respondent_email=mask_email(inv_email_plain) if is_viewer else inv_email_plain,
                status=inv.status,
                submitted_at=inv.submitted_at,
                response=_to_response_out(inv.response, mask_pii=is_viewer) if inv.response else None,
            )
        )
    return results


@router.post("/api/surveys/{survey_id}/invitations/batch", response_model=list[InvitationOut])
def create_invitations_batch(
    survey_id: int,
    payload: InvitationBatchCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    survey = db.get(Survey, survey_id)
    if not survey:
        raise HTTPException(status_code=404, detail="설문을 찾을 수 없습니다.")

    existing_company_ids = {
        row[0]
        for row in db.query(SurveyInvitation.company_id)
        .filter(SurveyInvitation.survey_id == survey_id)
        .all()
    }
    created: list[SurveyInvitation] = []
    for cid in payload.company_ids:
        if cid in existing_company_ids:
            continue
        comp = db.get(Company, cid)
        if not comp:
            continue
        inv = SurveyInvitation(
            survey_id=survey_id,
            company_id=cid,
            token=secrets.token_urlsafe(16),
            respondent_name=comp.contact_name or "",
            respondent_email=comp.company_email or comp.contact_email or "",
            status="PENDING",
        )
        db.add(inv)
        created.append(inv)
    db.commit()
    record_audit(
        db,
        current_user,
        "SURVEY_INVITE",
        "Survey",
        str(survey_id),
        f"설문 링크 {len(created)}개 기업 발급",
        request,
    )
    return list_invitations(survey_id, "", "", "", db, current_user)


@router.post("/api/surveys/invitations/{invitation_id}/proxy-response", response_model=SurveyResponseOut)
def submit_proxy_response(
    invitation_id: int,
    payload: SurveyResponseIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """전화·오프라인 회신 설문 연구원 대리 입력 / 수정."""
    inv = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company), selectinload(SurveyInvitation.response))
        .filter(SurveyInvitation.id == invitation_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="초대 내역을 찾을 수 없습니다.")

    plain_data = _extract_survey_save_data(payload)
    plain_data["submitted_channel"] = "OFFLINE_PROXY"
    enc_data = encrypt_survey_data_pii(plain_data)
    if inv.response:
        for k, v in enc_data.items():
            setattr(inv.response, k, v)
        resp = inv.response
    else:
        resp = SurveyResponse(invitation_id=inv.id, **enc_data)
        db.add(resp)

    inv.status = "SUBMITTED"
    inv.submitted_at = datetime.now(timezone.utc)
    inv.respondent_name = plain_data.get("respondent_name") or inv.respondent_name
    inv.respondent_email = plain_data.get("respondent_email") or inv.respondent_email
    if inv.company:
        _sync_company_from_response(inv.company, resp, plain_answers=plain_data.get("answers_json"))

    db.commit()
    db.refresh(resp)
    record_audit(
        db,
        current_user,
        "SURVEY_PROXY_SUBMIT",
        "SurveyInvitation",
        str(inv.id),
        inv.company.name if inv.company else "",
        request,
    )
    return _to_response_out(resp, mask_pii=False)


@router.delete("/api/surveys/invitations/{invitation_id}/response")
def delete_single_survey_response(
    invitation_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    """개별 기업의 테스트/오류 설문 응답 삭제 후 응답 대기(PENDING) 상태로 복원."""
    inv = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company), selectinload(SurveyInvitation.response))
        .filter(SurveyInvitation.id == invitation_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="초대 내역을 찾을 수 없습니다.")
    cname = inv.company.name if inv.company else str(inv.company_id)
    if inv.response:
        db.delete(inv.response)
    inv.status = "PENDING"
    inv.submitted_at = None
    db.commit()
    record_audit(
        db,
        current_user,
        "SURVEY_RESPONSE_DELETE",
        "SurveyInvitation",
        str(inv.id),
        f"개별 설문 응답 삭제: {cname}",
        request,
    )
    return {"status": "ok", "message": f"{cname} 설문 응답이 삭제되었습니다."}


# --- 외부 기업 공개 응답 엔드포인트 (로그인 불필요) ---
@router.get("/api/public/survey-companies")
def list_public_company_names(db: Session = Depends(get_db)):
    """공용 설문조사(/survey)에서 기업명 자동완성·선택을 위한 한글(가나다순) 정렬 목록 반환."""
    rows = db.query(Company.id, Company.name, Company.region_sido).all()
    items = [
        {"id": r[0], "name": clean_company_display_name(r[1]), "region_sido": r[2]}
        for r in rows
        if clean_company_display_name(r[1])
    ]
    items.sort(key=lambda x: korean_company_sort_key(x["name"]))
    return items


@router.post("/api/public/survey-open", response_model=SurveyResponseOut)
def submit_open_public_survey(
    payload: SurveyResponseIn,
    request: Request,
    db: Session = Depends(get_db),
):
    """공용 설문 링크(/survey)로 접속한 기업이 직접 응답 제출 -> 다층 봇 방어 + 기존 기업 자동 매칭."""
    def _on_bot_block(action_code: str, reason: str) -> None:
        record_audit(db, None, action_code, "PublicSurvey", "open", reason, request)
        send_security_alert("공용 설문 봇·과다요청 차단", f"{action_code} / {reason}", "WARN")

    raise_if_bot_blocked(request, payload.hp_website, payload.form_elapsed_ms, _on_bot_block)

    plain_data = _extract_survey_save_data(payload)
    ans = plain_data.get("answers_json") or {}
    company_name = clean_company_display_name(str(ans.get("q1_1_company_name", "")))
    if not company_name:
        raise HTTPException(status_code=400, detail="Q2-1. 기업명은 필수 입력 항목입니다.")
    ans["q1_1_company_name"] = company_name

    # 기존 등록 기업 매칭 (정규화 기업명 비교)
    norm_target = normalize_company_name(company_name)
    matched: Company | None = None
    for c in db.query(Company).all():
        if normalize_company_name(c.name) == norm_target:
            matched = c
            break

    if not matched:
        sido, sigungu, full_addr = parse_region(str(ans.get("q1_3_region", "")))
        matched = Company(
            name=company_name,
            region_sido=sido,
            region_sigungu=sigungu,
            address=full_addr,
            company_phone=str(ans.get("q3_4_company_phone", "")).strip(),
            company_email=str(ans.get("q3_6_email", "")).strip(),
            data_source="온라인 설문 자가등록",
            discovery_sources=[{"channel": "홈페이지", "label": "온라인 설문조사 자가응답", "url": "", "note": ""}],
            activity_status="ACTIVE_SLEEPTECH",
            sleeptech_relevance_score=75,
        )
        db.add(matched)
        db.flush()

    survey = db.query(Survey).order_by(Survey.id.asc()).first()
    if not survey:
        survey = Survey(
            title="「슬립테크 연관 기업 및 산업 현황」 설문조사",
            description="창원산업진흥원 · ESG경영연구원 공동 설문조사",
            status="ACTIVE",
        )
        db.add(survey)
        db.flush()

    inv = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.response))
        .filter(SurveyInvitation.survey_id == survey.id, SurveyInvitation.company_id == matched.id)
        .first()
    )
    if not inv:
        inv = SurveyInvitation(
            survey_id=survey.id,
            company_id=matched.id,
            token=f"sleep-{matched.id:04d}-{secrets.token_hex(4)}",
            status="PENDING",
        )
        db.add(inv)
        db.flush()

    plain_data["submitted_channel"] = "ONLINE"
    enc_data = encrypt_survey_data_pii(plain_data)
    if inv.response:
        for k, v in enc_data.items():
            setattr(inv.response, k, v)
        resp = inv.response
    else:
        resp = SurveyResponse(invitation_id=inv.id, **enc_data)
        db.add(resp)

    inv.status = "SUBMITTED"
    inv.submitted_at = datetime.now(timezone.utc)
    inv.respondent_name = plain_data.get("respondent_name") or ""
    inv.respondent_email = plain_data.get("respondent_email") or ""
    _sync_company_from_response(matched, resp, plain_answers=ans)

    db.commit()
    db.refresh(resp)
    record_audit(
        db,
        None,
        "SURVEY_OPEN_SUBMIT",
        "Company",
        str(matched.id),
        f"공용 설문 제출: {matched.name}",
        request,
    )
    return _to_response_out(resp, mask_pii=False)


@router.get("/api/public/survey/{token}")
def get_public_survey(token: str, db: Session = Depends(get_db)):
    inv = (
        db.query(SurveyInvitation)
        .options(
            selectinload(SurveyInvitation.survey),
            selectinload(SurveyInvitation.company),
            selectinload(SurveyInvitation.response),
        )
        .filter(SurveyInvitation.token == token)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="유효하지 않은 설문 링크입니다.")
    c = inv.company
    return {
        "survey_title": inv.survey.title,
        "survey_description": inv.survey.description,
        "survey_status": inv.survey.status,
        "company_id": c.id,
        "company_name": c.name,
        "company_region": c.region_sido,
        "company_founded_year": c.founded_year,
        "company_size": c.company_size,
        "company_phone": c.company_phone or c.contact_phone,
        "company_email": c.company_email or c.contact_email,
        "company_category": c.primary_category,
        "company_stage": c.business_stage,
        "company_products": c.main_products,
        "company_core_tech": c.core_tech,
        "invitation_status": inv.status,
        "already_submitted": inv.status == "SUBMITTED",
        "existing_response": _to_response_out(inv.response, mask_pii=False) if inv.response else None,
    }


@router.post("/api/public/survey/{token}", response_model=SurveyResponseOut)
def submit_public_survey(
    token: str,
    payload: SurveyResponseIn,
    request: Request,
    db: Session = Depends(get_db),
):
    def _on_bot_block(action_code: str, reason: str) -> None:
        record_audit(db, None, action_code, "PublicSurvey", token[:16], reason, request)
        send_security_alert("기업별 설문 봇·과다요청 차단", f"{action_code} / {reason}", "WARN")

    raise_if_bot_blocked(request, payload.hp_website, payload.form_elapsed_ms, _on_bot_block)

    inv = (
        db.query(SurveyInvitation)
        .options(
            selectinload(SurveyInvitation.survey),
            selectinload(SurveyInvitation.company),
            selectinload(SurveyInvitation.response),
        )
        .filter(SurveyInvitation.token == token)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="유효하지 않은 설문 링크입니다.")
    if inv.survey.status == "CLOSED":
        raise HTTPException(status_code=400, detail="마감된 설문조사입니다.")

    plain_data = _extract_survey_save_data(payload)
    plain_data["submitted_channel"] = "ONLINE"
    enc_data = encrypt_survey_data_pii(plain_data)
    if inv.response:
        for k, v in enc_data.items():
            setattr(inv.response, k, v)
        resp = inv.response
    else:
        resp = SurveyResponse(invitation_id=inv.id, **enc_data)
        db.add(resp)

    inv.status = "SUBMITTED"
    inv.submitted_at = datetime.now(timezone.utc)
    inv.respondent_name = plain_data.get("respondent_name") or inv.respondent_name
    inv.respondent_email = plain_data.get("respondent_email") or inv.respondent_email
    if inv.company:
        _sync_company_from_response(inv.company, resp, plain_answers=plain_data.get("answers_json"))

    db.commit()
    db.refresh(resp)
    record_audit(
        db,
        None,
        "SURVEY_PUBLIC_SUBMIT",
        "SurveyInvitation",
        str(inv.id),
        f"외부 설문 제출: {inv.company.name if inv.company else ''}",
        request,
    )
    return _to_response_out(resp, mask_pii=False)
