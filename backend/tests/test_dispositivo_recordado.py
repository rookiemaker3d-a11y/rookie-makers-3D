"""Login con un dispositivo recordado, contra una base SQLite temporal."""
import asyncio
import os
from types import SimpleNamespace

import pytest

os.environ.setdefault("SECRET_KEY", "clave-solo-para-pruebas-0123456789abcdef")

CORREO = "prueba@example.com"
CLAVE = "Clave-de-prueba-1"


@pytest.fixture
def entorno(tmp_path, monkeypatch):
    import pyotp
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.api import auth_routes
    from app.auth import get_password_hash
    from app.database import Base, get_db
    from app.mfa_crypto import seal_mfa_secret
    from app.models import User

    engine = create_async_engine(f"sqlite+aiosqlite:///{(tmp_path / 'prueba.db').as_posix()}", poolclass=NullPool)
    sesiones = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    secreto = pyotp.random_base32()

    async def preparar():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sesiones() as db:
            user = User(
                email=CORREO,
                password_hash=get_password_hash(CLAVE),
                role="administrador",
                is_active=True,
                mfa_enabled=True,
                mfa_secret=seal_mfa_secret(secreto),
            )
            db.add(user)
            await db.commit()
            return user.id

    user_id = asyncio.run(preparar())

    async def db_prueba():
        async with sesiones() as db:
            try:
                yield db
                await db.commit()
            except Exception:
                await db.rollback()
                raise

    # Sin SMTP el login termina con el código del teléfono y no se envía ningún correo.
    settings = auth_routes.get_settings().model_copy(update={"smtp_user": "", "smtp_password": ""})
    monkeypatch.setattr(auth_routes, "get_settings", lambda: settings)

    app = FastAPI()
    app.include_router(auth_routes.router, prefix="/api")
    app.dependency_overrides[get_db] = db_prueba

    with TestClient(app, raise_server_exceptions=False) as client:
        def login(device=None, clave=CLAVE):
            return client.post("/api/auth/login", json={"email": CORREO, "password": clave, "device_token": device})

        def login_con_mfa():
            paso = login()
            assert paso.status_code == 200, paso.text
            r = client.post("/api/auth/mfa/verify-login", json={
                "temp_token": paso.json()["temp_token"], "code": pyotp.TOTP(secreto).now(),
            })
            assert r.status_code == 200, r.text
            return r.json()

        yield SimpleNamespace(client=client, login=login, login_con_mfa=login_con_mfa, user_id=user_id)


def test_dispositivo_recordado_entra_sin_mfa(entorno):
    sesion = entorno.login_con_mfa()

    r = entorno.login(sesion["device_token"])
    assert r.status_code == 200, r.text
    assert r.json()["access_token"]
    assert "mfa_required" not in r.json()

    r = entorno.login(r.json()["device_token"])
    assert r.status_code == 200, r.text
    assert r.json()["access_token"]


def test_token_emitido_antes_de_actualizar_pide_mfa(entorno):
    """La versión anterior no registraba los dispositivos: el token es válido, pero no está en la lista."""
    from app.auth import create_device_token

    r = entorno.login(create_device_token(entorno.user_id))
    assert r.status_code == 200, r.text
    assert r.json()["mfa_required"] is True
    assert "access_token" not in r.json()


def test_dispositivo_no_sustituye_la_contrasena(entorno):
    device = entorno.login_con_mfa()["device_token"]
    assert entorno.login(device, clave="incorrecta").status_code == 401


def test_dispositivo_de_otra_cuenta_pide_mfa(entorno):
    from app.auth import create_device_token

    entorno.login_con_mfa()
    r = entorno.login(create_device_token(entorno.user_id + 1))
    assert r.status_code == 200, r.text
    assert r.json()["mfa_required"] is True


@pytest.mark.parametrize("ruta", ["/api/auth/logout", "/api/auth/dispositivos/olvidar"])
def test_dispositivo_revocado_pide_mfa(entorno, ruta):
    sesion = entorno.login_con_mfa()
    r = entorno.client.post(
        ruta,
        headers={"Authorization": "Bearer " + sesion["access_token"]},
        json={"device_token": sesion["device_token"]},
    )
    assert r.status_code == 200, r.text
    r = entorno.login(sesion["device_token"])
    assert r.status_code == 200, r.text
    assert r.json()["mfa_required"] is True
