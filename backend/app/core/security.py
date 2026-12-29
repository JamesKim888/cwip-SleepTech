from datetime import datetime, timedelta, timezone
from typing import Callable
import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security_guard import get_client_ip, send_security_alert
from app.models.entities import AuditLog, User

settings = get_settings()
bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def _password_version(user: User) -> str:
    """비밀번호 변경/초기화 시 기존 발급 쿠키·토큰을 즉시 무효화하기 위한 해시 지문."""
    return (user.password_hash or "")[-12:]


def create_access_token(user: User) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role,
        "pv": _password_version(user),
        "exp": expire,
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def set_session_cookie(response: Response, token: str, request: Request | None = None) -> None:
    is_https = False
    if request is not None:
        proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
        is_https = proto == "https"
    elif settings.public_base_url.lower().startswith("https://"):
        is_https = True

    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        httponly=True,
        secure=is_https,
        samesite="lax",
        max_age=settings.jwt_expire_minutes * 60,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=settings.session_cookie_name, path="/")


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    token: str | None = None
    if credentials and credentials.credentials:
        token = credentials.credentials
    else:
        token = request.cookies.get(settings.session_cookie_name)

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="인증 토큰 또는 세션 쿠키가 필요합니다.",
        )

    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm],
        )
        user_id = int(payload["sub"])
        token_pv = payload.get("pv")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="유효하지 않거나 만료된 인증 세션입니다.",
        )

    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="비활성화되었거나 존재하지 않는 사용자입니다.",
        )
    if token_pv and token_pv != _password_version(user):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="비밀번호가 변경되어 기존 세션이 만료되었습니다. 다시 로그인해 주세요.",
        )
    return user


def require_roles(*allowed_roles: str) -> Callable:
    def dependency(
        request: Request,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
    ) -> User:
        if current_user.role not in allowed_roles:
            ip = get_client_ip(request)
            detail = f"권한 거부 ({current_user.role} -> {request.method} {request.url.path})"
            record_audit(db, current_user, "ACCESS_DENIED", "Security", current_user.email, detail, request)
            send_security_alert("비인가 API 접근 차단(403)", f"{current_user.email} / {detail} / IP={ip}", "WARN")
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="해당 작업을 수행할 권한이 없습니다.",
            )
        return current_user

    return dependency


def record_audit(
    db: Session,
    user: User | None,
    action: str,
    target_type: str,
    target_id: str = "",
    detail: str = "",
    request: Request | None = None,
) -> None:
    ip_addr = get_client_ip(request)
    log = AuditLog(
        user_id=user.id if user else None,
        user_email=user.email if user else "public",
        action=action,
        target_type=target_type,
        target_id=str(target_id),
        detail=detail[:500],
        ip_address=ip_addr,
    )
    db.add(log)
    db.commit()
