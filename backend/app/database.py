import ssl
import os
from urllib.parse import urlparse, parse_qs, urlencode, urlunparse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base
from app.config import get_settings

settings = get_settings()
_db_url = (settings.database_url or "").strip()

# SQLite: usar driver async
if _db_url.startswith("sqlite://"):
    _db_url = _db_url.replace("sqlite://", "sqlite+aiosqlite://", 1)

# PostgreSQL: obligatorio usar asyncpg en producción (Render da postgresql:// y SQLAlchemy cargaría psycopg2)
if _db_url.startswith("postgresql://") and "+asyncpg" not in _db_url:
    _db_url = _db_url.replace("postgresql://", "postgresql+asyncpg://", 1)
if _db_url.startswith("postgres://"):
    _db_url = _db_url.replace("postgres://", "postgresql+asyncpg://", 1)

# Render PostgreSQL: quitar parámetros SSL de la URL para que asyncpg no use sslmode=require (verificación)
# y use solo nuestro connect_args["ssl"] con CERT_NONE (sin verificar certificado self-signed).
if "postgresql" in _db_url and "?" in _db_url:
    _parsed = urlparse(_db_url)
    _q = parse_qs(_parsed.query, keep_blank_values=True)
    for _key in ("sslmode", "sslrootcert", "sslcert", "sslkey", "sslcrl", "ssl"):
        _q.pop(_key, None)
    _new_query = urlencode(_q, doseq=True)
    _db_url = urlunparse((_parsed.scheme, _parsed.netloc, _parsed.path, _parsed.params, _new_query or "", _parsed.fragment))
    if _db_url.endswith("?"):
        _db_url = _db_url.rstrip("?")

# Render PostgreSQL puede usar certificado que falla verificación (CERTIFICATE_VERIFY_FAILED / self-signed)
_connect_args = {}
if "postgresql" in _db_url:
    # En Docker local con docker-compose, el host suele ser `db` y el Postgres del contenedor
    # normalmente NO acepta "SSL upgrade". Para evitar el error:
    #   "PostgreSQL server at 'db:5432' rejected SSL upgrade"
    # forzamos SSL solo si NO estamos conectando a un host local o si se solicita explícitamente.
    parsed = urlparse(_db_url)
    hostname = (parsed.hostname or "").lower()
    force_ssl = (os.environ.get("DB_FORCE_SSL", "") or "").strip().lower() in ("1", "true", "yes", "force")
    is_local_pg = hostname in ("localhost", "127.0.0.1", "db")

    # Importante: en Docker local el Postgres del contenedor típicamente NO acepta SSL.
    # Si dejamos connect_args vacío, asyncpg puede intentar "SSL upgrade" y falla.
    _connect_args["ssl"] = False

    if force_ssl or not is_local_pg:
        _ssl_ctx = ssl.create_default_context()
        _ssl_ctx.check_hostname = True
        _ssl_ctx.verify_mode = ssl.CERT_REQUIRED
        _connect_args["ssl"] = _ssl_ctx

engine = create_async_engine(_db_url, echo=False, connect_args=_connect_args)
AsyncSessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
Base = declarative_base()


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


