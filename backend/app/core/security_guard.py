"""행복부자시스템(trade.esgmi.com) 보안 거버넌스 모델을 슬립테크 포털에 최적화한 보안 가드 모듈.

포함 기능:
1. Nginx 리버스 프록시 환경 실제 클라이언트 IP 추출 (X-Real-IP / X-Forwarded-For)
2. AES-256-GCM 개인정보(휴대폰·이메일·전화번호) DB 암호화/복호화 및 VIEWER 권한 마스킹
3. 로그인 브루트포스 방어 (5분 내 5회 실패 → 15분 잠금 + 관리자 즉시 해제)
4. 공개 설문(/survey, /s/:token) 다층 봇 방어 (Honeypot + 2.5초 초고속 차단 + IP Rate Limit)
5. 보안 이벤트 텔레그램 비동기 실시간 경보 (미설정 시 무중단 무시)
"""

from __future__ import annotations

import base64
from collections import defaultdict
import hashlib
import os
import re
import threading
import time
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException, Request, status
import httpx

from app.core.config import get_settings

ENC_PREFIX = "enc:v1:"
PII_ANSWER_KEYS = ("q3_5_mobile", "q3_6_email", "q3_4_company_phone")

_lock = threading.Lock()
_login_failures: dict[str, list[float]] = defaultdict(list)
_login_lockouts: dict[str, float] = {}
_public_rate_hits: dict[str, list[float]] = defaultdict(list)


def get_client_ip(request: Request | None) -> str:
    if request is None:
        return "system"
    x_real = (request.headers.get("x-real-ip") or "").strip()
    if x_real:
        return x_real
    x_fwd = (request.headers.get("x-forwarded-for") or "").strip()
    if x_fwd:
        return x_fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


# --- 1. AES-256-GCM 개인정보 암복호화 & 마스킹 ---
def _get_aes_key() -> bytes:
    settings = get_settings()
    raw = settings.sleeptech_kms_key.strip() or f"{settings.jwt_secret_key}:sleeptech-kms-v1"
    return hashlib.sha256(raw.encode("utf-8")).digest()


def is_kms_explicitly_configured() -> bool:
    return bool(get_settings().sleeptech_kms_key.strip())


def encrypt_pii(value: str | None) -> str:
    if not value:
        return ""
    s = str(value).strip()
    if not s or s.startswith(ENC_PREFIX):
        return s
    nonce = os.urandom(12)
    aes = AESGCM(_get_aes_key())
    ct = aes.encrypt(nonce, s.encode("utf-8"), None)
    return ENC_PREFIX + base64.urlsafe_b64encode(nonce + ct).decode("ascii")


def decrypt_pii(value: str | None) -> str:
    if not value:
        return ""
    s = str(value)
    if not s.startswith(ENC_PREFIX):
        return s
    try:
        raw = base64.urlsafe_b64decode(s[len(ENC_PREFIX):].encode("ascii"))
        nonce, ct = raw[:12], raw[12:]
        aes = AESGCM(_get_aes_key())
        return aes.decrypt(nonce, ct, None).decode("utf-8")
    except Exception:
        return "[복호화 오류]"


def mask_phone(phone: str | None) -> str:
    s = decrypt_pii(phone)
    if not s:
        return ""
    digits = re.sub(r"\D", "", s)
    if len(digits) >= 9:
        return f"{digits[:3]}-****-{digits[-4:]}"
    if len(s) > 4:
        return s[:2] + "****" + s[-2:]
    return "****"


def mask_email(email: str | None) -> str:
    s = decrypt_pii(email)
    if not s or "@" not in s:
        return s
    local, domain = s.split("@", 1)
    if len(local) <= 2:
        masked_local = local[:1] + "*"
    else:
        masked_local = local[:2] + "*" * min(5, len(local) - 2)
    return f"{masked_local}@{domain}"


def encrypt_survey_data_pii(data: dict[str, Any]) -> dict[str, Any]:
    """DB 저장 직전 설문 응답의 개인 연락처·이메일 필드를 AES-256-GCM 암호화."""
    out = dict(data)
    if out.get("respondent_phone"):
        out["respondent_phone"] = encrypt_pii(out["respondent_phone"])
    if out.get("respondent_email"):
        out["respondent_email"] = encrypt_pii(out["respondent_email"])
    ans = dict(out.get("answers_json") or {})
    for key in PII_ANSWER_KEYS:
        if ans.get(key):
            ans[key] = encrypt_pii(str(ans[key]))
    out["answers_json"] = ans
    return out


def decrypt_answers_dict(answers: dict[str, Any] | None, mask_pii: bool = False) -> dict[str, Any]:
    ans = dict(answers or {})
    for key in PII_ANSWER_KEYS:
        if ans.get(key):
            plain = decrypt_pii(str(ans[key]))
            if mask_pii:
                ans[key] = mask_email(plain) if "email" in key else mask_phone(plain)
            else:
                ans[key] = plain
    return ans


def format_survey_response_out(resp_dict: dict[str, Any] | None, mask_pii: bool = False) -> dict[str, Any] | None:
    if not resp_dict:
        return None
    out = dict(resp_dict)
    phone_plain = decrypt_pii(out.get("respondent_phone"))
    email_plain = decrypt_pii(out.get("respondent_email"))
    out["respondent_phone"] = mask_phone(phone_plain) if mask_pii else phone_plain
    out["respondent_email"] = mask_email(email_plain) if mask_pii else email_plain
    out["answers_json"] = decrypt_answers_dict(out.get("answers_json"), mask_pii=mask_pii)
    return out


# --- 2. 로그인 브루트포스 방어 (5분 5회 실패 → 15분 잠금) ---
def _lock_key(ip: str, email: str) -> str:
    return f"{ip}|{email.strip().lower()}"


