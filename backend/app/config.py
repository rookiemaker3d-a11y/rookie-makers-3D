import os
from pathlib import Path

from pydantic_settings import BaseSettings
from pydantic import field_validator
from functools import lru_cache

# backend/app/config.py → backend/ y la raíz del repo. Ambos .env ya están en .gitignore.
_BACKEND_DIR = Path(__file__).resolve().parents[1]
_REPO_DIR = _BACKEND_DIR.parent
_ENV_FILES = (
    str(_REPO_DIR / ".env"),
    str(_BACKEND_DIR / ".env"),
)
DEFAULT_SECRET_KEY = "rookie-makers-3d-secret-change-in-production"


def _normalize_db_url(url: str) -> str:
    """Render y otros dan postgresql:// o postgres://; debemos usar postgresql+asyncpg:// (asyncpg, no psycopg2)."""
    if not url:
        return url
    u = url.strip()
    if u.startswith("postgresql://") and "+" not in u.split("?")[0]:
        return u.replace("postgresql://", "postgresql+asyncpg://", 1)
    if u.startswith("postgres://") and "+" not in u.split("?")[0]:
        return u.replace("postgres://", "postgresql+asyncpg://", 1)
    return u


class Settings(BaseSettings):
    app_name: str = "Rookie Makers 3D ERP"
    # SQLite por defecto; para PostgreSQL: postgresql+asyncpg://user:pass@host/db (Render inyecta postgresql://)
    database_url: str = "sqlite+aiosqlite:///./rookie_erp.db"
    local_copy_dir: str = ""
    secret_key: str = DEFAULT_SECRET_KEY
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 12  # 12 horas: alcanza una jornada y el logout lo revoca antes
    use_https: bool = False  # Si True, se añade header Strict-Transport-Security (HSTS)
    # CORS: en producción poner ej. https://tu-app.vercel.app (varios separados por coma)
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Email (Gmail SMTP): para notificaciones al vendedor cuando su cotización está lista
    smtp_host: str = "smtp.gmail.com"
    smtp_port: str = "587"
    smtp_user: str = ""  # tu_correo@gmail.com
    smtp_password: str = ""  # Contraseña de aplicación de 16 caracteres (no la de Gmail)
    email_from: str = ""  # Opcional; si está vacío se usa smtp_user
    app_base_url: str = "http://localhost:5173"  # URL del frontend para el enlace en el correo
    admin_notify_email: str = ""  # avisos de suscripción/pago; si vacío se usa smtp_user

    # Mercado Pago (suscripciones por link de pago + webhook)
    mp_access_token: str = ""
    mp_webhook_secret: str = ""  # opcional: validar firma
    mp_success_url: str = ""  # opcional: URL de retorno (pago OK)
    mp_failure_url: str = ""  # opcional: URL de retorno (pago falló)
    mp_pending_url: str = ""  # opcional: URL de retorno (pago pendiente)

    # WhatsApp Cloud API (Meta) — webhook y envío de mensajes
    whatsapp_phone_number_id: str = ""
    whatsapp_access_token: str = ""
    whatsapp_verify_token: str = ""
    whatsapp_app_secret: str = ""  # opcional: verificación X-Hub-Signature-256
    whatsapp_graph_version: str = "v22.0"

    # Ollama (contenedor Docker: http://ollama:11434)
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "llama3.2"

    # Constantes de negocio (igual que calculator_window.py)
    margen_ganancia: float = 0.50
    costo_filamento_base: float = 500.0  # MXN/kg
    costo_energia_base: float = 4.50
    costo_limpieza_base: float = 25.0
    costo_diseno_base: float = 50.0
    
    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, v):
        if isinstance(v, str):
            return _normalize_db_url(v)
        return v

    class Config:
        env_file = _ENV_FILES
        env_file_encoding = "utf-8"
        extra = "ignore"


def _reject_insecure_secret(secret: str) -> None:
    value = (secret or "").strip()
    if not value or value == DEFAULT_SECRET_KEY or len(value) < 32:
        raise RuntimeError(
            "SECRET_KEY no es válida. Pon una clave larga y única en el archivo .env local; "
            "el valor por defecto del código no se acepta."
        )


@lru_cache
def get_settings() -> Settings:
    loaded = Settings()
    _reject_insecure_secret(loaded.secret_key)
    from app.copia_local import active_copy, sqlite_path, sqlite_url

    loaded.local_copy_dir = ""
    folder = active_copy()
    if folder is not None:
        copy_db = (folder / "rookie_erp.db").resolve()
        explicit = any(k.lower() == "database_url" for k in os.environ)
        if not explicit:
            loaded.database_url = sqlite_url(copy_db)
        if sqlite_path(loaded.database_url) == copy_db:
            loaded.local_copy_dir = str(folder)
            # Una copia de prueba no debe crear cobros ni enviar mensajes reales.
            loaded.mp_access_token = ""
            loaded.whatsapp_access_token = ""
    return loaded
