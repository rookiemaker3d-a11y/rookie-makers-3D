"""RookBooks dentro del ERP. Un libro compartido, con escritura según el perfil."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_user
from app.database import get_db
from app.models import AppSetting, User

router = APIRouter(prefix="/rookbooks", tags=["rookbooks"])
KEY_STATE = "rookbooks_estado"
KEY_ARCH = "rookbooks_archivos"

CAMPOS = ("config", "products", "assets", "expenses", "sales", "directEntries")
PERMISOS = {
    "administrador": set(CAMPOS),
    "vendedor": {"products", "assets"},
    "vendedor_ventas": {"sales", "expenses", "directEntries"},
}
PESTANAS = {
    "administrador": ["dashboard", "pnl", "sales", "expenses", "products", "assets", "archive", "config"],
    "vendedor": ["dashboard", "pnl", "products", "assets", "archive"],
    "vendedor_ventas": ["dashboard", "sales", "expenses", "archive"],
}


async def _leer(db: AsyncSession, key: str, default):
    row = (await db.execute(select(AppSetting).where(AppSetting.key == key))).scalar_one_or_none()
    if not row or row.value_json is None:
        return default
    return row.value_json


async def _guardar(db: AsyncSession, key: str, value) -> None:
    row = (await db.execute(select(AppSetting).where(AppSetting.key == key))).scalar_one_or_none()
    if row:
        row.value_json = value
    else:
        db.add(AppSetting(key=key, value_json=value))
    await db.commit()


def _rol(user: User) -> str:
    return user.role if user.role in PERMISOS else "vendedor"


@router.get("")
async def get_rookbooks(db: AsyncSession = Depends(get_db), user: User = Depends(require_user)):
    rol = _rol(user)
    state = await _leer(db, KEY_STATE, None)
    archives = await _leer(db, KEY_ARCH, [])
    if not isinstance(archives, list):
        archives = []
    return {
        "role": rol,
        "tabs": PESTANAS[rol],
        "puede_escribir": sorted(PERMISOS[rol]),
        "state": state,
        "archives": archives,
    }


@router.put("")
async def put_rookbooks(body: dict, db: AsyncSession = Depends(get_db), user: User = Depends(require_user)):
    rol = _rol(user)
    entrante = body.get("state") if isinstance(body, dict) else None
    if not isinstance(entrante, dict):
        raise HTTPException(status_code=400, detail="Falta el libro de RookBooks")
    actual = await _leer(db, KEY_STATE, None)
    if not isinstance(actual, dict):
        await _guardar(db, KEY_STATE, entrante)
        return {"ok": True, "state": entrante}
    nuevo = dict(actual)
    permitidos = PERMISOS[rol]
    for campo in CAMPOS:
        if campo in permitidos and campo in entrante:
            nuevo[campo] = entrante[campo]
    if "version" in entrante and rol == "administrador":
        nuevo["version"] = entrante["version"]
    await _guardar(db, KEY_STATE, nuevo)
    return {"ok": True, "state": nuevo}


@router.put("/archivos")
async def put_archivos(body: dict, db: AsyncSession = Depends(get_db), user: User = Depends(require_user)):
    rol = _rol(user)
    fila = body.get("archive") if isinstance(body, dict) else None
    if not isinstance(fila, dict) or not fila.get("key"):
        raise HTTPException(status_code=400, detail="Falta el cierre")
    kind = fila.get("kind") or "sales"
    if rol == "vendedor":
        raise HTTPException(status_code=403, detail="Este perfil consulta el archivo y no lo cierra")
    if rol == "vendedor_ventas" and kind not in ("sales", "expenses", "directs"):
        raise HTTPException(status_code=403, detail="Este perfil no puede cerrar ese apartado")
    archives = await _leer(db, KEY_ARCH, [])
    if not isinstance(archives, list):
        archives = []
    archives = [a for a in archives if not (isinstance(a, dict) and a.get("key") == fila.get("key"))]
    archives.append(fila)
    await _guardar(db, KEY_ARCH, archives)
    return {"ok": True, "archives": archives}
