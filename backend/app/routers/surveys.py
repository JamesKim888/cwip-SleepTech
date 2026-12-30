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
    mask_phone,
    raise_if_bot_blocked,
    send_security_alert,
)
from app.models.entities import Company, Survey, SurveyEmailLog, SurveyInvitation, SurveyResponse, User
from app.schemas.schemas import (
    InvitationBatchCreate,
    InvitationOut,
    InvitationProgressUpdate,
    SurveyCreate,
    SurveyEmailDispatchRequest,
    SurveyEmailLogOut,
    SurveyEmailTestRequest,
    SurveyOut,
    SurveyResponseIn,
    SurveyResponseOut,
)
from app.services.email_service import (
    DEFAULT_REMIND_BODY,
    DEFAULT_REMIND_SUBJECT,
    DEFAULT_SURVEY_BODY,
    DEFAULT_SURVEY_SUBJECT,
    get_active_dispatch_job,
    parse_recipient_emails,
    render_survey_email,
    request_cancel_dispatch_job,
    resolve_invitation_emails,
    send_smtp_email,
    start_batch_dispatch,
    verify_smtp_connection,
)
from app.services.master_import_service import (
    CATEGORY_NAME_TO_CODE,
    clean_company_display_name,
    korean_company_sort_key,
    normalize_company_name,
    parse_region,
)
from app.services.public_data_service import sync_financials_from_survey_answers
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
    "적극참여희망": "HIGH",
    "조건부검토": "MEDIUM",
    "참여의향낮음": "LOW",
    "1 적극참여희망": "HIGH",
    "2 조건부검토": "MEDIUM",
    "3 참여의향낮음": "LOW",
    "1_적극참여희망": "HIGH",
    "2_조건부검토": "MEDIUM",
    "3_참여의향낮음": "LOW",
}

Q16_CANONICAL_LABEL = {
    "1 적극참여희망": "적극참여희망",
    "2 조건부검토": "조건부검토",
    "3 참여의향낮음": "참여의향낮음",
    "1_적극참여희망": "적극참여희망",
    "2_조건부검토": "조건부검토",
    "3_참여의향낮음": "참여의향낮음",
}


def _to_response_out(resp: SurveyResponse, mask_pii: bool = False) -> SurveyResponseOut:
    raw = SurveyResponseOut.model_validate(resp).model_dump()
    formatted = format_survey_response_out(raw, mask_pii=mask_pii)
    return SurveyResponseOut.model_validate(formatted)


def _extract_survey_save_data(payload: SurveyResponseIn) -> dict[str, Any]:
    raw = payload.model_dump(exclude={"hp_website", "form_elapsed_ms"})
    return _derive_summary_from_answers(raw)


def _build_survey_url(token: str) -> str:
    return f"{get_settings().public_base_url.rstrip('/')}/s/{token}"


def _mask_email_list(raw: str | None) -> str:
    if not raw:
        return ""
    parts = [p.strip() for p in str(raw).split(",") if p.strip()]
    return ", ".join(mask_email(p) for p in parts)


def _compute_progress_stage(inv: SurveyInvitation) -> str:
    """진행단계 자동 계산: 메일발송 -> 전화통화 -> 접수확인 -> 설문완료."""
    if inv.status == "SUBMITTED":
        return "SUBMITTED"
    if bool(inv.receipt_confirmed):
        return "RECEIPT_CONFIRMED"
    if bool(inv.phone_called):
        return "PHONE_CALLED"
    if (inv.email_status or "NOT_SENT") == "SENT":
        return "EMAIL_SENT"
    return "NOT_STARTED"


