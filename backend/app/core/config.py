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

    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"
    kipris_api_key: str = ""
    ntis_api_key: str = ""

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
