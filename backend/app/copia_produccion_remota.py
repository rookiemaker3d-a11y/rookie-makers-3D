"""Exportación de solo lectura. Se envía por SSH al contenedor del backend en producción."""
import asyncio
import base64
import hashlib
import io
import json
import os
import ssl
import sys
import tarfile
import tempfile
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse
from uuid import UUID


def _fernet(secret):
    from cryptography.fernet import Fernet

    digest = hashlib.sha256(secret.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _json_default(value):
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"__rookie_bytes__": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, UUID):
        return str(value)
    raise TypeError("Tipo de dato no compatible: " + type(value).__name__)


def _quote(name):
    return '"' + name.replace('"', '""') + '"'


async def _read_database(settings, transfer):
    import asyncpg

    url = (settings.database_url or "").strip()
    if url.startswith("postgresql+asyncpg://"):
        url = "postgresql://" + url[len("postgresql+asyncpg://"):]
    elif url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    parsed = urlparse(url)
    if parsed.scheme != "postgresql":
        raise RuntimeError("La base de producción no es PostgreSQL.")
    query = parse_qs(parsed.query, keep_blank_values=True)
    for key in ("sslmode", "sslrootcert", "sslcert", "sslkey", "sslcrl", "ssl"):
        query.pop(key, None)
    url = urlunparse(parsed._replace(query=urlencode(query, doseq=True)))
    local = (parsed.hostname or "").lower() in ("localhost", "127.0.0.1", "db")
    force = (os.environ.get("DB_FORCE_SSL", "") or "").strip().lower() in ("1", "true", "yes", "force")
    tls = ssl.create_default_context() if (force or not local) else False

    conn = await asyncpg.connect(url, ssl=tls, timeout=15)
    try:
        for kind in ("json", "jsonb"):
            await conn.set_type_codec(kind, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")
        tables = {}
        skipped = []
        async with conn.transaction(isolation="repeatable_read", readonly=True):
            names = await conn.fetch(
                "SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' ORDER BY tablename"
            )
            for item in names:
                name = item["tablename"]
                # La misma base también contiene tablas de n8n, que no pertenecen al ERP.
                if name not in ALLOWED_TABLES:  # noqa: F821 - se antepone al enviar
                    skipped.append(name)
                    continue
                rows = []
                async for record in conn.cursor("SELECT * FROM public." + _quote(name)):
                    rows.append(dict(record))
                tables[name] = rows
    finally:
        await conn.close()

    mfa = _fernet(settings.secret_key)
    cards = _fernet((settings.secret_key or "").strip())
    for user in tables.get("users", []):
        value = (user.get("mfa_secret") or "").strip()
        if value:
            plain = mfa.decrypt(value[4:].encode("ascii")) if value.startswith("enc:") else value.encode("utf-8")
            user["mfa_secret"] = "transfer:" + transfer.encrypt(plain).decode("ascii")
        elif user.get("mfa_enabled"):
            raise RuntimeError("Un usuario tiene MFA activo sin secreto.")
        if "email_code_hash" in user:
            user["email_code_hash"] = None
        if "email_code_expires" in user:
            user["email_code_expires"] = None

    for seller in tables.get("vendedores", []):
        value = seller.get("tarjeta_enc")
        if value:
            plain = cards.decrypt(value.encode("ascii"))
            seller["tarjeta_enc"] = "transfer:" + transfer.encrypt(plain).decode("ascii")

    if "app_settings" in tables:
        tables["app_settings"] = [
            row for row in tables["app_settings"]
            if row.get("key") != "trusted_device_tokens" and not str(row.get("key", "")).startswith("lim:")
        ]
    return tables, skipped


def main():
    output = sys.stdout.buffer
    sys.stdout = sys.stderr
    try:
        from cryptography.fernet import Fernet
        from app.config import get_settings

        transfer = Fernet(TRANSFER_KEY.encode("ascii"))  # noqa: F821 - se antepone al enviar
        tables, skipped = asyncio.run(_read_database(get_settings(), transfer))
        with tempfile.SpooledTemporaryFile(max_size=16 * 1024 * 1024) as spool:
            data = json.dumps({"version": 1, "tables": tables, "skipped_tables": skipped}, default=_json_default, ensure_ascii=False).encode("utf-8")
            spool.write(data)
            spool.seek(0)
            with tarfile.open(fileobj=output, mode="w|gz") as archive:
                info = tarfile.TarInfo("data.json")
                info.size = len(data)
                info.mode = 0o600
                archive.addfile(info, spool)
                root = Path("/app/web-assets")
                if root.is_dir():
                    for path in sorted(root.rglob("*")):
                        if path.is_symlink() or not path.is_file():
                            continue
                        if root.resolve() not in path.resolve().parents:
                            continue
                        rel = path.relative_to(root).as_posix()
                        archive.add(str(path), arcname="web-assets/" + rel, recursive=False)
    except Exception as exc:
        # No imprimir el mensaje: puede contener datos de conexión o de usuarios.
        print("Error al exportar los datos: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
