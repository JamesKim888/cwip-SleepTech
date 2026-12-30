from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from sqlalchemy import inspect, text
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.routers import admin, analytics, auth, companies, discovery, exports, surveys
from app.seed import seed_initial_data

settings = get_settings()


def _ensure_company_json_columns() -> None:
    """기존 운영 SQLite/Postgres DB에 신규 컬럼이 없으면 자동 추가."""
    insp = inspect(engine)
    table_names = set(insp.get_table_names())
    with engine.begin() as conn:
        if "companies" in table_names:
            existing_cols = {c["name"] for c in insp.get_columns("companies")}
            if "patent_records" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN patent_records JSON DEFAULT '[]'"))
            if "rnd_records" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN rnd_records JSON DEFAULT '[]'"))
            if "sleeptech_employee_count" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN sleeptech_employee_count INTEGER"))
            if "tax_status" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN tax_status VARCHAR(40) DEFAULT ''"))
            if "tax_type" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN tax_type VARCHAR(120) DEFAULT ''"))
            if "nts_checked_at" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN nts_checked_at TIMESTAMP"))
            if "corp_cls" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN corp_cls VARCHAR(60) DEFAULT ''"))
            if "financial_history" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN financial_history JSON DEFAULT '[]'"))
            if "survey_excluded" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN survey_excluded BOOLEAN DEFAULT FALSE"))
            if "survey_exclude_reason" not in existing_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN survey_exclude_reason VARCHAR(200) DEFAULT ''"))
        if "survey_invitations" in table_names:
            inv_cols = {c["name"] for c in insp.get_columns("survey_invitations")}
            if "email_status" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN email_status VARCHAR(20) DEFAULT 'NOT_SENT'"))
            if "email_send_count" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN email_send_count INTEGER DEFAULT 0"))
            if "last_sent_at" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN last_sent_at TIMESTAMP"))
            if "last_sent_to" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN last_sent_to VARCHAR(255) DEFAULT ''"))
            if "last_email_error" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN last_email_error VARCHAR(500) DEFAULT ''"))
            if "phone_called" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN phone_called BOOLEAN DEFAULT FALSE"))
            if "phone_called_at" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN phone_called_at TIMESTAMP"))
            if "receipt_confirmed" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN receipt_confirmed BOOLEAN DEFAULT FALSE"))
            if "receipt_confirmed_at" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN receipt_confirmed_at TIMESTAMP"))
            if "progress_memo" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN progress_memo TEXT DEFAULT ''"))
            if "progress_updated_by" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN progress_updated_by VARCHAR(120) DEFAULT ''"))
            if "progress_updated_at" not in inv_cols:
                conn.execute(text("ALTER TABLE survey_invitations ADD COLUMN progress_updated_at TIMESTAMP"))


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    _ensure_company_json_columns()
    db = SessionLocal()
    try:
        seed_initial_data(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
    if proto == "https":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response

app.include_router(auth.router)
app.include_router(companies.router)
app.include_router(discovery.router)
app.include_router(surveys.router)
app.include_router(analytics.router)
app.include_router(exports.router)
app.include_router(admin.router)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": settings.app_name,
        "public_base_url": settings.public_base_url,
        "host": settings.app_host,
        "port": settings.app_port,
    }


# 로컬/단일서버 실행 시 빌드된 frontend/dist를 7000 포트에서 함께 서빙 (Docker Nginx 배포 시에는 미사용)
_FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        target = _FRONTEND_DIST / full_path
        if full_path and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(_FRONTEND_DIST / "index.html"))

