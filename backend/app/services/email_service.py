"""슬립테크 설문조사 자동 이메일 발송 서비스 (@esgmi.com SMTP 연동).

지원 기능:
- 이메일 주소 파싱·검증 (쉼표/세미콜론 복수 주소 자동 분리)
- 개인화 HTML + 텍스트 설문 안내 메일 템플릿 렌더링 ({company_name}, {survey_url}, {contact_name}, {survey_title})
- SMTP SSL(465) / STARTTLS(587) 연결 테스트 및 발송 (Daum Smartwork smtp.daum.net 기본 호환)
- 테스트 1건 발송 + 일괄/선택/리마인드/실패재시도 백그라운드 배치 발송 및 진행률 추적·중단
- 발송 이력 DB(SurveyEmailLog) 및 초대 상태(SurveyInvitation) 자동 동기화
"""

from __future__ import annotations

from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
import html
import re
import secrets
import smtplib
import ssl
import threading
import time
from typing import Any

from sqlalchemy.orm import Session, selectinload

from app.core.config import Settings, get_settings
from app.core.database import SessionLocal
from app.core.security_guard import decrypt_pii
from app.models.entities import Survey, SurveyEmailLog, SurveyInvitation

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")

DEFAULT_SURVEY_SUBJECT = (
    "[창원산업진흥원·ESG경영연구원] 슬립테크 연관 기업 및 산업 현황 온라인 설문조사 참여 요청 ({company_name})"
)

DEFAULT_SURVEY_BODY = """안녕하십니까, {company_name} 담당자님.

창원산업진흥원이 주관하고 ESG경영연구원이 수행 중인
「슬립테크 연관 기업 및 산업 현황조사」 조사팀입니다.

국내 슬립테크 산업 생태계 현황을 파악하고, 향후 「슬립테크 국제협력 실증·확산 지원사업」 및
기업 맞춤형 R&D·인증·해외진출 지원 정책을 수립하기 위해 온라인 수요조사를 실시하고 있습니다.
(참여기관: 서울대학교병원, 삼성병원, 범부처 통합헬스케어, 한국기계전기전자시험연구원 등)

기업 일반 현황은 국가 공공정보 공개사이트(API)를 통하여 수집 반영 하였습니다.
수정이 필요한 항목은 직접 변경이 가능합니다

바쁘시겠지만 아래 귀사 전용 링크를 통해 설문조사에 참여해 주시면 감사하겠습니다.
(소요시간 약 5분, 별도 로그인 불필요)

- 설문 대상: {company_name}
- 귀사 전용 설문 링크: {survey_url}

※ 응답해 주신 내용은 통계법에 따라 기획 목적으로만 활용됩니다.
※ 문의처: ESG경영연구원 슬립테크 조사팀 ({from_email})

※ 설문참석자 전원에게 상품권(사은품)이 발송됩니다.

감사합니다.
창원산업진흥원 · ESG경영연구원 슬립테크 조사팀 드림"""

DEFAULT_REMIND_SUBJECT = (
    "[재안내] 슬립테크 연관 기업 및 산업 현황 온라인 설문조사 참여 부탁드립니다 ({company_name})"
)

DEFAULT_REMIND_BODY = """안녕하십니까, {company_name} 담당자님.

창원산업진흥원이 주관하고 ESG경영연구원이 수행 중인
「슬립테크 연관 기업 및 산업 현황조사」 조사팀입니다.

앞서 안내드린 슬립테크 기업 현황 및 「슬립테크 국제협력 실증·확산 지원사업」 온라인 수요조사가 진행 중이며,
아직 귀사의 응답이 접수되지 않아 다시 한번 정중히 안내드립니다.
(참여기관: 서울대학교병원, 삼성병원, 범부처 통합헬스케어, 한국기계전기전자시험연구원 등)

기업 일반 현황은 국가 공공정보 공개사이트(API)를 통하여 수집 반영 하였습니다.
수정이 필요한 항목은 직접 변경이 가능합니다

아래 귀사 전용 링크로 접속하시면 로그인 없이 바로 참여하실 수 있습니다. (소요시간 약 5분)

- 설문 대상: {company_name}
- 귀사 전용 설문 링크: {survey_url}

※ 응답해 주신 내용은 통계법에 따라 기획 목적으로만 활용됩니다.
※ 문의처: ESG경영연구원 슬립테크 조사팀 ({from_email})

※ 설문참석자 전원에게 상품권(사은품)이 발송됩니다.

이미 응답을 완료하셨거나 담당자가 변경된 경우 본 메일로 회신해 주시면 신속히 반영하겠습니다.

감사합니다.
창원산업진흥원 · ESG경영연구원 슬립테크 조사팀 드림"""


