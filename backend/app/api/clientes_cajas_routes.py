"""Administración de las cuentas de la app de cajas para clientes. Solo administradores del ERP."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import tempfile
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Body, Depends, HTTPException

from app.auth import require_admin

router = APIRouter(
    prefix="/clientes-cajas",
    tags=["clientes-cajas"],
    dependencies=[Depends(require_admin)],
)

_LOCK = threading.Lock()
_APP_DIR = Path(__file__).resolve().parents[3] / "cajas-venta"
# Los pagos se hacen fuera del ERP. Debe coincidir con PAGOS_EN_APP de cajas-venta/servidor.py.
PAGOS_EN_APP = False
USOS_MAX = 10_000
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _data_dir() -> Path:
    override = os.environ.get("CAJAS_VENTA_DATA_DIR")
    if override:
        path = Path(override)
        if not path.is_dir():
            raise HTTPException(503, "No se encontraron los datos de la app de cajas.")
        return path
    if not _APP_DIR.is_dir():
        raise HTTPException(503, "La app de cajas para clientes no está conectada a este ERP.")
    return _APP_DIR / "data"


@contextmanager
def _store(write: bool = False):
    directory = _data_dir()
    path = directory / "tienda.json"
    with _LOCK:
        directory.mkdir(exist_ok=True)
        with open(directory / "tienda.lock", "a+b") as lock:
            deadline = time.time() + 10
            while True:
                try:
                    lock.seek(0)
                    if os.name == "nt":
                        import msvcrt
                        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        import fcntl
                        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError:
                    if time.time() >= deadline:
                        raise HTTPException(503, "La app de cajas está ocupada. Inténtalo de nuevo.")
                    time.sleep(0.05)
            try:
                if path.exists():
                    try:
                        data = json.loads(path.read_text(encoding="utf-8"))
                    except (OSError, ValueError):
                        raise HTTPException(500, "No se pudieron leer las cuentas de la app de cajas.")
                else:
                    data = {
                        "perfiles": [],
                        "disenos": [],
                        "ofertas": [],
                        "sesiones": {},
                        "dueno": {"salt": "", "pin_hash": ""},
                    }
                    transfer = directory.parent / "config-transferencia.json"
                    if transfer.is_file():
                        try:
                            data["transferencia"] = json.loads(transfer.read_text(encoding="utf-8"))
                        except (OSError, ValueError):
                            pass
                data.setdefault("perfiles", [])
                data.setdefault("disenos", [])
                data.setdefault("sesiones", {})
                yield data
                if write:
                    fd, tmp = tempfile.mkstemp(prefix="tienda-", suffix=".tmp", dir=str(directory))
                    try:
                        with os.fdopen(fd, "w", encoding="utf-8") as out:
                            json.dump(data, out, ensure_ascii=False, indent=2)
                        os.replace(tmp, path)
                    finally:
                        if os.path.exists(tmp):
                            os.unlink(tmp)
            finally:
                lock.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public(data: dict, p: dict) -> dict:
    """Datos de la cuenta y cantidades. Nunca incluye los diseños del cliente."""
    dados = int(p.get("usos_dados") or 0)
    gastados = int(p.get("usos_gastados") or 0)
    return {
        "id": p["id"],
        "nombre": p.get("nombre") or "",
        "correo": p.get("correo") or "",
        "creado": p.get("creado"),
        "activo": p.get("activo") is not False,
        "primer_acceso_pendiente": bool(p.get("primer_acceso")),
        "usos": {"dados": dados, "gastados": gastados, "restantes": max(0, dados - gastados)},
        "historial": [
            {k: h.get(k) for k in ("fecha", "por", "cambio", "restantes")}
            for h in reversed(p.get("usos_historial") or [])
        ],
    }


def _find(data: dict, customer_id: str) -> dict:
    for p in data["perfiles"]:
        if p.get("id") == customer_id:
            return p
    raise HTTPException(404, "No se encontró el cliente.")


def _identity(body: dict, data: dict, current_id: str | None = None) -> tuple[str, str]:
    nombre = body.get("nombre")
    correo = body.get("correo")
    if not isinstance(nombre, str) or not nombre.strip():
        raise HTTPException(400, "Escribe el nombre del cliente.")
    nombre = nombre.strip()
    if len(nombre) > 60:
        raise HTTPException(400, "El nombre puede tener hasta 60 caracteres.")
    if not isinstance(correo, str):
        raise HTTPException(400, "Escribe un correo electrónico válido.")
    correo = correo.strip().lower()
    unchanged = current_id is not None and any(
        p.get("id") == current_id and p.get("correo") == correo for p in data["perfiles"]
    )
    if not unchanged and (len(correo) > 254 or not _EMAIL.fullmatch(correo)):
        raise HTTPException(400, "Escribe un correo electrónico válido.")
    if any(
        str(p.get("correo") or "").strip().lower() == correo and p.get("id") != current_id
        for p in data["perfiles"]
    ):
        raise HTTPException(409, "Ya existe un cliente de cajas con ese correo.")
    return nombre, correo


def _password(value) -> dict:
    if not isinstance(value, str) or len(value) < 6:
        raise HTTPException(400, "La contraseña debe tener al menos 6 caracteres.")
    if len(value) > 128:
        raise HTTPException(400, "La contraseña puede tener hasta 128 caracteres.")
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", value.encode("utf-8"), salt.encode("utf-8"), 120000).hex()
    return {"salt": salt, "clave_hash": digest}


def _exigir_primer_acceso(p: dict) -> None:
    """La contraseña que pone el administrador es temporal: el cliente vincula otra vez su Google Authenticator."""
    p["primer_acceso"] = True
    for key in ("totp_secreto", "totp_ultimo", "totp_fallos", "totp_bloqueado_hasta", "primer_acceso_completado"):
        p.pop(key, None)


def _close_sessions(data: dict, customer_id: str) -> None:
    data["sesiones"] = {
        token: session
        for token, session in (data.get("sesiones") or {}).items()
        if not (
            isinstance(session, dict)
            and session.get("perfil_id") == customer_id
        )
    }


@router.get("")
def listar():
    with _store() as data:
        return [_public(data, p) for p in data["perfiles"]]


@router.post("", status_code=201)
def crear(body: dict = Body(...)):
    with _store(write=True) as data:
        nombre, correo = _identity(body, data)
        p = {
            "id": secrets.token_hex(8),
            "nombre": nombre,
            "correo": correo,
            **_password(body.get("clave")),
            "creado": _now(),
        }
        _exigir_primer_acceso(p)
        data["perfiles"].append(p)
        return _public(data, p)


@router.patch("/{customer_id}")
def editar(customer_id: str, body: dict = Body(...)):
    with _store(write=True) as data:
        p = _find(data, customer_id)
        nombre, correo = _identity(body, data, customer_id)
        p["nombre"] = nombre
        p["correo"] = correo
        return _public(data, p)


@router.post("/{customer_id}/contrasena")
def cambiar_contrasena(customer_id: str, body: dict = Body(...)):
    with _store(write=True) as data:
        p = _find(data, customer_id)
        p.update(_password(body.get("clave")))
        _exigir_primer_acceso(p)
        _close_sessions(data, customer_id)
        return _public(data, p)


@router.patch("/{customer_id}/activo")
def cambiar_activo(customer_id: str, body: dict = Body(...)):
    activo = body.get("activo")
    if not isinstance(activo, bool):
        raise HTTPException(400, "Indica si la cuenta está activa.")
    with _store(write=True) as data:
        p = _find(data, customer_id)
        p["activo"] = activo
        if not activo:
            _close_sessions(data, customer_id)
        return _public(data, p)


@router.post("/{customer_id}/usos")
def ajustar_usos(customer_id: str, body: dict = Body(...), user=Depends(require_admin)):
    """Suma usos, o los quita con un número negativo. El saldo nunca baja de cero."""
    cambio = body.get("cambio")
    if isinstance(cambio, bool) or not isinstance(cambio, int) or cambio == 0 or abs(cambio) > USOS_MAX:
        raise HTTPException(400, f"Escribe una cantidad entera de 1 a {USOS_MAX}.")
    operacion = body.get("operacion")
    if operacion is not None and (not isinstance(operacion, str) or not 8 <= len(operacion) <= 64):
        raise HTTPException(400, "La operación no es válida.")
    with _store(write=True) as data:
        p = _find(data, customer_id)
        historial = p.setdefault("usos_historial", [])
        # El mismo clic enviado dos veces no suma dos veces.
        if operacion and any(h.get("operacion") == operacion for h in historial):
            return _public(data, p)
        dados = int(p.get("usos_dados") or 0)
        restantes = dados - int(p.get("usos_gastados") or 0)
        if restantes + cambio < 0:
            raise HTTPException(409, f"Solo le quedan {max(0, restantes)} usos. No puedes quitar más.")
        if dados + cambio > USOS_MAX * 100:
            raise HTTPException(400, "La cantidad es demasiado grande.")
        p["usos_dados"] = dados + cambio
        historial.append({
            "fecha": _now(),
            "por": getattr(user, "nombre", None) or getattr(user, "email", None) or "Administrador",
            "por_id": getattr(user, "id", None),
            "cambio": cambio,
            "restantes": restantes + cambio,
            "operacion": operacion,
        })
        return _public(data, p)


@router.post("/{customer_id}/disenos/{design_id}/recibido")
def confirmar_pago(customer_id: str, design_id: str):
    if not PAGOS_EN_APP:
        raise HTTPException(410, "Los pagos ya no se confirman aquí. Usa los usos del cliente.")
    with _store(write=True) as data:
        p = _find(data, customer_id)
        d = next(
            (x for x in data["disenos"] if x.get("id") == design_id and x.get("perfil_id") == customer_id),
            None,
        )
        if d is None:
            raise HTTPException(404, "No se encontró el diseño.")
        if d.get("estado") != "pagado":
            d["estado"] = "pagado"
            d["actualizado"] = _now()
            d["pagado_en"] = _now()
        return _public(data, p)
