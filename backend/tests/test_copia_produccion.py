import io
import json
import secrets
import sqlite3
import tarfile

import pytest
from cryptography.fernet import Fernet

from app import copia_produccion as cp
from app.config import get_settings
from app.copia_local import active_copy, sqlite_path


def _archive(path, tables, assets=None):
    data = json.dumps({"version": 1, "tables": tables}).encode("utf-8")
    with tarfile.open(path, "w:gz") as archive:
        info = tarfile.TarInfo("data.json")
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
        for name, content in (assets or {}).items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            archive.addfile(info, io.BytesIO(content))
    return path


@pytest.fixture
def local_env(tmp_path, monkeypatch):
    store = tmp_path / "store"
    original = tmp_path / "original.db"
    with sqlite3.connect(original) as conn:
        conn.execute("create table prueba (valor text)")
        conn.execute("insert into prueba values ('dato local')")
    conn.close()
    monkeypatch.setenv("ROOKIE_LOCAL_COPIES_DIR", str(store))
    monkeypatch.setenv("DATABASE_URL", "sqlite+aiosqlite:///" + original.as_posix())
    monkeypatch.setattr(cp, "BACKEND_DIR", tmp_path)
    get_settings.cache_clear()
    yield tmp_path, original
    get_settings.cache_clear()


def _data(key):
    import bcrypt

    password = secrets.token_urlsafe(18)
    hashed = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
    transfer = Fernet(key)
    totp = "JBSWY3DPEH5DPK3P"
    tables = {
        "users": [{
            "id": 7,
            "email": "prueba@example.com",
            "password_hash": hashed,
            "role": "administrador",
            "is_active": True,
            "mfa_secret": "transfer:" + transfer.encrypt(totp.encode()).decode(),
            "mfa_enabled": True,
            "email_code_hash": "codigo-pendiente",
            "created_at": "2026-03-06T22:42:00+00:00",
        }],
        "vendedores": [{
            "id": 3,
            "nombre": "Prueba",
            "correo": "vendedor@example.com",
            "tarjeta_enc": "transfer:" + transfer.encrypt(b"4111111111111111").decode(),
        }],
        "app_settings": [
            {"key": "trusted_device_tokens", "value_json": {"x": {}}},
            {"key": "lim:lock:x", "value_json": {"t": []}},
            {"key": "rookbooks_estado", "value_json": {"items": [1, 2]}},
        ],
        "archivos_cotizacion": [{
            "id": 1,
            "cotizacion_id": 1,
            "nombre_original": "a.txt",
            "content_type": "text/plain",
            "content": {"__rookie_bytes__": "aG9sYQ=="},
        }],
    }
    return tables, password, hashed, totp


def test_copia_conserva_credenciales_mfa_y_datos_locales(local_env, monkeypatch):
    from app.auth import verify_password
    from app.mfa_crypto import open_mfa_secret
    from app.services.card_crypto import decrypt_card_number

    tmp, original = local_env
    key = Fernet.generate_key()
    tables, password, hashed, totp = _data(key)
    archive = _archive(tmp / "p.tar.gz", tables, {"web-assets/gallery/a.png": b"imagen"})

    def fake_download(host, remote_dir, transfer_key, output, interactive=False):
        raise AssertionError("no debe usarse")

    monkeypatch.setattr(cp, "download", fake_download)
    backups = cp.backup_current()
    folder = cp.install(archive, key)
    assert active_copy() == folder.resolve()

    monkeypatch.delenv("DATABASE_URL")
    get_settings.cache_clear()
    settings = get_settings()
    assert sqlite_path(settings.database_url) == (folder / "rookie_erp.db").resolve()
    assert settings.local_copy_dir == str(folder.resolve())
    assert settings.mp_access_token == ""
    assert settings.whatsapp_access_token == ""

    conn = sqlite3.connect(folder / "rookie_erp.db")
    try:
        user = conn.execute(
            "select id, password_hash, is_active, mfa_secret, mfa_enabled, email_code_hash from users"
        ).fetchone()
        assert user[0] == 7
        assert user[1] == hashed
        assert verify_password(password, user[1])
        assert not verify_password(password + "x", user[1])
        assert user[2] == 1
        assert open_mfa_secret(user[3]) == totp
        assert user[4] == 1
        assert user[5] is None
        card = conn.execute("select tarjeta_enc from vendedores").fetchone()[0]
        assert decrypt_card_number(card) == "4111111111111111"
        assert conn.execute("select content from archivos_cotizacion").fetchone()[0] == b"hola"
        assert [r[0] for r in conn.execute("select key from app_settings")] == ["rookbooks_estado"]
        conn.execute("update users set nombre='cambio local'")
        conn.commit()
    finally:
        conn.close()

    assert (folder / "web-assets" / "gallery" / "a.png").read_bytes() == b"imagen"
    for db in [original, *backups]:
        conn = sqlite3.connect(db)
        try:
            assert conn.execute("select valor from prueba").fetchone()[0] == "dato local"
        finally:
            conn.close()

    assert cp.main(["--usar-original"]) == 0
    assert active_copy() is None
    assert (folder / "rookie_erp.db").exists()


@pytest.mark.parametrize("problem", ["table", "column", "path", "empty"])
def test_copia_invalida_no_cambia_base_activa(local_env, problem):
    tmp, _ = local_env
    key = Fernet.generate_key()
    tables, *_ = _data(key)
    first = cp.install(_archive(tmp / "first.tar.gz", tables), key)
    assets = {}
    if problem == "table":
        tables["tabla_desconocida"] = [{"id": 1}]
    elif problem == "column":
        tables["users"][0]["columna_desconocida"] = "dato"
    elif problem == "path":
        assets["web-assets/../../fuera.txt"] = b"x"
    elif problem == "empty":
        tables["users"] = []
    with pytest.raises(cp.CopyError):
        cp.install(_archive(tmp / "bad.tar.gz", tables, assets), key)
    assert active_copy() == first.resolve()
    assert len(list((tmp / "store" / "copies").iterdir())) == 1
    assert not (tmp / "fuera.txt").exists()


def test_fallo_de_descarga_conserva_original_y_crea_respaldo(local_env, monkeypatch):
    tmp, original = local_env

    def fail(*args, **kwargs):
        raise cp.CopyError("No hay conexión SSH con Hostinger.")

    monkeypatch.setattr(cp, "download", fail)
    assert cp.main([]) == 1
    assert active_copy() is None
    assert original.exists()
    assert list((tmp / "store" / "backups").glob("*.db"))


def test_ssh_rechaza_opciones_inyectadas(tmp_path):
    with pytest.raises(cp.CopyError):
        cp.download("-oProxyCommand=x", "/root/app", Fernet.generate_key(), tmp_path / "out")
