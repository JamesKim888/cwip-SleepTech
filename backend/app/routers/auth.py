import re
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import (
    clear_session_cookie,
    create_access_token,
    get_current_user,
    hash_password,
    record_audit,
    set_session_cookie,
    verify_password,
)
from app.core.security_guard import (
    check_login_locked,
    get_client_ip,
    record_login_failure,
    reset_login_failures,
    send_security_alert,
)
from app.models.entities import User
from app.schemas.schemas import LoginRequest, PasswordChangeRequest, TokenResponse, UserOut

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _validate_password_strength(pw: str) -> None:
    if len(pw) < 8:
        raise HTTPException(status_code=400, detail="비밀번호는 최소 8자 이상이어야 합니다.")
    has_letter = bool(re.search(r"[A-Za-z]", pw))
    has_num_or_sym = bool(re.search(r"[0-9!@#$%^&*()_+\-=\[\]{};':\"\\|,.<>/?]", pw))
    if not (has_letter and has_num_or_sym):
        raise HTTPException(
            status_code=400,
            detail="비밀번호는 영문자와 숫자 또는 특수문자를 조합해 입력해 주세요.",
        )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    ip = get_client_ip(request)

    # 1. 브루트포스 잠금 확인 (5분 5회 실패 → 15분 잠금)
    locked_sec = check_login_locked(ip, email)
    if locked_sec > 0:
        mins = max(1, (locked_sec + 59) // 60)
        record_audit(db, None, "LOGIN_LOCKED_ATTEMPT", "Auth", email, f"잠금 중 로그인 재시도 (잔여 {locked_sec}초)", request)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"로그인 실패가 누적되어 계정이 일시 잠금되었습니다. 약 {mins}분 후 다시 시도해 주세요.",
        )

    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        fail_cnt, just_locked = record_login_failure(ip, email)
        if just_locked:
            record_audit(db, None, "LOGIN_LOCKED", "Auth", email, f"5회 실패로 15분 자동 잠금 (IP={ip})", request)
            send_security_alert("로그인 브루트포스 자동 잠금", f"계정={email} / IP={ip} / 15분 잠금 발동", "CRITICAL")
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="로그인 5회 연속 실패로 15분간 접속이 제한되었습니다.",
            )
        record_audit(db, None, "LOGIN_FAILED", "Auth", email, f"인증 실패 ({fail_cnt}/5회, IP={ip})", request)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"이메일 또는 비밀번호가 올바르지 않습니다. (실패 {fail_cnt}/5회)",
        )

    if not user.is_active:
        record_audit(db, user, "LOGIN_BLOCKED_ACCOUNT", "User", str(user.id), f"비활성 계정 로그인 시도 (IP={ip})", request)
        send_security_alert("차단/비활성 계정 로그인 시도", f"계정={email} / IP={ip}", "WARN")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="비활성화(차단)된 계정입니다. 관리자에게 문의하세요.")

    reset_login_failures(ip, email)
    token = create_access_token(user)
    set_session_cookie(response, token, request)
    record_audit(db, user, "LOGIN", "User", str(user.id), f"{user.email} 로그인 (HttpOnly 세션 발급)", request)
    return TokenResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    clear_session_cookie(response)
    record_audit(db, None, "LOGOUT", "Auth", "", "세션 쿠키 만료 및 로그아웃", request)
    return {"status": "ok"}


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return UserOut.model_validate(current_user)


@router.post("/change-password")
def change_password(
    payload: PasswordChangeRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="현재 비밀번호가 일치하지 않습니다.")
    _validate_password_strength(payload.new_password)

    current_user.password_hash = hash_password(payload.new_password)
    db.commit()
    db.refresh(current_user)

    # 새 비밀번호 기준으로 HttpOnly 세션 쿠키 즉시 재발급 (기존 타 기기 세션은 자동 무효화)
    new_token = create_access_token(current_user)
    set_session_cookie(response, new_token, request)
    record_audit(db, current_user, "PASSWORD_CHANGED", "User", str(current_user.id), f"{current_user.email} 비밀번호 변경", request)
    send_security_alert("계정 비밀번호 변경", f"사용자={current_user.email} / IP={get_client_ip(request)}", "INFO")
    return {"status": "ok", "message": "비밀번호가 안전하게 변경되었으며 기존 타 기기 세션이 모두 만료되었습니다."}