def _to_invitation_out(inv: SurveyInvitation, is_viewer: bool = False) -> InvitationOut:
    cname = inv.company.name if inv.company else ""
    raw_phone = ((inv.company.company_phone or inv.company.contact_phone) if inv.company else "") or ""
    inv_email_plain = decrypt_pii(inv.respondent_email)
    resolved_emails = resolve_invitation_emails(inv)
    company_email_plain = ", ".join(resolved_emails)
    last_sent_to_plain = inv.last_sent_to or ""
    return InvitationOut(
        id=inv.id,
        survey_id=inv.survey_id,
        company_id=inv.company_id,
        company_name=cname,
        company_phone=mask_phone(raw_phone) if (is_viewer and raw_phone) else raw_phone,
        token=inv.token,
        survey_url=_build_survey_url(inv.token),
        respondent_name=inv.respondent_name,
        respondent_email=mask_email(inv_email_plain) if is_viewer else inv_email_plain,
        company_email=_mask_email_list(company_email_plain) if is_viewer else company_email_plain,
        has_valid_email=len(resolved_emails) > 0,
        status=inv.status,
        submitted_at=inv.submitted_at,
        email_status=inv.email_status or "NOT_SENT",
        email_send_count=inv.email_send_count or 0,
        last_sent_at=inv.last_sent_at,
        last_sent_to=_mask_email_list(last_sent_to_plain) if is_viewer else last_sent_to_plain,
        last_email_error=inv.last_email_error or "",
        phone_called=bool(inv.phone_called),
        phone_called_at=inv.phone_called_at,
        receipt_confirmed=bool(inv.receipt_confirmed),
        receipt_confirmed_at=inv.receipt_confirmed_at,
        progress_memo=inv.progress_memo or "",
        progress_updated_by=inv.progress_updated_by or "",
        progress_updated_at=inv.progress_updated_at,
        progress_stage=_compute_progress_stage(inv),
        survey_excluded=bool(inv.company.survey_excluded) if inv.company else False,
        survey_exclude_reason=(inv.company.survey_exclude_reason or "") if inv.company else "",
        response=_to_response_out(inv.response, mask_pii=is_viewer) if inv.response else None,
    )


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
    if q16 in Q16_CANONICAL_LABEL:
        q16 = Q16_CANONICAL_LABEL[q16]
        ans["q16_program_interest"] = q16
        data["answers_json"] = ans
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
    db: Session | None = None,
) -> None:
    ans: dict[str, Any] = plain_answers if plain_answers is not None else (resp.answers_json or {})

    raw_brn = str(ans.get("q1_1_business_reg_no", "")).strip()
    if raw_brn:
        can_set_brn = True
        if db is not None:
            dup = (
                db.query(Company.id)
                .filter(Company.business_reg_no == raw_brn, Company.id != company.id)
                .first()
            )
            if dup is not None:
                can_set_brn = False
        if can_set_brn:
            company.business_reg_no = raw_brn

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
    if ans:
        sync_financials_from_survey_answers(company, ans)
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
        results.append(_to_invitation_out(inv, is_viewer=is_viewer))
    return results


@router.patch("/api/surveys/invitations/{invitation_id}/progress", response_model=InvitationOut)
def update_invitation_progress(
    invitation_id: int,
    payload: InvitationProgressUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """설문 발송 후 전화통화·접수확인 체크 및 통화/진행내용 메모 저장."""
    inv = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company), selectinload(SurveyInvitation.response))
        .filter(SurveyInvitation.id == invitation_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="초대 내역을 찾을 수 없습니다.")

    now = datetime.now(timezone.utc)
    changes: list[str] = []

    if payload.phone_called is not None:
        new_called = bool(payload.phone_called)
        if bool(inv.phone_called) != new_called:
            inv.phone_called = new_called
            inv.phone_called_at = now if new_called else None
            changes.append(f"전화통화={'완료' if new_called else '해제'}")

    if payload.receipt_confirmed is not None:
        new_rcpt = bool(payload.receipt_confirmed)
        if bool(inv.receipt_confirmed) != new_rcpt:
            inv.receipt_confirmed = new_rcpt
            inv.receipt_confirmed_at = now if new_rcpt else None
            changes.append(f"접수확인={'완료' if new_rcpt else '해제'}")

    if payload.progress_memo is not None:
        new_memo = payload.progress_memo.strip()
        if (inv.progress_memo or "") != new_memo:
            inv.progress_memo = new_memo
            changes.append("진행메모 수정")

    inv.progress_updated_by = current_user.email
    inv.progress_updated_at = now
    db.commit()
    db.refresh(inv)

    cname = inv.company.name if inv.company else str(inv.company_id)
    record_audit(
        db,
        current_user,
        "SURVEY_PROGRESS_UPDATE",
        "SurveyInvitation",
        str(inv.id),
        f"{cname}: {', '.join(changes) if changes else '진행상태 저장'} (단계={_compute_progress_stage(inv)})",
        request,
    )
    return _to_invitation_out(inv, is_viewer=False)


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
        if not comp or bool(comp.survey_excluded):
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
        _sync_company_from_response(inv.company, resp, plain_answers=plain_data.get("answers_json"), db=db)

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


