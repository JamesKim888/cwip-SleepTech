from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "슬립테크 연관 기업·산업 통합 관리시스템"
    app_host: str = "portal.esgmi.com"
    app_host_ip: str = "49.247.212.55"
    app_port: int = 7000  # 내부 백엔드 바인드 포트 (Nginx 80/443 리버스 프록시 연동)
    public_base_url: str = "http://portal.esgmi.com"

    database_url: str = "sqlite:///./sleeptech.db"
    jwt_secret_key: str = "sleeptech-dev-secret-key-change-in-production"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 720
    session_cookie_name: str = "sleeptech_session"

    # 행복부자시스템 방식 보안 강화 설정
    sleeptech_kms_key: str = ""  # 미설정 시 jwt_secret_key 기반 파생키 폴백 (운영 .env에 별도 32자+ 권장)
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    login_max_failures: int = 5
    login_window_seconds: int = 300
    login_lockout_seconds: int = 900
    public_survey_min_elapsed_ms: int = 2500
    public_survey_rate_limit: int = 15
    public_survey_rate_window_seconds: int = 600

    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"
    kipris_api_key: str = ""
    ntis_api_key: str = ""
    nts_businessman_api_key: str = ""
    data_go_kr_api_key: str = ""
    opendart_api_key: str = ""
    dart_api_key: str = ""

    # 설문조사 자동 발송 SMTP 설정 (@esgmi.com 회사 메일 — Daum Smartwork 기본값)
    smtp_host: str = "smtp.daum.net"
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_use_ssl: bool = True
    smtp_use_tls: bool = False
    smtp_from_name: str = "ESG경영연구원 슬립테크 조사팀"
    smtp_from_email: str = ""
    smtp_reply_to: str = ""
    smtp_send_delay_seconds: float = 1.2
    smtp_timeout_seconds: int = 15

    @property
    def effective_opendart_key(self) -> str:
        return (self.opendart_api_key or self.dart_api_key or "").strip()

    @property
    def effective_data_go_kr_key(self) -> str:
        return (self.data_go_kr_api_key or self.nts_businessman_api_key or "").strip()

    @property
    def effective_smtp_from_email(self) -> str:
        return (self.smtp_from_email or self.smtp_user or "").strip()

    @property
    def smtp_configured(self) -> bool:
        return bool(
            self.smtp_host.strip()
            and self.smtp_user.strip()
            and self.smtp_password.strip()
        )

    @property
    def cors_origins(self) -> list[str]:
        origins = {
            self.public_base_url.rstrip("/"),
            f"http://{self.app_host}:{self.app_port}",
            f"http://{self.app_host_ip}:{self.app_port}",
            f"http://{self.app_host}",
            f"https://{self.app_host}",
            f"http://{self.app_host_ip}",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:7000",
            "http://127.0.0.1:7000",
        }
        return sorted(origins)


@lru_cache
def get_settings() -> Settings:
    return Settings()
