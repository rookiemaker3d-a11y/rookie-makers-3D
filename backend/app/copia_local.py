"""Ubicación de las copias locales de prueba. Se guardan fuera del repositorio."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

_REPO_DIR = Path(__file__).resolve().parents[2]


def storage_root() -> Path:
    override = os.environ.get("ROOKIE_LOCAL_COPIES_DIR")
    if override:
        return Path(override).expanduser().resolve()
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
    else:
        base = Path.home() / ".local" / "share"
    key = os.path.normcase(str(_REPO_DIR))
    scope = hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
    return base / "RookieERP" / scope


def private_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name != "nt":
        os.chmod(path, 0o700)
    return path


def active_copy() -> Path | None:
    root = storage_root()
    pointer = root / "active.json"
    if not pointer.exists():
        return None
    try:
        name = json.loads(pointer.read_text(encoding="utf-8"))["copy"]
        if not isinstance(name, str) or not name or Path(name).name != name or name in (".", ".."):
            raise ValueError("nombre inválido")
        folder = (root / "copies" / name).resolve()
        if folder.parent != (root / "copies").resolve():
            raise ValueError("ruta inválida")
        if not (folder / "rookie_erp.db").is_file() or not (folder / "web-assets").is_dir():
            raise ValueError("copia incompleta")
        return folder
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise RuntimeError(
            "La copia local activa no está disponible. Ejecuta "
            "`python -m app.copia_produccion --usar-original` para volver a la base local anterior."
        ) from exc


def sqlite_url(path: Path) -> str:
    return "sqlite+aiosqlite:///" + path.resolve().as_posix()


def sqlite_path(url: str) -> Path | None:
    url = (url or "").strip()
    if not url.startswith("sqlite"):
        return None
    from sqlalchemy.engine import make_url

    database = make_url(url).database
    if not database or database == ":memory:":
        return None
    return Path(database).expanduser().resolve()


def assets_override() -> str | None:
    from app.config import get_settings

    folder = get_settings().local_copy_dir
    return str(Path(folder) / "web-assets") if folder else None