def _migrate_add_mfa_columns(sync_conn):
    """Añade columnas MFA a users si no existen. create_all no añade columnas a tablas ya existentes."""
    dialect = sync_conn.engine.dialect.name
    # PostgreSQL: DEFAULT false; SQLite: DEFAULT 0
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret VARCHAR(64)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN DEFAULT false",
        ]
    else:
        stmts = [
            "ALTER TABLE users ADD COLUMN mfa_secret VARCHAR(64)",
            "ALTER TABLE users ADD COLUMN mfa_enabled BOOLEAN DEFAULT 0",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass  # columna ya existe


def _migrate_add_vendedor_clabe(sync_conn):
    """Añade columna clabe a vendedores si no existe."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmt = "ALTER TABLE vendedores ADD COLUMN IF NOT EXISTS clabe VARCHAR(22)"
    else:
        stmt = "ALTER TABLE vendedores ADD COLUMN clabe VARCHAR(22)"
    try:
        sync_conn.execute(text(stmt))
    except Exception:
        pass  # columna ya existe


def _migrate_add_user_nombre(sync_conn):
    """Añade columna nombre a users si no existe (para vendedor_ventas)."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmt = "ALTER TABLE users ADD COLUMN IF NOT EXISTS nombre VARCHAR(255)"
    else:
        stmt = "ALTER TABLE users ADD COLUMN nombre VARCHAR(255)"
    try:
        sync_conn.execute(text(stmt))
    except Exception:
        pass  # columna ya existe


def _migrate_add_user_vendedor_ventas_profile(sync_conn):
    """Añade columnas de perfil (telefono, banco, cuenta, clabe) a users para vendedor_ventas."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS telefono VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS banco VARCHAR(255)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS cuenta VARCHAR(100)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS clabe VARCHAR(22)",
        ]
    else:
        stmts = [
            "ALTER TABLE users ADD COLUMN telefono VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN banco VARCHAR(255)",
            "ALTER TABLE users ADD COLUMN cuenta VARCHAR(100)",
            "ALTER TABLE users ADD COLUMN clabe VARCHAR(22)",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass  # columna ya existe


def _migrate_add_vendedor_tarjeta(sync_conn):
    """Añade columnas tarjeta_ultimos4 y tarjeta_enc a vendedores si no existen."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE vendedores ADD COLUMN IF NOT EXISTS tarjeta_ultimos4 VARCHAR(4)",
            "ALTER TABLE vendedores ADD COLUMN IF NOT EXISTS tarjeta_enc TEXT",
        ]
    else:
        stmts = [
            "ALTER TABLE vendedores ADD COLUMN tarjeta_ultimos4 VARCHAR(4)",
            "ALTER TABLE vendedores ADD COLUMN tarjeta_enc TEXT",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass  # columna ya existe


def _migrate_add_inventario_item_media(sync_conn):
    """Añade columnas foto_url y color_hex a inventario si no existen."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE inventario ADD COLUMN IF NOT EXISTS foto_url TEXT",
            "ALTER TABLE inventario ADD COLUMN IF NOT EXISTS color_hex VARCHAR(20)",
            "ALTER TABLE inventario ADD COLUMN IF NOT EXISTS costo_unitario FLOAT DEFAULT 0",
        ]
    else:
        stmts = [
            "ALTER TABLE inventario ADD COLUMN foto_url TEXT",
            "ALTER TABLE inventario ADD COLUMN color_hex VARCHAR(20)",
            "ALTER TABLE inventario ADD COLUMN costo_unitario FLOAT DEFAULT 0",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass  # columna ya existe


def _migrate_add_user_subscription(sync_conn):
    """Añade columnas de suscripción a users si no existen."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_plan_role VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ",
        ]
    else:
        stmts = [
            "ALTER TABLE users ADD COLUMN subscription_plan_role VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN subscription_expires_at DATETIME",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass


def _migrate_add_user_horas_disenador(sync_conn):
    """Horas de uso, tipo diseñador (rookie/emanuel) y dedupe de recordatorios de suscripción."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS horas_saldo DOUBLE PRECISION DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS disenador_tipo VARCHAR(32)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_reminder_sent_at TIMESTAMPTZ",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS horas_paquete_expira_at TIMESTAMPTZ",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS recibir_alertas_suscripcion BOOLEAN DEFAULT true",
        ]
    else:
        stmts = [
            "ALTER TABLE users ADD COLUMN horas_saldo FLOAT DEFAULT 0",
            "ALTER TABLE users ADD COLUMN disenador_tipo VARCHAR(32)",
            "ALTER TABLE users ADD COLUMN subscription_reminder_sent_at DATETIME",
            "ALTER TABLE users ADD COLUMN horas_paquete_expira_at DATETIME",
            "ALTER TABLE users ADD COLUMN recibir_alertas_suscripcion BOOLEAN DEFAULT 1",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass


def _migrate_app_settings(sync_conn):
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        sync_conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS app_settings ("
                " key VARCHAR(80) PRIMARY KEY,"
                " value_json JSONB DEFAULT '{}'::jsonb)"
            )
        )
    else:
        sync_conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS app_settings ("
                " key VARCHAR(80) PRIMARY KEY,"
                " value_json JSON DEFAULT '{}')"
            )
        )
    try:
        if dialect == "postgresql":
            sync_conn.execute(
                text(
                    "INSERT INTO app_settings (key, value_json) VALUES "
                    "('alertas_automaticas_suscripcion', '{\"enabled\": true}'::jsonb) "
                    "ON CONFLICT (key) DO NOTHING"
                )
            )
        else:
            sync_conn.execute(
                text(
                    "INSERT OR IGNORE INTO app_settings (key, value_json) VALUES "
                    "('alertas_automaticas_suscripcion', '{\"enabled\": true}')"
                )
            )
    except Exception:
        pass


def _seed_default_planes_suscripcion(sync_conn):
    """Crea filas en planes_suscripcion por rol si no existen (precio editable luego vía API)."""
    dialect = sync_conn.engine.dialect.name
    defaults = [
        ("vendedor", 500.0, 30),
        ("vendedor_ventas", 500.0, 30),
        ("administrador", 0.0, 30),
        ("disenador_3d", 650.0, 30),
        ("disenador_rookie", 600.0, 30),
        ("disenador_emanuel", 750.0, 30),
    ]
    for role, precio, dias in defaults:
        try:
            if dialect == "postgresql":
                sync_conn.execute(
                    text(
                        "INSERT INTO planes_suscripcion (role, precio_mxn, periodo_dias, activo) "
                        "VALUES (:role, :precio, :dias, true) ON CONFLICT (role) DO NOTHING"
                    ),
                    {"role": role, "precio": precio, "dias": dias},
                )
            else:
                sync_conn.execute(
                    text(
                        "INSERT OR IGNORE INTO planes_suscripcion (role, precio_mxn, periodo_dias, activo) "
                        "VALUES (:role, :precio, :dias, 1)"
                    ),
                    {"role": role, "precio": precio, "dias": dias},
                )
        except Exception:
            pass


def _migrate_cotizaciones_servicios_reparacion(sync_conn):
    """Amplía cotizaciones_servicios para flujo de reparación de impresoras."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS vendedor VARCHAR(255)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS cliente_id INTEGER",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS cliente_nombre VARCHAR(255)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS marca_impresora VARCHAR(100)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS modelo_impresora VARCHAR(255)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS descripcion VARCHAR(500)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS trabajo_realizado TEXT",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS costo_reparacion DOUBLE PRECISION DEFAULT 0",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS materiales JSONB DEFAULT '[]'::jsonb",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS porcentaje_ganancia DOUBLE PRECISION DEFAULT 30",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS costo_base DOUBLE PRECISION DEFAULT 0",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS costo_final DOUBLE PRECISION DEFAULT 0",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS estado VARCHAR(30) DEFAULT 'cotizando'",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS fecha VARCHAR(20)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS venta_id INTEGER",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN IF NOT EXISTS fotos JSONB DEFAULT '[]'::jsonb",
        ]
    else:
        stmts = [
            "ALTER TABLE cotizaciones_servicios ADD COLUMN vendedor VARCHAR(255)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN cliente_id INTEGER",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN cliente_nombre VARCHAR(255)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN marca_impresora VARCHAR(100)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN modelo_impresora VARCHAR(255)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN descripcion VARCHAR(500)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN trabajo_realizado TEXT",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN costo_reparacion FLOAT DEFAULT 0",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN materiales JSON",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN porcentaje_ganancia FLOAT DEFAULT 30",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN costo_base FLOAT DEFAULT 0",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN costo_final FLOAT DEFAULT 0",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN estado VARCHAR(30) DEFAULT 'cotizando'",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN fecha VARCHAR(20)",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN venta_id INTEGER",
            "ALTER TABLE cotizaciones_servicios ADD COLUMN fotos JSON",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass


def _migrate_add_email_login_code(sync_conn):
    """Código de correo para verificar a la persona la primera vez que entra."""
    dialect = sync_conn.engine.dialect.name
    if dialect == "postgresql":
        stmts = [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS email_code_hash VARCHAR(128)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS email_code_expires TIMESTAMPTZ",
        ]
    else:
        stmts = [
            "ALTER TABLE users ADD COLUMN email_verified_at DATETIME",
            "ALTER TABLE users ADD COLUMN email_code_hash VARCHAR(128)",
            "ALTER TABLE users ADD COLUMN email_code_expires DATETIME",
        ]
    for stmt in stmts:
        try:
            sync_conn.execute(text(stmt))
        except Exception:
            pass


def _migrate_add_venta_pago(sync_conn):
    dialect = sync_conn.engine.dialect.name
    stmt = "ALTER TABLE ventas ADD COLUMN IF NOT EXISTS pago VARCHAR(20)" if dialect == "postgresql" else "ALTER TABLE ventas ADD COLUMN pago VARCHAR(20)"
    try:
        sync_conn.execute(text(stmt))
    except Exception:
        pass


def _migrate_mfa_secret_text(sync_conn):
    """El secreto cifrado no cabe en VARCHAR(64). SQLite no recorta el texto ya guardado."""
    if sync_conn.engine.dialect.name != "postgresql":
        return
    try:
        sync_conn.execute(text("ALTER TABLE users ALTER COLUMN mfa_secret TYPE TEXT"))
    except Exception:
        pass


def _migrate_cliente_creador(sync_conn):
    dialect = sync_conn.engine.dialect.name
    stmt = (
        "ALTER TABLE clientes ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER"
        if dialect == "postgresql"
        else "ALTER TABLE clientes ADD COLUMN created_by_user_id INTEGER"
    )
    try:
        sync_conn.execute(text(stmt))
    except Exception:
        pass


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_migrate_add_mfa_columns)
        await conn.run_sync(_migrate_add_email_login_code)
        await conn.run_sync(_migrate_add_vendedor_clabe)
        await conn.run_sync(_migrate_add_vendedor_tarjeta)
        await conn.run_sync(_migrate_add_user_nombre)
        await conn.run_sync(_migrate_add_user_vendedor_ventas_profile)
        await conn.run_sync(_migrate_add_inventario_item_media)
        await conn.run_sync(_migrate_add_user_subscription)
        await conn.run_sync(_migrate_add_user_horas_disenador)
        await conn.run_sync(_migrate_app_settings)
        await conn.run_sync(_seed_default_planes_suscripcion)
        await conn.run_sync(_migrate_cotizaciones_servicios_reparacion)
        await conn.run_sync(_migrate_add_venta_pago)
        await conn.run_sync(_migrate_mfa_secret_text)
        await conn.run_sync(_migrate_cliente_creador)
