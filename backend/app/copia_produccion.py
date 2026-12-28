"""Copia los datos de Hostinger a una base local de prueba, sin modificar producción.

Desde backend/:
    python -m app.copia_produccion
    python -m app.copia_produccion --estado
    python -m app.copia_produccion --usar-original
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shlex
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path, PurePosixPath

from app.copia_local import active_copy, private_dir, sqlite_path, sqlite_url, storage_root

DEFAULT_HOST = "root@187.124.234.72"
DEFAULT_REMOTE_DIR = "/root/rookie-makers-3D"
BACKEND_DIR = Path(__file__).resolve().parents[1]


class CopyError(RuntimeError):
    pass


def _stamp() -> str:
    return datetime.now().strftime("%Y%m%d-%H%M%S-%f")


def backup_sqlite(source: Path, label: str = "local") -> Path:
    folder = private_dir(storage_root() / "backups")
    target = folder / f"{label}-{_stamp()}.db"
    src = sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        dst = sqlite3.connect(target)
        try:
            src.backup(dst)
            if dst.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise CopyError("El respaldo de la base local no pasó la comprobación de integridad.")
        finally:
            dst.close()
    except Exception:
        target.unlink(missing_ok=True)
        raise
    finally:
        src.close()
    if os.name != "nt":
        os.chmod(target, 0o600)
    return target


def backup_current() -> list[Path]:
    from app.config import get_settings

    url = get_settings().database_url
    current = sqlite_path(url)
    if current is None:
        raise CopyError("La base actual no es SQLite. Esta herramienta solo activa copias en el ERP local.")
    paths = [current]
    original = (BACKEND_DIR / "rookie_erp.db").resolve()
    if original not in paths:
        paths.append(original)
    backups = []
    for path in paths:
        if path.exists():
            backup = backup_sqlite(path, "copia" if active_copy() and path.parent == active_copy() else "local")
            backups.append(backup)
            print(f"Respaldo guardado: {backup}")
    return backups


def _remote_script(transfer_key: bytes) -> bytes:
    source = (Path(__file__).resolve().parent / "copia_produccion_remota.py").read_text(encoding="utf-8")
    # La definición va después del docstring y de las importaciones futuras.
    marker = "def _fernet(secret):"
    if marker not in source:
        raise CopyError("No se encontró el punto de inserción del exportador.")
    from app.database import Base
    from app import models  # noqa: F401

    allowed = sorted(Base.metadata.tables)
    source = source.replace(
        marker,
        f"TRANSFER_KEY = {transfer_key.decode('ascii')!r}\nALLOWED_TABLES = {allowed!r}\n\n\n{marker}",
        1,
    )
    return source.encode("utf-8")


def download(host: str, remote_dir: str, transfer_key: bytes, output: Path, interactive: bool = False) -> None:
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@-]*", host or ""):
        raise CopyError("Servidor SSH inválido.")
    if not remote_dir.startswith("/") or "\n" in remote_dir or "\r" in remote_dir:
        raise CopyError("La carpeta remota debe ser una ruta absoluta.")
    command = (
        f"cd {shlex.quote(remote_dir)} && "
        "docker compose exec -T backend python -B -"
    )
    args = [
        "ssh",
        "-o", "ConnectTimeout=10",
        "-o", "StrictHostKeyChecking=yes",
        "-o", "BatchMode=" + ("no" if interactive else "yes"),
        host,
        command,
    ]
    try:
        with output.open("wb") as out:
            result = subprocess.run(
                args,
                input=_remote_script(transfer_key),
                stdout=out,
                stderr=None if interactive else subprocess.PIPE,
                timeout=600,
            )
    except FileNotFoundError as exc:
        raise CopyError("No se encontró el comando ssh.") from exc
    except subprocess.TimeoutExpired as exc:
        raise CopyError("Se agotó el tiempo de descarga desde Hostinger.") from exc
    if result.returncode != 0:
        detail = (result.stderr or b"").decode("utf-8", errors="replace").lower()
        if "host key verification failed" in detail or "remote host identification has changed" in detail:
            reason = "No se pudo verificar la identidad SSH del servidor."
        elif "permission denied" in detail:
            reason = "Hostinger rechazó la autenticación SSH."
        elif "timed out" in detail or "connection refused" in detail or "no route" in detail:
            reason = "No hay conexión SSH con Hostinger."
        else:
            reason = f"La descarga desde Hostinger falló (código {result.returncode})."
        raise CopyError(reason)


def _safe_asset_path(name: str) -> PurePosixPath:
    path = PurePosixPath(name)
    parts = path.parts
    if (
        "\\" in name
        or path.is_absolute()
        or len(parts) < 2
        or parts[0] != "web-assets"
        or any(p in ("", ".", "..") or ":" in p or p.endswith((" ", ".")) for p in parts)
    ):
        raise CopyError("El archivo descargado contiene una ruta de imagen inválida.")
    return path


def unpack(archive_path: Path, folder: Path) -> dict:
    assets = private_dir(folder / "web-assets")
    data = None
    with tarfile.open(archive_path, mode="r:gz") as archive:
        for member in archive:
            if not member.isfile():
                raise CopyError("El archivo descargado contiene un elemento no permitido.")
            extracted = archive.extractfile(member)
            if extracted is None:
                raise CopyError("No se pudo leer el archivo descargado.")
            with extracted:
                if member.name == "data.json":
                    if data is not None:
                        raise CopyError("El archivo descargado contiene datos duplicados.")
                    data = json.load(extracted)
                else:
                    rel = _safe_asset_path(member.name)
                    target = assets.joinpath(*rel.parts[1:])
                    if assets.resolve() not in target.resolve().parents:
                        raise CopyError("Ruta de imagen fuera de la copia local.")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    if target.exists():
                        raise CopyError("El archivo descargado contiene imágenes duplicadas.")
                    with target.open("xb") as out:
                        shutil.copyfileobj(extracted, out)
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("tables"), dict):
        raise CopyError("El formato de los datos descargados no es válido.")
    return data


def _convert(column, value):
    from sqlalchemy import Date, DateTime, LargeBinary

    if value is None:
        return None
    kind = column.type
    if isinstance(kind, DateTime):
        parsed = datetime.fromisoformat(value) if isinstance(value, str) else value
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
        return parsed
    if isinstance(kind, Date):
        return date.fromisoformat(value) if isinstance(value, str) else value
    if isinstance(kind, LargeBinary):
        if isinstance(value, dict) and "__rookie_bytes__" in value:
            return base64.b64decode(value["__rookie_bytes__"], validate=True)
        raise CopyError(f"Dato binario inválido en {column.table.name}.{column.name}.")
    return value


def _reencrypt(value, transfer, kind: str):
    if not value:
        return value
    from app.mfa_crypto import seal_mfa_secret
    from app.services.card_crypto import encrypt_card_number

    if not isinstance(value, str) or not value.startswith("transfer:"):
        raise CopyError("Los datos cifrados descargados no tienen el formato esperado.")
    plain = transfer.decrypt(value[len("transfer:"):].encode("ascii")).decode("utf-8")
    if kind == "mfa":
        return seal_mfa_secret(plain)
    return encrypt_card_number(plain)


def write_database(data: dict, target: Path, transfer_key: bytes) -> dict[str, int]:
    from cryptography.fernet import Fernet
    from sqlalchemy import create_engine

    from app.database import Base
    from app import models  # noqa: F401

    if target.exists():
        raise CopyError("La base de destino ya existe; no se sobrescribió.")
    source = data["tables"]
    known = Base.metadata.tables
    for name, rows in source.items():
        if not isinstance(rows, list):
            raise CopyError("Formato de tabla inválido.")
        if name not in known and rows:
            raise CopyError(f"Producción contiene una tabla que esta versión local no reconoce: {name}.")
    users = source.get("users") or []
    if not users:
        raise CopyError("La copia no contiene usuarios; se conserva la base local actual.")

    transfer = Fernet(transfer_key)
    engine = create_engine("sqlite:///" + target.resolve().as_posix(), hide_parameters=True)
    counts: dict[str, int] = {}
    try:
        with engine.begin() as conn:
            Base.metadata.create_all(conn)
            for table in Base.metadata.sorted_tables:
                rows = source.get(table.name, [])
                columns = {c.name: c for c in table.columns}
                prepared = []
                for original in rows:
                    row = dict(original)
                    unknown = [k for k, v in row.items() if k not in columns and v is not None]
                    if unknown:
                        raise CopyError(
                            f"Producción contiene columnas que esta versión local no reconoce en {table.name}: "
                            + ", ".join(sorted(unknown))
                        )
                    if table.name == "app_settings":
                        key = str(row.get("key", ""))
                        if key == "trusted_device_tokens" or key.startswith("lim:"):
                            continue
                    if table.name == "users":
                        if "mfa_secret" in row:
                            row["mfa_secret"] = _reencrypt(row["mfa_secret"], transfer, "mfa")
                        if row.get("mfa_enabled") and not row.get("mfa_secret"):
                            raise CopyError("Un usuario tiene MFA activo sin secreto.")
                        row["email_code_hash"] = None
                        row["email_code_expires"] = None
                    elif table.name == "vendedores" and "tarjeta_enc" in row:
                        row["tarjeta_enc"] = _reencrypt(row["tarjeta_enc"], transfer, "card")
                    prepared.append({
                        columns[k].key: _convert(columns[k], v)
                        for k, v in row.items()
                        if k in columns
                    })
                # Insertar por grupos con las mismas columnas para respetar valores predeterminados.
                groups: dict[tuple, list] = {}
                for row in prepared:
                    groups.setdefault(tuple(sorted(row)), []).append(row)
                for group in groups.values():
                    for start in range(0, len(group), 500):
                        conn.execute(table.insert(), group[start:start + 500])
                counts[table.name] = len(prepared)
    finally:
        engine.dispose()

    check = sqlite3.connect(target.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        if check.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise CopyError("La copia local no pasó la comprobación de integridad.")
    finally:
        check.close()
    if os.name != "nt":
        os.chmod(target, 0o600)
    return counts


def activate(folder: Path) -> None:
    root = private_dir(storage_root())
    pointer = root / "active.json"
    fd, temp = tempfile.mkstemp(prefix="active-", suffix=".tmp", dir=root)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump({"copy": folder.name}, out)
        os.replace(temp, pointer)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def install(archive_path: Path, transfer_key: bytes, activate_copy: bool = True) -> Path:
    copies = private_dir(storage_root() / "copies")
    folder = copies / ("produccion-" + _stamp())
    private_dir(folder)
    try:
        data = unpack(archive_path, folder)
        counts = write_database(data, folder / "rookie_erp.db", transfer_key)
        if activate_copy:
            activate(folder)
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    print(f"Copia local creada: {folder / 'rookie_erp.db'}")
    print(f"Tablas copiadas: {len(counts)}. Usuarios copiados: {counts.get('users', 0)}.")
    skipped = data.get("skipped_tables") or []
    if skipped:
        print(f"Tablas externas al ERP omitidas (por ejemplo, n8n): {len(skipped)}.")
    return folder


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Copia los datos de Hostinger a una base local de prueba.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--estado", action="store_true", help="Muestra qué base local está activa.")
    mode.add_argument("--usar-original", action="store_true", help="Vuelve a la base local anterior.")
    mode.add_argument("--preparar-exportacion", action="store_true", help="Genera un exportador para usarlo desde la consola de Hostinger.")
    mode.add_argument("--importar", metavar="ARCHIVO", help="Importa el archivo generado con --preparar-exportacion.")
    mode.add_argument("--activar", metavar="CARPETA", help="Activa una copia local creada anteriormente.")
    parser.add_argument("--host", default=DEFAULT_HOST, help="Servidor SSH de Hostinger.")
    parser.add_argument("--directorio-remoto", default=DEFAULT_REMOTE_DIR)
    parser.add_argument("--interactivo", action="store_true", help="Permite escribir la contraseña SSH en la terminal.")
    parser.add_argument("--sin-activar", action="store_true", help="Crea la copia sin cambiar la base activa.")
    args = parser.parse_args(argv)

    try:
        root = private_dir(storage_root())
        if args.estado:
            folder = active_copy()
            if folder:
                print(f"Copia de prueba activa: {folder / 'rookie_erp.db'}")
            else:
                print("No hay una copia de prueba activa. Se usa la configuración local habitual.")
            return 0

        if args.usar_original:
            pointer = root / "active.json"
            try:
                folder = active_copy()
            except RuntimeError:
                folder = None
            if folder:
                print(f"Respaldo guardado: {backup_sqlite(folder / 'rookie_erp.db', 'copia')}")
            pointer.unlink(missing_ok=True)
            print("Se restauró la configuración local anterior. Las copias se conservan. Reinicia el backend local.")
            return 0

        if args.activar:
            folder = Path(args.activar).expanduser()
            if not folder.is_absolute():
                folder = root / "copies" / folder
            folder = folder.resolve()
            if (
                folder.parent != (root / "copies").resolve()
                or not (folder / "rookie_erp.db").is_file()
                or not (folder / "web-assets").is_dir()
            ):
                raise CopyError("La copia indicada no existe o está incompleta.")
            backup_current()
            activate(folder)
            print("Copia activada. Reinicia el backend local para usarla.")
            return 0

        from cryptography.fernet import Fernet

        offline_key = root / "offline-transfer.key"
        if args.preparar_exportacion:
            if offline_key.exists():
                raise CopyError(
                    "Ya hay una exportación manual preparada. Importa su archivo o elimina "
                    f"{offline_key} y vuelve a prepararla."
                )
            key = Fernet.generate_key()
            fd = os.open(offline_key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as out:
                out.write(key)
            exporter = root / "exportar-produccion.py"
            exporter.write_bytes(_remote_script(key))
            print(f"Exportador generado: {exporter}")
            print("Contiene una clave temporal. No lo subas al repositorio.")
            return 0

        backup_current()
        with tempfile.TemporaryDirectory(prefix="descarga-", dir=root) as temp:
            archive = Path(temp) / "produccion.tar.gz"
            if args.importar:
                if not offline_key.exists():
                    raise CopyError("No hay una exportación manual preparada.")
                key = offline_key.read_bytes()
                archive = Path(args.importar).expanduser().resolve()
            else:
                key = Fernet.generate_key()
                download(args.host, args.directorio_remoto, key, archive, args.interactivo)
            folder = install(archive, key, activate_copy=not args.sin_activar)

        if args.importar:
            offline_key.unlink(missing_ok=True)
            (root / "exportar-produccion.py").unlink(missing_ok=True)

        if args.sin_activar:
            print("La copia se creó sin activarla. La base activa no cambió.")
        else:
            print("Copia activada. Reinicia el backend local para usarla.")
            print("Entra con tu contraseña del sitio web y completa la verificación en dos pasos.")
        return 0
    except CopyError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"Error al crear o cambiar la copia local: {type(exc).__name__}.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
