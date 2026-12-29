from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user, hash_password, record_audit, require_roles
from app.core.security_guard import (
    get_active_lockouts,
    get_client_ip,
    is_kms_explicitly_configured,
    is_telegram_configured,
    send_security_alert,
    unlock_login_key,
)
from app.models.entities import AuditLog, SurveyInvitation, SurveyResponse, TaxonomyCode, User
from app.schemas.schemas import (
    AdminResetPasswordRequest,
    AuditLogOut,
    TaxonomyCreate,
    TaxonomyOut,
    UserCreate,
    UserOut,
    UserStatusUpdate,
)

settings = get_settings()
router = APIRouter(prefix="/api/admin", tags=["admin"])

SECURITY_ALERT_ACTIONS = (
    "LOGIN_FAILED",
    "LOGIN_LOCKED",
    "LOGIN_LOCKED_ATTEMPT",
    "LOGIN_BLOCKED_ACCOUNT",
    "ACCESS_DENIED",
    "BOT_BLOCKED_HONEYPOT",
    "BOT_BLOCKED_FAST_SUBMIT",
    "RATE_LIMIT_BLOCKED",
)


@router.get("/taxonomy", response_model=list[TaxonomyOut])
def list_taxonomy(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return (
        db.query(TaxonomyCode)
        .order_by(TaxonomyCode.group_code.asc(), TaxonomyCode.sort_order.asc())
        .all()
    )


@router.post("/taxonomy", response_model=TaxonomyOut)
def create_taxonomy(
    payload: TaxonomyCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    item = TaxonomyCode(**payload.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    record_audit(db, current_user, "CREATE", "TaxonomyCode", str(item.id), f"{item.group_code}:{item.label}", request)
    return item


@router.get("/users", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN")),
):
    return db.query(User).order_by(User.id.asc()).all()


@router.post("/users", response_model=UserOut)
def create_user(
    payload: UserCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    email = payload.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="이미 존재하는 이메일입니다.")
    user = User(
        email=email,
        name=payload.name,
        password_hash=hash_password(payload.password),
        role=payload.role,
        organization=payload.organization,
        security_pledged=payload.security_pledged,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    record_audit(db, current_user, "CREATE_USER", "User", str(user.id), f"{email} ({payload.role})", request)
    send_security_alert("신규 기관·연구진 계정 발급", f"발급자={current_user.email} / 신규={email} ({payload.role})", "INFO")
    return user


@router.patch("/users/{user_id}/status", response_model=UserOut)
def update_user_status(
    user_id: int,
    payload: UserStatusUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    """계정 활성화/차단 전환 (비활성화 시 기존 HttpOnly 세션 쿠키도 즉시 무효화)."""
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
    if user.id == current_user.id and not payload.is_active:
        raise HTTPException(status_code=400, detail="현재 로그인된 본인 계정은 비활성화할 수 없습니다.")

    user.is_active = payload.is_active
    db.commit()
    db.refresh(user)
    state_label = "활성화" if user.is_active else "차단(비활성)"
    record_audit(db, current_user, "USER_STATUS_CHANGED", "User", str(user.id), f"{user.email} → {state_label}", request)
    send_security_alert("계정 상태 변경", f"관리자={current_user.email} / 대상={user.email} → {state_label}", "WARN")
    return user


@router.post("/users/{user_id}/reset-password")
def admin_reset_password(
    user_id: int,
    payload: AdminResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    record_audit(db, current_user, "ADMIN_RESET_PASSWORD", "User", str(user.id), f"{user.email} 비밀번호 초기화", request)
    send_security_alert("관리자 비밀번호 초기화", f"관리자={current_user.email} / 대상={user.email}", "WARN")
    return {"status": "ok", "message": f"{user.email} 계정의 비밀번호가 초기화되었습니다."}


@router.get("/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(
    limit: int = 100,
    only_security: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    query = db.query(AuditLog)
    if only_security:
        query = query.filter(AuditLog.action.in_(SECURITY_ALERT_ACTIONS))
    return query.order_by(AuditLog.id.desc()).limit(limit).all()


@router.get("/security-status")
def get_security_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """행복부자시스템 기반 다층 보안 거버넌스 가동 현황 반환."""
    recent_alerts = (
        db.query(AuditLog)
        .filter(AuditLog.action.in_(SECURITY_ALERT_ACTIONS))
        .order_by(AuditLog.id.desc())
        .limit(20)
        .all()
    )
    active_users = db.query(User).filter(User.is_active.is_(True)).count()
    blocked_users = db.query(User).filter(User.is_active.is_(False)).count()
    return {
        "session_mode": "HttpOnly + SameSite=Lax 세션 쿠키 (XSS 토큰 탈취 차단 + 비밀번호 변경 시 즉시 만료)",
        "registration_mode": "폐쇄형 (관리자 직접 발급 전용 · 외부 공개 회원가입 차단)",
        "brute_force": {
            "enabled": True,
            "max_failures": settings.login_max_failures,
            "window_seconds": settings.login_window_seconds,
            "lockout_seconds": settings.login_lockout_seconds,
            "active_lockouts": get_active_lockouts() if current_user.role == "ADMIN" else [],
        },
        "public_survey_bot_guard": {
            "enabled": True,
            "honeypot": True,
            "min_elapsed_ms": settings.public_survey_min_elapsed_ms,
            "rate_limit": f"{settings.public_survey_rate_limit}회 / {settings.public_survey_rate_window_seconds // 60}분",
        },
        "pii_encryption": {
            "algorithm": "AES-256-GCM",
            "explicit_kms_key": is_kms_explicitly_configured(),
            "viewer_masking": True,
        },
        "telegram_alert": {
            "configured": is_telegram_configured(),
        },
        "security_headers": [
            "Strict-Transport-Security (HTTPS)",
            "X-Content-Type-Options: nosniff",
            "X-Frame-Options: DENY",
            "Referrer-Policy: strict-origin-when-cross-origin",
        ],
        "user_counts": {
            "active": active_users,
            "blocked": blocked_users,
        },
        "recent_security_events_count": len(recent_alerts),
    }


@router.post("/security/unlock")
def unlock_brute_force(
    key: str = Body(..., embed=True),
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    unlocked = unlock_login_key(key)
    record_audit(db, current_user, "SECURITY_UNLOCK", "Auth", key, f"잠금 수동 해제 ({'성공' if unlocked else '없음'})", request)
    send_security_alert("로그인 잠금 수동 해제", f"관리자={current_user.email} / 대상={key} / IP={get_client_ip(request)}", "INFO")
    return {"status": "ok", "unlocked": unlocked}


@router.post("/surveys/reset-all")
def reset_all_survey_responses(
    confirm_text: str = Body(..., embed=True),
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    """정식 설문 실시 전 기존 테스트/샘플 설문 응답 전체 삭제 및 초대 상태 PENDING 초기화 (기업 마스터 DB 유지)."""
    if confirm_text.strip() != "초기화":
        raise HTTPException(status_code=400, detail="확인 문구('초기화')를 정확히 입력해 주세요.")

    deleted_responses = db.query(SurveyResponse).delete(synchronize_session=False)
    invs = db.query(SurveyInvitation).all()
    reset_invs = 0
    for inv in invs:
        if inv.status != "PENDING" or inv.submitted_at is not None:
            inv.status = "PENDING"
            inv.submitted_at = None
            reset_invs += 1
    db.commit()

    record_audit(
        db,
        current_user,
        "SURVEY_RESET_ALL",
        "SurveyResponse",
        "ALL",
        f"설문 응답 전체 삭제 ({deleted_responses}건) 및 초대 {reset_invs}건 PENDING 초기화",
        request,
    )
    send_security_alert(
        "설문 응답 전체 초기화",
        f"관리자={current_user.email} / 삭제={deleted_responses}건 / IP={get_client_ip(request)}",
        "WARN",
    )
    return {
        "status": "ok",
        "deleted_responses": deleted_responses,
        "reset_invitations": reset_invs,
        "message": f"등록된 설문 결과 {deleted_responses}건을 모두 삭제하고 전체 기업을 응답 대기 상태로 초기화했습니다.",
    }


@router.get("/system-config")
def get_system_config(_: User = Depends(get_current_user)):
    return {
        "app_name": settings.app_name,
        "host_domain": settings.app_host,
        "host_ip": settings.app_host_ip,
        "port": settings.app_port,
        "public_base_url": settings.public_base_url,
        "port_removal_ready": True,
        "integrations": {
            "openai_configured": bool(settings.openai_api_key),
            "gemini_configured": bool(settings.gemini_api_key),
            "kipris_configured": bool(settings.kipris_api_key),
            "kipris_status": "실시간 연동 활성 (KIPRIS Plus REST API)" if settings.kipris_api_key else "미설정",
            "ntis_configured": bool(settings.ntis_api_key),
            "ntis_status": "실시간 연동 활성 (NTIS Open API)" if settings.ntis_api_key else "발급 대기 중 (키 입력 시 자동 활성화)",
            "nts_businessman_configured": bool(settings.nts_businessman_api_key),
            "nts_businessman_status": "실시간 연동 활성 (국세청 사업자 상태조회)" if settings.nts_businessman_api_key else "미설정",
            "opendart_configured": bool(settings.effective_opendart_key),
            "opendart_status": "실시간 연동 활성 (금융감독원 OpenDART)" if settings.effective_opendart_key else "미설정",
            "fallback_engine": "local_domain_engine (활성)",
            "kms_explicit_configured": is_kms_explicitly_configured(),
            "telegram_alert_configured": is_telegram_configured(),
            "smtp_configured": settings.smtp_configured,
            "smtp_status": (
                f"연동 활성 ({settings.effective_smtp_from_email} / {settings.smtp_host}:{settings.smtp_port})"
                if settings.smtp_configured
                else f"미설정 ({settings.smtp_host}:{settings.smtp_port} 계정·비밀번호 필요)"
            ),
        },
    }
