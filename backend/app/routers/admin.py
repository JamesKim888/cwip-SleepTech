from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user, hash_password, record_audit, require_roles
from app.models.entities import AuditLog, TaxonomyCode, User
from app.schemas.schemas import AuditLogOut, TaxonomyCreate, TaxonomyOut, UserCreate, UserOut

settings = get_settings()
router = APIRouter(prefix="/api/admin", tags=["admin"])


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
    return user


@router.get("/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(
    limit: int = 100,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("ADMIN", "RESEARCHER")),
):
    return db.query(AuditLog).order_by(AuditLog.id.desc()).limit(limit).all()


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
            "fallback_engine": "local_domain_engine (활성)",
        },
    }