# --- 설문조사 메일 자동 발송 및 이력 관리 (@esgmi.com SMTP) ---
@router.get("/api/surveys/{survey_id}/email-status")
def get_survey_email_status(
    survey_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    survey = db.get(Survey, survey_id)
    if not survey:
        raise HTTPException(status_code=404, detail="설문을 찾을 수 없습니다.")

    cfg = get_settings()
    invs = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company))
        .filter(SurveyInvitation.survey_id == survey_id)
        .all()
    )

    with_email = 0
    without_email = 0
    not_sent_eligible = 0
    sent_count = 0
    failed_count = 0
    remind_eligible = 0
    submitted_count = 0
    phone_called_count = 0
    receipt_confirmed_count = 0
    excluded_count = 0
    eligible_total = 0

    for inv in invs:
        if inv.company and bool(inv.company.survey_excluded):
            excluded_count += 1
            continue
        eligible_total += 1
        emails = resolve_invitation_emails(inv)
        has_mail = len(emails) > 0
        if has_mail:
            with_email += 1
        else:
            without_email += 1

        if inv.status == "SUBMITTED":
            submitted_count += 1
        if bool(inv.phone_called):
            phone_called_count += 1
        if bool(inv.receipt_confirmed):
            receipt_confirmed_count += 1

        es = inv.email_status or "NOT_SENT"
        if es == "SENT":
            sent_count += 1
            if has_mail and inv.status != "SUBMITTED":
                remind_eligible += 1
        elif es == "FAILED":
            failed_count += 1
        else:
            if has_mail and inv.status != "SUBMITTED":
                not_sent_eligible += 1

    return {
        "survey_id": survey_id,
        "survey_title": survey.title,
        "public_base_url": cfg.public_base_url,
        "smtp": {
            "configured": cfg.smtp_configured,
            "host": cfg.smtp_host,
            "port": cfg.smtp_port,
            "use_ssl": cfg.smtp_use_ssl,
            "use_tls": cfg.smtp_use_tls,
            "from_name": cfg.smtp_from_name,
            "from_email": cfg.effective_smtp_from_email,
            "reply_to": cfg.smtp_reply_to,
            "send_delay_seconds": cfg.smtp_send_delay_seconds,
        },
        "templates": {
            "default_subject": DEFAULT_SURVEY_SUBJECT,
            "default_body": DEFAULT_SURVEY_BODY,
            "remind_subject": DEFAULT_REMIND_SUBJECT,
            "remind_body": DEFAULT_REMIND_BODY,
        },
        "summary": {
            "total_invitations": eligible_total,
            "excluded_count": excluded_count,
            "with_email": with_email,
            "without_email": without_email,
            "not_sent_eligible": not_sent_eligible,
            "sent_count": sent_count,
            "failed_count": failed_count,
            "remind_eligible": remind_eligible,
            "submitted_count": submitted_count,
            "phone_called_count": phone_called_count,
            "receipt_confirmed_count": receipt_confirmed_count,
        },
        "active_job": get_active_dispatch_job(survey_id),
    }


