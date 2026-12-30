from datetime import datetime
from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user, record_audit
from app.core.security_guard import get_client_ip, send_security_alert
from app.models.entities import User
from app.services.excel_service import export_deliverable_excel
from app.services.report_service import generate_analysis_report_docx

router = APIRouter(prefix="/api/exports", tags=["exports"])


@router.get("/excel")
def export_excel(
    request: Request,
    survey_scope: str = Query(default="all"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    scope = survey_scope if survey_scope in ("all", "included", "excluded") else "all"
    content = export_deliverable_excel(db, survey_scope=scope)
    stamp = datetime.now().strftime("%Y%m%d")
    suffix = "" if scope == "all" else f"_{scope}"
    scope_desc = {"all": "전체(설문제외 구분 포함)", "included": "설문대상만", "excluded": "설문제외만"}[scope]
    record_audit(db, current_user, "EXPORT_EXCEL", "Deliverable", stamp, f"기업DB 다중시트 엑셀 다운로드 ({scope_desc})", request)
    send_security_alert("기업 DB 엑셀 다운로드", f"사용자={current_user.email} ({current_user.role}) / 범위={scope_desc} / IP={get_client_ip(request)}", "INFO")
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="sleeptech_company_db{suffix}_{stamp}.xlsx"'},
    )


@router.get("/report-docx")
def export_report_docx(
    request: Request,
    survey_scope: str = Query(default="all"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    scope = survey_scope if survey_scope in ("all", "included") else "all"
    content = generate_analysis_report_docx(db, survey_scope=scope)
    stamp = datetime.now().strftime("%Y%m%d")
    suffix = "" if scope == "all" else f"_{scope}"
    scope_desc = {"all": "전체(설문제외 구분 포함)", "included": "설문대상 기준"}[scope]
    record_audit(db, current_user, "EXPORT_REPORT", "Deliverable", stamp, f"설문·산업현황 분석 보고서(DOCX) 다운로드 ({scope_desc})", request)
    send_security_alert("분석 보고서(DOCX) 다운로드", f"사용자={current_user.email} ({current_user.role}) / 범위={scope_desc} / IP={get_client_ip(request)}", "INFO")
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="sleeptech_analysis_report{suffix}_{stamp}.docx"'},
    )
