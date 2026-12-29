from datetime import datetime
from fastapi import APIRouter, Depends, Request, Response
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
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = export_deliverable_excel(db)
    stamp = datetime.now().strftime("%Y%m%d")
    record_audit(db, current_user, "EXPORT_EXCEL", "Deliverable", stamp, "기업DB 다중시트 엑셀 다운로드", request)
    send_security_alert("기업 DB 엑셀 다운로드", f"사용자={current_user.email} ({current_user.role}) / IP={get_client_ip(request)}", "INFO")
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="sleeptech_company_db_{stamp}.xlsx"'},
    )


@router.get("/report-docx")
def export_report_docx(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = generate_analysis_report_docx(db)
    stamp = datetime.now().strftime("%Y%m%d")
    record_audit(db, current_user, "EXPORT_REPORT", "Deliverable", stamp, "설문·산업현황 분석 보고서(DOCX) 다운로드", request)
    send_security_alert("분석 보고서(DOCX) 다운로드", f"사용자={current_user.email} ({current_user.role}) / IP={get_client_ip(request)}", "INFO")
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="sleeptech_analysis_report_{stamp}.docx"'},
    )