@router.post("/api/surveys/{survey_id}/emails/verify-smtp")
def verify_survey_smtp(
    survey_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    if not db.get(Survey, survey_id):
        raise HTTPException(status_code=404, detail="설문을 찾을 수 없습니다.")
    try:
        return verify_smtp_connection()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/surveys/{survey_id}/emails/test")
def send_test_survey_email(
    survey_id: int,
    payload: SurveyEmailTestRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """관리자/연구원 본인 메일로 1건 시험 발송하여 스팸함·링크 동작 확인."""
    survey = db.get(Survey, survey_id)
    if not survey:
        raise HTTPException(status_code=404, detail="설문을 찾을 수 없습니다.")

    recipients = parse_recipient_emails(payload.to_email)
    if not recipients:
        raise HTTPException(status_code=400, detail="유효한 테스트 수신 이메일 주소를 입력해 주세요.")

    sample_inv: SurveyInvitation | None = None
    if payload.company_id:
        sample_inv = (
            db.query(SurveyInvitation)
            .options(selectinload(SurveyInvitation.company))
            .filter(SurveyInvitation.survey_id == survey_id, SurveyInvitation.company_id == payload.company_id)
            .first()
        )
    if not sample_inv:
        sample_inv = (
            db.query(SurveyInvitation)
            .options(selectinload(SurveyInvitation.company))
            .filter(SurveyInvitation.survey_id == survey_id)
            .order_by(SurveyInvitation.id.asc())
            .first()
        )

    company_name = sample_inv.company.name if (sample_inv and sample_inv.company) else "테스트기업"
    contact_name = (sample_inv.company.contact_name if (sample_inv and sample_inv.company) else "") or "담당자"
    survey_url = (
        _build_survey_url(sample_inv.token)
        if sample_inv
        else f"{get_settings().public_base_url.rstrip('/')}/survey"
    )
    cfg = get_settings()

    subject, plain_body, html_body = render_survey_email(
        subject_template=payload.subject or DEFAULT_SURVEY_SUBJECT,
        body_template=payload.body or DEFAULT_SURVEY_BODY,
        company_name=company_name,
        survey_url=survey_url,
        survey_title=survey.title,
        contact_name=contact_name,
        from_email=cfg.effective_smtp_from_email,
        is_test=True,
    )

    recipient_str = ", ".join(recipients)
    try:
        send_smtp_email(
            to_emails=recipients,
            subject=subject,
            plain_body=plain_body,
            html_body=html_body,
            override_settings=cfg,
        )
        db.add(
            SurveyEmailLog(
                survey_id=survey_id,
                invitation_id=sample_inv.id if sample_inv else None,
                company_id=sample_inv.company_id if sample_inv else None,
                company_name=f"[테스트] {company_name}",
                dispatch_type="TEST",
                batch_id="",
                recipient_email=recipient_str[:255],
                subject=subject[:255],
                status="SENT",
                error_message="",
                sent_by=current_user.email,
            )
        )
        db.commit()
        record_audit(
            db,
            current_user,
            "SURVEY_EMAIL_TEST",
            "Survey",
            str(survey_id),
            f"테스트 메일 발송 성공: {recipient_str}",
            request,
        )
        return {
            "status": "ok",
            "recipient": recipient_str,
            "subject": subject,
            "sample_company": company_name,
            "sample_url": survey_url,
            "message": f"테스트 메일이 {recipient_str} 로 발송되었습니다.",
        }
    except Exception as exc:
        err_msg = str(exc)[:480]
        db.add(
            SurveyEmailLog(
                survey_id=survey_id,
                invitation_id=sample_inv.id if sample_inv else None,
                company_id=sample_inv.company_id if sample_inv else None,
                company_name=f"[테스트] {company_name}",
                dispatch_type="TEST",
                batch_id="",
                recipient_email=recipient_str[:255],
                subject=subject[:255],
                status="FAILED",
                error_message=err_msg,
                sent_by=current_user.email,
            )
        )
        db.commit()
        raise HTTPException(status_code=400, detail=err_msg) from exc


@router.post("/api/surveys/{survey_id}/emails/send")
def dispatch_survey_emails(
    survey_id: int,
    payload: SurveyEmailDispatchRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    """설문 안내 메일 일괄/선택/리마인드/실패재시도 자동 발송."""
    survey = db.get(Survey, survey_id)
    if not survey:
        raise HTTPException(status_code=404, detail="설문을 찾을 수 없습니다.")

    cfg = get_settings()
    if not cfg.smtp_configured:
        raise HTTPException(
            status_code=400,
            detail="SMTP 발송 계정이 설정되지 않았습니다. .env에 SMTP_USER(@esgmi.com)와 SMTP_PASSWORD를 설정해 주세요.",
        )

    mode = (payload.mode or "BATCH_UNSENT").strip().upper()
    if mode not in ("BATCH_UNSENT", "SELECTED", "REMIND", "RETRY_FAILED"):
        raise HTTPException(status_code=400, detail=f"지원하지 않는 발송 모드입니다: {mode}")

    invs = (
        db.query(SurveyInvitation)
        .options(selectinload(SurveyInvitation.company))
        .filter(SurveyInvitation.survey_id == survey_id)
        .order_by(SurveyInvitation.id.asc())
        .all()
    )

    selected_id_set = set(payload.invitation_ids or [])
    if mode == "SELECTED" and not selected_id_set:
        raise HTTPException(status_code=400, detail="발송할 기업을 1개 이상 선택해 주세요.")

    target_ids: list[int] = []
    skipped_no_email = 0
    skipped_submitted = 0
    skipped_excluded = 0

    for inv in invs:
        if inv.company and bool(inv.company.survey_excluded):
            if mode != "SELECTED" or inv.id in selected_id_set:
                skipped_excluded += 1
            continue
        es = inv.email_status or "NOT_SENT"
        has_mail = len(resolve_invitation_emails(inv)) > 0

        if mode == "SELECTED":
            if inv.id not in selected_id_set:
                continue
            if payload.skip_submitted and inv.status == "SUBMITTED":
                skipped_submitted += 1
                continue
            if not has_mail:
                skipped_no_email += 1
                continue
            target_ids.append(inv.id)
        elif mode == "BATCH_UNSENT":
            if payload.skip_submitted and inv.status == "SUBMITTED":
                continue
            if es != "NOT_SENT":
                continue
            if not has_mail:
                skipped_no_email += 1
                continue
            target_ids.append(inv.id)
        elif mode == "REMIND":
            if inv.status == "SUBMITTED":
                continue
            if es != "SENT":
                continue
            if not has_mail:
                skipped_no_email += 1
                continue
            target_ids.append(inv.id)
        elif mode == "RETRY_FAILED":
            if payload.skip_submitted and inv.status == "SUBMITTED":
                continue
            if es != "FAILED":
                continue
            if not has_mail:
                skipped_no_email += 1
                continue
            target_ids.append(inv.id)

    if not target_ids:
        raise HTTPException(
            status_code=400,
            detail=f"발송 조건에 해당하는 유효 이메일 보유 기업이 없습니다. (설문제외: {skipped_excluded}개사, 이메일 미등록: {skipped_no_email}개사, 기응답: {skipped_submitted}개사)",
        )

    dispatch_type_map = {
        "BATCH_UNSENT": "BATCH",
        "SELECTED": "SELECTED",
        "REMIND": "REMIND",
        "RETRY_FAILED": "RETRY",
    }
    dispatch_type = dispatch_type_map[mode]
    default_subj = DEFAULT_REMIND_SUBJECT if mode == "REMIND" else DEFAULT_SURVEY_SUBJECT
    default_body = DEFAULT_REMIND_BODY if mode == "REMIND" else DEFAULT_SURVEY_BODY

    try:
        job = start_batch_dispatch(
            survey_id=survey_id,
            invitation_ids=target_ids,
            dispatch_type=dispatch_type,
            subject_tpl=payload.subject or default_subj,
            body_tpl=payload.body or default_body,
            sent_by=current_user.email,
            run_async=payload.run_async,
            db=None if payload.run_async else db,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    record_audit(
        db,
        current_user,
        "SURVEY_EMAIL_DISPATCH",
        "Survey",
        str(survey_id),
        f"설문 메일 발송 시작 ({mode}, 대상 {len(target_ids)}개사, 이메일미등록 제외 {skipped_no_email}개사, batch={job['batch_id']})",
        request,
    )
    return {
        "status": "ok",
        "mode": mode,
        "target_count": len(target_ids),
        "skipped_no_email": skipped_no_email,
        "skipped_submitted": skipped_submitted,
        "job": job,
        "message": f"총 {len(target_ids)}개사 대상으로 설문 메일 발송을 {'완료' if not payload.run_async else '시작'}했습니다.",
    }


@router.post("/api/surveys/{survey_id}/emails/cancel")
def cancel_survey_email_dispatch(
    survey_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    job = request_cancel_dispatch_job(survey_id)
    if not job:
        raise HTTPException(status_code=400, detail="현재 진행 중인 메일 발송 작업이 없습니다.")
    record_audit(
        db,
        current_user,
        "SURVEY_EMAIL_CANCEL",
        "Survey",
        str(survey_id),
        f"일괄 메일 발송 중단 요청 (batch={job['batch_id']})",
        request,
    )
    return {"status": "ok", "job": job, "message": "발송 중단 요청을 전달했습니다."}


@router.get("/api/surveys/{survey_id}/emails/logs", response_model=list[SurveyEmailLogOut])
def list_survey_email_logs(
    survey_id: int,
    dispatch_type: str = Query(""),
    status_filter: str = Query(""),
    q: str = Query(""),
    limit: int = Query(200, ge=1, le=1000),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(SurveyEmailLog).filter(SurveyEmailLog.survey_id == survey_id)
    if dispatch_type:
        query = query.filter(SurveyEmailLog.dispatch_type == dispatch_type.upper())
    if status_filter:
        query = query.filter(SurveyEmailLog.status == status_filter.upper())
    rows = query.order_by(SurveyEmailLog.id.desc()).limit(limit).all()

    is_viewer = current_user.role == "VIEWER"
    q_low = q.strip().lower()
    out: list[SurveyEmailLogOut] = []
    for r in rows:
        if q_low and q_low not in (r.company_name or "").lower() and q_low not in (r.recipient_email or "").lower():
            continue
        item = SurveyEmailLogOut.model_validate(r)
        if is_viewer:
            item.recipient_email = _mask_email_list(item.recipient_email)
        out.append(item)
    return out


# --- 외부 기업 공개 응답 엔드포인트 (로그인 불필요) ---
@router.get("/api/public/survey-companies")
def list_public_company_names(db: Session = Depends(get_db)):
    """공용 설문조사(/survey)에서 기업명 자동완성·선택을 위한 한글(가나다순) 정렬 목록 반환."""
    rows = (
        db.query(Company.id, Company.name, Company.region_sido)
        .filter((Company.survey_excluded.is_(False)) | (Company.survey_excluded.is_(None)))
        .all()
    )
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
    _sync_company_from_response(matched, resp, plain_answers=ans, db=db)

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
        "company_business_reg_no": c.business_reg_no or "",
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
        _sync_company_from_response(inv.company, resp, plain_answers=plain_data.get("answers_json"), db=db)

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