def check_login_locked(ip: str, email: str) -> int:
    """잠금 상태이면 남은 초(>0) 반환, 아니면 0."""
    now = time.time()
    key = _lock_key(ip, email)
    with _lock:
        until = _login_lockouts.get(key, 0.0)
        if until > now:
            return int(until - now) + 1
        if key in _login_lockouts:
            del _login_lockouts[key]
    return 0


def record_login_failure(ip: str, email: str) -> tuple[int, bool]:
    """실패 횟수 기록. (현재 윈도우 실패 횟수, 이번에 잠금 전환 여부) 반환."""
    settings = get_settings()
    now = time.time()
    key = _lock_key(ip, email)
    window = settings.login_window_seconds
    with _lock:
        attempts = [t for t in _login_failures[key] if now - t <= window]
        attempts.append(now)
        _login_failures[key] = attempts
        if len(attempts) >= settings.login_max_failures:
            _login_lockouts[key] = now + settings.login_lockout_seconds
            _login_failures[key] = []
            return len(attempts), True
        return len(attempts), False


def reset_login_failures(ip: str, email: str) -> None:
    key = _lock_key(ip, email)
    with _lock:
        _login_failures.pop(key, None)
        _login_lockouts.pop(key, None)


def get_active_lockouts() -> list[dict[str, Any]]:
    now = time.time()
    out: list[dict[str, Any]] = []
    with _lock:
        expired = [k for k, until in _login_lockouts.items() if until <= now]
        for k in expired:
            del _login_lockouts[k]
        for k, until in _login_lockouts.items():
            ip, email = k.split("|", 1) if "|" in k else (k, "")
            out.append({
                "key": k,
                "ip": ip,
                "email": email,
                "remaining_seconds": max(1, int(until - now)),
            })
    return out


def unlock_login_key(key: str) -> bool:
    with _lock:
        existed = key in _login_lockouts or key in _login_failures
        _login_lockouts.pop(key, None)
        _login_failures.pop(key, None)
        return existed


# --- 3. 공개 설문 다층 봇 방어 (Honeypot + 초고속 차단 + IP Rate Limit) ---
def verify_public_survey_bot_guard(
    request: Request,
    hp_website: str | None,
    form_elapsed_ms: int | None,
) -> tuple[bool, str, str]:
    """통과 시 (True, '', ''), 차단 시 (False, action_code, detail_message) 반환."""
    settings = get_settings()
    ip = get_client_ip(request)

    # 1) Honeypot 숨김 필드 검사
    if hp_website and hp_website.strip():
        return False, "BOT_BLOCKED_HONEYPOT", f"허니팟 봇 제출 차단 (IP: {ip})"

    # 2) 초고속 봇 제출 차단 (브라우저가 form_elapsed_ms 전송 시 2.5초 미만 차단)
    if form_elapsed_ms is not None and 0 <= form_elapsed_ms < settings.public_survey_min_elapsed_ms:
        return (
            False,
            "BOT_BLOCKED_FAST_SUBMIT",
            f"초고속 자동 제출 차단 ({form_elapsed_ms}ms < {settings.public_survey_min_elapsed_ms}ms, IP: {ip})",
        )

    # 3) IP 기반 Rate Limit (10분 최대 15회)
    now = time.time()
    window = settings.public_survey_rate_window_seconds
    with _lock:
        hits = [t for t in _public_rate_hits[ip] if now - t <= window]
        if len(hits) >= settings.public_survey_rate_limit:
            return (
                False,
                "RATE_LIMIT_BLOCKED",
                f"공개 설문 단시간 과다 제출 차단 ({len(hits)}회/{window}초, IP: {ip})",
            )
        hits.append(now)
        _public_rate_hits[ip] = hits

    return True, "", ""


def raise_if_bot_blocked(
    request: Request,
    hp_website: str | None,
    form_elapsed_ms: int | None,
    on_block_callback=None,
) -> None:
    ok, action_code, reason = verify_public_survey_bot_guard(request, hp_website, form_elapsed_ms)
    if not ok:
        if on_block_callback:
            on_block_callback(action_code, reason)
        code = status.HTTP_429_TOO_MANY_REQUESTS if action_code == "RATE_LIMIT_BLOCKED" else status.HTTP_400_BAD_REQUEST
        raise HTTPException(
            status_code=code,
            detail="비정상적인 자동화 요청이 감지되어 제출이 차단되었습니다. 잠시 후 다시 시도해 주세요.",
        )


# --- 4. 텔레그램 보안 실시간 경보 (비동기 백그라운드, 미설정 시 조용히 통과) ---
def is_telegram_configured() -> bool:
    s = get_settings()
    return bool(s.telegram_bot_token.strip() and s.telegram_chat_id.strip())


def send_security_alert(title: str, detail: str, severity: str = "WARN") -> None:
    """행복부자시스템 스타일 텔레그램 즉시 보안 경보 (응답 지연 0ms, 실패해도 서비스 무영향)."""
    s = get_settings()
    token = s.telegram_bot_token.strip()
    chat_id = s.telegram_chat_id.strip()
    if not token or not chat_id:
        return

    icon = "🚨" if severity == "CRITICAL" else "⚠️" if severity == "WARN" else "ℹ️"
    text = f"{icon} [슬립테크 포털 보안경보]\n• 이벤트: {title}\n• 상세: {detail}\n• 호스트: {s.app_host}"

    def _worker() -> None:
        try:
            httpx.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={"chat_id": chat_id, "text": text},
                timeout=5.0,
            )
        except Exception:
            pass

    threading.Thread(target=_worker, daemon=True).start()