_jobs_lock = threading.Lock()
_dispatch_jobs: dict[int, dict[str, Any]] = {}
_cancel_flags: dict[str, bool] = {}


def parse_recipient_emails(raw_email: str | None) -> list[str]:
    """쉼표·세미콜론·공백으로 구분된 문자열에서 유효한 이메일 목록을 중복 제거하여 추출."""
    if not raw_email:
        return []
    plain = decrypt_pii(raw_email).strip()
    if not plain:
        return []
    tokens = re.split(r"[,;\s/]+", plain)
    seen: set[str] = set()
    valid: list[str] = []
    for tok in tokens:
        cleaned = tok.strip().strip("<>\"'()")
        if not cleaned:
            continue
        low = cleaned.lower()
        if EMAIL_REGEX.match(cleaned) and low not in seen:
            seen.add(low)
            valid.append(cleaned)
    return valid


def resolve_invitation_emails(inv: SurveyInvitation) -> list[str]:
    """기업 DB 최신 이메일(company_email -> contact_email) 우선, 없으면 초대 respondent_email 사용."""
    comp = inv.company
    if comp:
        emails = parse_recipient_emails(comp.company_email)
        if emails:
            return emails
        emails = parse_recipient_emails(comp.contact_email)
        if emails:
            return emails
    return parse_recipient_emails(inv.respondent_email)


def build_survey_url(token: str, settings: Settings | None = None) -> str:
    cfg = settings or get_settings()
    return f"{cfg.public_base_url.rstrip('/')}/s/{token}"


class _SafeFormatDict(dict):
    def __missing__(self, key: str) -> str:
        return "{" + key + "}"


def render_survey_email(
    *,
    subject_template: str,
    body_template: str,
    company_name: str,
    survey_url: str,
    survey_title: str,
    contact_name: str = "",
    from_email: str = "",
    is_test: bool = False,
) -> tuple[str, str, str]:
    """플레이스홀더를 치환해 (제목, 텍스트 본문, HTML 본문) 튜플을 반환."""
    subj_tpl = (subject_template or "").strip() or DEFAULT_SURVEY_SUBJECT
    body_tpl = (body_template or "").strip() or DEFAULT_SURVEY_BODY

    ctx = _SafeFormatDict(
        company_name=company_name or "귀사",
        survey_url=survey_url,
        survey_title=survey_title or "슬립테크 연관 기업 및 산업 현황 설문조사",
        contact_name=(contact_name or "").strip() or "담당자",
        from_email=from_email or "esg@esgmi.com",
    )

    subject = subj_tpl.format_map(ctx).strip()
    if is_test and not subject.startswith("[테스트]"):
        subject = f"[테스트] {subject}"
    plain_body = body_tpl.format_map(ctx).strip()

    # HTML 본문 생성 (본문 줄바꿈·링크 이스케이프 + CTA 버튼)
    escaped_paragraphs = []
    for block in plain_body.split("\n\n"):
        lines = [html.escape(line) for line in block.split("\n")]
        joined = "<br />".join(lines)
        escaped_paragraphs.append(
            f'<p style="margin:0 0 14px 0;line-height:1.7;color:#1e293b;font-size:14px;">{joined}</p>'
        )
    body_html_inner = "\n".join(escaped_paragraphs)
    safe_url = html.escape(survey_url, quote=True)
    safe_company = html.escape(company_name or "귀사")
    safe_title = html.escape(survey_title or "슬립테크 연관 기업 및 산업 현황 설문조사")
    safe_from = html.escape(from_email or "esg@esgmi.com")
    test_banner = (
        '<div style="background:#fef3c7;border:1px solid #f59e0b;color:#92400e;'
        'padding:10px 14px;border-radius:8px;font-size:12px;margin-bottom:18px;font-weight:600;">'
        '※ 본 메일은 관리자 테스트 발송본입니다. 실제 기업 발송 전 디자인과 링크 동작을 확인해 주세요.'
        '</div>'
        if is_test
        else ""
    )

    html_body = f"""<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#f1f5f9;font-family:'Malgun Gothic','Apple SD Gothic Neo',Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;">
    <tr>
      <td style="background:linear-gradient(135deg,#0f2b5b,#1d4ed8);padding:26px 28px;color:#ffffff;">
        <div style="font-size:11px;letter-spacing:0.6px;color:#bfdbfe;font-weight:600;margin-bottom:6px;">
          창원산업진흥원 · ESG경영연구원
        </div>
        <div style="font-size:19px;font-weight:700;line-height:1.4;">
          {safe_title}
        </div>
        <div style="font-size:12px;color:#dbeafe;margin-top:8px;">
          수신 기업: <strong>{safe_company}</strong>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        {test_banner}
        {body_html_inner}
        <div style="text-align:center;margin:28px 0 22px 0;">
          <a href="{safe_url}" target="_blank" rel="noopener noreferrer"
             style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;box-shadow:0 4px 12px rgba(29,78,216,0.25);">
            온라인 설문조사 참여하기 &rarr;
          </a>
        </div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;font-size:12px;color:#475569;word-break:break-all;">
          버튼이 작동하지 않는 경우 아래 전용 주소를 복사하여 브라우저에 붙여넣어 주세요:<br />
          <a href="{safe_url}" style="color:#1d4ed8;text-decoration:underline;">{safe_url}</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 28px;font-size:11px;color:#64748b;line-height:1.6;">
        본 메일은 창원산업진흥원 「슬립테크 연관 기업 및 산업 현황조사」 과업 수행을 위해 발송된 공식 설문 안내 메일입니다.<br />
        문의 및 수신 거부 요청: <a href="mailto:{safe_from}" style="color:#475569;">{safe_from}</a>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, plain_body, html_body


def _open_smtp_client(cfg: Settings) -> smtplib.SMTP:
    host = cfg.smtp_host.strip()
    port = int(cfg.smtp_port)
    timeout = max(5, int(cfg.smtp_timeout_seconds or 15))
    use_ssl = bool(cfg.smtp_use_ssl)
    use_tls = bool(cfg.smtp_use_tls)

    if not cfg.smtp_configured:
        raise RuntimeError(
            "SMTP 발송 계정이 설정되지 않았습니다. 서버 .env 파일에 SMTP_USER(@esgmi.com)와 SMTP_PASSWORD를 입력해 주세요."
        )

    try:
        if use_ssl or (port == 465 and not use_tls):
            context = ssl.create_default_context()
            client: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=timeout, context=context)
        else:
            client = smtplib.SMTP(host, port, timeout=timeout)
            client.ehlo()
            if use_tls or port == 587:
                context = ssl.create_default_context()
                client.starttls(context=context)
                client.ehlo()
        client.login(cfg.smtp_user.strip(), cfg.smtp_password)
        return client
    except smtplib.SMTPAuthenticationError as exc:
        raise RuntimeError(
            "SMTP 인증 실패: @esgmi.com 계정(SMTP_USER) 또는 비밀번호(SMTP_PASSWORD)를 확인하고, "
            "메일 환경설정에서 POP3/IMAP/SMTP 외부 접속 허용 여부를 확인해 주세요."
        ) from exc
    except (smtplib.SMTPConnectError, TimeoutError, OSError) as exc:
        raise RuntimeError(
            f"SMTP 서버({host}:{port}) 연결 실패: 호스트·포트(SSL 465 / TLS 587) 및 서버 아웃바운드 방화벽을 확인해 주세요. ({exc})"
        ) from exc
    except smtplib.SMTPException as exc:
        raise RuntimeError(f"SMTP 오류: {exc}") from exc


def verify_smtp_connection(override_settings: Settings | None = None) -> dict[str, Any]:
    """SMTP 서버 접속 및 로그인 인증만 검증 (실제 메일 미발송)."""
    cfg = override_settings or get_settings()
    client = _open_smtp_client(cfg)
    try:
        client.noop()
    finally:
        try:
            client.quit()
        except Exception:
            pass
    return {
        "ok": True,
        "host": cfg.smtp_host,
        "port": cfg.smtp_port,
        "from_email": cfg.effective_smtp_from_email,
        "message": f"SMTP 연결 및 인증 성공 ({cfg.smtp_host}:{cfg.smtp_port} / {cfg.effective_smtp_from_email})",
    }


def send_smtp_email(
    *,
    to_emails: list[str],
    subject: str,
    plain_body: str,
    html_body: str,
    override_settings: Settings | None = None,
) -> None:
    """UTF-8 멀티파트(plain + HTML) 이메일 1건 발송."""
    cfg = override_settings or get_settings()
    recipients = [e.strip() for e in to_emails if e and e.strip()]
    if not recipients:
        raise ValueError("수신자 이메일 주소가 비어 있습니다.")

    from_email = cfg.effective_smtp_from_email
    from_name = (cfg.smtp_from_name or "").strip() or "ESG경영연구원 슬립테크 조사팀"
    domain = from_email.split("@", 1)[1] if "@" in from_email else "esgmi.com"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = ", ".join(recipients)
    if cfg.smtp_reply_to.strip():
        msg["Reply-To"] = cfg.smtp_reply_to.strip()
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)

    msg.set_content(plain_body, subtype="plain", charset="utf-8")
    msg.add_alternative(html_body, subtype="html", charset="utf-8")

    client = _open_smtp_client(cfg)
    try:
        client.send_message(msg, from_addr=from_email, to_addrs=recipients)
    except smtplib.SMTPRecipientsRefused as exc:
        raise RuntimeError(f"수신자 주소 거부: {', '.join(recipients)} ({exc})") from exc
    except smtplib.SMTPException as exc:
        raise RuntimeError(f"메일 발송 오류: {exc}") from exc
    finally:
        try:
            client.quit()
        except Exception:
            pass


def get_active_dispatch_job(survey_id: int) -> dict[str, Any] | None:
    with _jobs_lock:
        job = _dispatch_jobs.get(survey_id)
        return dict(job) if job else None


def request_cancel_dispatch_job(survey_id: int) -> dict[str, Any] | None:
    with _jobs_lock:
        job = _dispatch_jobs.get(survey_id)
        if not job or job.get("status") != "RUNNING":
            return None
        _cancel_flags[job["batch_id"]] = True
        job["cancel_requested"] = True
        return dict(job)


def _send_one_invitation(
    db: Session,
    *,
    survey: Survey,
    inv: SurveyInvitation,
    dispatch_type: str,
    batch_id: str,
    subject_tpl: str,
    body_tpl: str,
    sent_by: str,
    cfg: Settings,
) -> str:
    """개별 초대 1건 발송 + DB 이력 및 상태 갱신. 'SENT' | 'FAILED' | 'SKIPPED' 반환."""
    company_name = inv.company.name if inv.company else f"기업 #{inv.company_id}"
    contact_name = (inv.company.contact_name if inv.company else "") or inv.respondent_name or ""
    recipients = resolve_invitation_emails(inv)
    survey_url = build_survey_url(inv.token, cfg)

    if not recipients:
        log = SurveyEmailLog(
            survey_id=survey.id,
            invitation_id=inv.id,
            company_id=inv.company_id,
            company_name=company_name,
            dispatch_type=dispatch_type,
            batch_id=batch_id,
            recipient_email="",
            subject="",
            status="SKIPPED",
            error_message="유효한 기업 이메일 주소가 등록되어 있지 않습니다.",
            sent_by=sent_by,
        )
        db.add(log)
        db.commit()
        return "SKIPPED"

    subject, plain_body, html_body = render_survey_email(
        subject_template=subject_tpl,
        body_template=body_tpl,
        company_name=company_name,
        survey_url=survey_url,
        survey_title=survey.title,
        contact_name=contact_name,
        from_email=cfg.effective_smtp_from_email,
        is_test=False,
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
        now = datetime.now(timezone.utc)
        inv.email_status = "SENT"
        inv.email_send_count = (inv.email_send_count or 0) + 1
        inv.last_sent_at = now
        inv.last_sent_to = recipient_str[:255]
        inv.last_email_error = ""
        if not inv.respondent_email:
            inv.respondent_email = recipients[0]

        db.add(
            SurveyEmailLog(
                survey_id=survey.id,
                invitation_id=inv.id,
                company_id=inv.company_id,
                company_name=company_name,
                dispatch_type=dispatch_type,
                batch_id=batch_id,
                recipient_email=recipient_str[:255],
                subject=subject[:255],
                status="SENT",
                error_message="",
                sent_by=sent_by,
            )
        )
        db.commit()
        return "SENT"
    except Exception as exc:
        err_msg = str(exc)[:480]
        inv.email_status = "FAILED"
        inv.last_sent_to = recipient_str[:255]
        inv.last_email_error = err_msg
        db.add(
            SurveyEmailLog(
                survey_id=survey.id,
                invitation_id=inv.id,
                company_id=inv.company_id,
                company_name=company_name,
                dispatch_type=dispatch_type,
                batch_id=batch_id,
                recipient_email=recipient_str[:255],
                subject=subject[:255],
                status="FAILED",
                error_message=err_msg,
                sent_by=sent_by,
            )
        )
        db.commit()
        return "FAILED"


def _run_batch_worker(
    *,
    survey_id: int,
    invitation_ids: list[int],
    dispatch_type: str,
    batch_id: str,
    subject_tpl: str,
    body_tpl: str,
    sent_by: str,
    db_session: Session | None = None,
) -> dict[str, Any]:
    cfg = get_settings()
    delay = max(0.0, float(cfg.smtp_send_delay_seconds or 0.0))
    own_session = db_session is None
    db = SessionLocal() if own_session else db_session

    try:
        survey = db.get(Survey, survey_id)
        if not survey:
            with _jobs_lock:
                if survey_id in _dispatch_jobs and _dispatch_jobs[survey_id]["batch_id"] == batch_id:
                    _dispatch_jobs[survey_id]["status"] = "FAILED"
                    _dispatch_jobs[survey_id]["finished_at"] = datetime.now(timezone.utc).isoformat()
            return get_active_dispatch_job(survey_id) or {}

        total = len(invitation_ids)
        for idx, inv_id in enumerate(invitation_ids):
            with _jobs_lock:
                cancelled = _cancel_flags.get(batch_id, False)
            if cancelled:
                with _jobs_lock:
                    job = _dispatch_jobs.get(survey_id)
                    if job and job["batch_id"] == batch_id:
                        job["status"] = "CANCELLED"
                        job["current_company"] = ""
                        job["finished_at"] = datetime.now(timezone.utc).isoformat()
                return get_active_dispatch_job(survey_id) or {}

            inv = (
                db.query(SurveyInvitation)
                .options(selectinload(SurveyInvitation.company))
                .filter(SurveyInvitation.id == inv_id, SurveyInvitation.survey_id == survey_id)
                .first()
            )
            if not inv:
                with _jobs_lock:
                    job = _dispatch_jobs.get(survey_id)
                    if job and job["batch_id"] == batch_id:
                        job["processed"] += 1
                        job["skipped"] += 1
                continue

            cname = inv.company.name if inv.company else f"기업 #{inv.company_id}"
            with _jobs_lock:
                job = _dispatch_jobs.get(survey_id)
                if job and job["batch_id"] == batch_id:
                    job["current_company"] = cname

            outcome = _send_one_invitation(
                db,
                survey=survey,
                inv=inv,
                dispatch_type=dispatch_type,
                batch_id=batch_id,
                subject_tpl=subject_tpl,
                body_tpl=body_tpl,
                sent_by=sent_by,
                cfg=cfg,
            )

            with _jobs_lock:
                job = _dispatch_jobs.get(survey_id)
                if job and job["batch_id"] == batch_id:
                    job["processed"] += 1
                    if outcome == "SENT":
                        job["sent"] += 1
                    elif outcome == "FAILED":
                        job["failed"] += 1
                    else:
                        job["skipped"] += 1

            # 마지막 건이 아니면 스팸·속도제한 방지를 위해 인터벌 대기 (중단 신호 즉시 반영)
            if idx < total - 1 and delay > 0 and own_session:
                waited = 0.0
                while waited < delay:
                    with _jobs_lock:
                        if _cancel_flags.get(batch_id, False):
                            break
                    step = min(0.2, delay - waited)
                    time.sleep(step)
                    waited += step

        with _jobs_lock:
            job = _dispatch_jobs.get(survey_id)
            if job and job["batch_id"] == batch_id:
                job["status"] = "CANCELLED" if _cancel_flags.get(batch_id, False) else "COMPLETED"
                job["current_company"] = ""
                job["finished_at"] = datetime.now(timezone.utc).isoformat()
            _cancel_flags.pop(batch_id, None)

        return get_active_dispatch_job(survey_id) or {}
    finally:
        if own_session:
            db.close()


def start_batch_dispatch(
    *,
    survey_id: int,
    invitation_ids: list[int],
    dispatch_type: str,
    subject_tpl: str,
    body_tpl: str,
    sent_by: str,
    run_async: bool = True,
    db: Session | None = None,
) -> dict[str, Any]:
    """배치 발송 작업을 등록하고 백그라운드(또는 동기)로 실행."""
    batch_id = f"mail-{secrets.token_hex(6)}"
    now_iso = datetime.now(timezone.utc).isoformat()
    initial_state = {
        "batch_id": batch_id,
        "survey_id": survey_id,
        "dispatch_type": dispatch_type,
        "status": "RUNNING",
        "total": len(invitation_ids),
        "processed": 0,
        "sent": 0,
        "failed": 0,
        "skipped": 0,
        "current_company": "",
        "started_by": sent_by,
        "started_at": now_iso,
        "finished_at": None,
        "cancel_requested": False,
    }

    with _jobs_lock:
        existing = _dispatch_jobs.get(survey_id)
        if existing and existing.get("status") == "RUNNING":
            raise RuntimeError("이미 진행 중인 메일 일괄 발송 작업이 있습니다. 완료되거나 중단된 후 다시 시도해 주세요.")
        _dispatch_jobs[survey_id] = initial_state
        _cancel_flags[batch_id] = False

    if not run_async:
        return _run_batch_worker(
            survey_id=survey_id,
            invitation_ids=invitation_ids,
            dispatch_type=dispatch_type,
            batch_id=batch_id,
            subject_tpl=subject_tpl,
            body_tpl=body_tpl,
            sent_by=sent_by,
            db_session=db,
        )

    worker = threading.Thread(
        target=_run_batch_worker,
        kwargs={
            "survey_id": survey_id,
            "invitation_ids": invitation_ids,
            "dispatch_type": dispatch_type,
            "batch_id": batch_id,
            "subject_tpl": subject_tpl,
            "body_tpl": body_tpl,
            "sent_by": sent_by,
            "db_session": None,
        },
        daemon=True,
    )
    worker.start()
    return dict(initial_state)
