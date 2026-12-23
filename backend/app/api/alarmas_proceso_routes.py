"""API de alarmas del proceso de figuras y conexión con la app del teléfono."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_vendedor_from_user, require_user
from app.database import get_db
from app.models import AppSetting, CotizacionEnEspera, User, Vendedor
from app.services.alarmas_proceso import (
    PERFILES,
    asegurar_etapa,
    config_default,
    evaluar_orden,
    marcar_cambio_etapa,
    normalizar_config,
    normalizar_perfil,
    paso_texto,
    estado_de,
)

router = APIRouter(prefix="/alarmas-proceso", tags=["alarmas-proceso"])
KEY = "alarmas_proceso_figuras"


def _orden_dict(c: CotizacionEnEspera) -> dict:
    created = c.created_at.isoformat() if c.created_at else None
    return {
        "id": c.id,
        "vendedor": c.vendedor,
        "descripcion": c.descripcion,
        "cantidad": c.cantidad,
        "costo_final": c.costo_final,
        "fecha": c.fecha,
        "created_at": created,
        "detalles": c.detalles or {},
    }


def _visible(user: User, vendedor: Vendedor | None, c: CotizacionEnEspera) -> bool:
    if user.role == "administrador":
        return True
    if user.role == "vendedor" and vendedor and c.vendedor == vendedor.nombre:
        return True
    if user.role == "vendedor_ventas" and c.vendedor == user.email:
        return True
    return False


async def _cargar_config(db: AsyncSession) -> dict:
    row = (await db.execute(select(AppSetting).where(AppSetting.key == KEY))).scalar_one_or_none()
    if not row:
        cfg = config_default()
        db.add(AppSetting(key=KEY, value_json=cfg))
        await db.commit()
        return cfg
    return normalizar_config(row.value_json)


async def _guardar_config(db: AsyncSession, cfg: dict) -> dict:
    cfg = normalizar_config(cfg)
    cfg["updated_at"] = datetime.now(timezone.utc).isoformat()
    row = (await db.execute(select(AppSetting).where(AppSetting.key == KEY))).scalar_one_or_none()
    if row:
        row.value_json = cfg
    else:
        db.add(AppSetting(key=KEY, value_json=cfg))
    await db.commit()
    return cfg


async def _ordenes_visibles(db: AsyncSession, user: User, vendedor: Vendedor | None) -> list[CotizacionEnEspera]:
    rows = (await db.execute(select(CotizacionEnEspera).order_by(CotizacionEnEspera.id.desc()))).scalars().all()
    visibles = []
    cambio = False
    for c in rows:
        if not _visible(user, vendedor, c):
            continue
        detalles, stamped = asegurar_etapa(c.detalles, c.created_at)
        if stamped:
            c.detalles = detalles
            cambio = True
        visibles.append(c)
    if cambio:
        await db.commit()
    return visibles


@router.get("/config")
async def get_config(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_user),
):
    cfg = await _cargar_config(db)
    if user.role == "administrador":
        return cfg
    rol = user.role if user.role in PERFILES else "vendedor"
    return {
        "perfiles": {rol: cfg["perfiles"][rol]},
        "updated_at": cfg.get("updated_at"),
        "rol": rol,
    }


@router.put("/config")
async def put_config(
    body: dict,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_user),
):
    cfg = await _cargar_config(db)
    entrantes = body.get("perfiles") if isinstance(body, dict) else None
    if not isinstance(entrantes, dict):
        raise HTTPException(status_code=400, detail="Falta perfiles")
    if user.role == "administrador":
        for rol, valor in entrantes.items():
            if rol in PERFILES:
                cfg["perfiles"][rol] = normalizar_perfil(valor)
    else:
        rol = user.role if user.role in PERFILES else None
        if not rol or rol not in entrantes:
            raise HTTPException(status_code=403, detail="Solo puedes guardar las alarmas de tu perfil")
        cfg["perfiles"][rol] = normalizar_perfil(entrantes[rol])
    guardada = await _guardar_config(db, cfg)
    if user.role == "administrador":
        return guardada
    return {
        "perfiles": {user.role: guardada["perfiles"][user.role]},
        "updated_at": guardada.get("updated_at"),
        "rol": user.role,
    }


@router.get("/ordenes")
async def list_ordenes(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_user),
    vendedor: Vendedor | None = Depends(get_vendedor_from_user),
):
    items = await _ordenes_visibles(db, user, vendedor)
    out = []
    for c in items:
        d = c.detalles or {}
        out.append({
            **_orden_dict(c),
            "estado": estado_de(d),
            "paso": paso_texto(d),
            "cliente_nombre": d.get("cliente_nombre") or "",
            "folio": d.get("folio") or f"#{c.id}",
            "cliente_necesita_respuesta": bool(d.get("cliente_necesita_respuesta")),
            "etapa_cambiada_at": d.get("etapa_cambiada_at"),
        })
    return {"rol": user.role, "servidor_at": datetime.now(timezone.utc).isoformat(), "ordenes": out}


@router.get("/alarmas")
async def list_alarmas(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_user),
    vendedor: Vendedor | None = Depends(get_vendedor_from_user),
):
    cfg = await _cargar_config(db)
    rol = user.role if user.role in PERFILES else "vendedor"
    perfil = cfg["perfiles"][rol]
    ahora = datetime.now(timezone.utc)
    items = await _ordenes_visibles(db, user, vendedor)
    alarmas = []
    for c in items:
        alarmas.extend(evaluar_orden(_orden_dict(c), perfil, ahora))
    return {
        "rol": rol,
        "perfil": perfil,
        "servidor_at": ahora.isoformat(),
        "config_updated_at": cfg.get("updated_at"),
        "alarmas": alarmas,
    }


@router.post("/ordenes/{cotizacion_id}/cliente-respuesta")
async def marcar_cliente_respuesta(
    cotizacion_id: int,
    body: dict,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_user),
    vendedor: Vendedor | None = Depends(get_vendedor_from_user),
):
    c = (await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))).scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    if not _visible(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta orden")
    detalles = dict(c.detalles or {})
    detalles["cliente_necesita_respuesta"] = bool((body or {}).get("necesita"))
    c.detalles = detalles
    await db.commit()
    return {"ok": True, "id": c.id, "cliente_necesita_respuesta": detalles["cliente_necesita_respuesta"]}


@router.post("/ordenes/{cotizacion_id}/avanzar")
async def avanzar_orden(
    cotizacion_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_user),
    vendedor: Vendedor | None = Depends(get_vendedor_from_user),
):
    """Avanza un paso del pipeline. El cambio queda en el ERP y la app lo vuelve a leer."""
    siguiente = {
        "espera": "aprobado",
        "pendiente": "aprobado",
        "aprobado": "en_produccion",
        "en_produccion": "entregado",
        "post_proceso": "entregado",
        "anexo_foto": "entregado",
    }
    c = (await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))).scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    if not _visible(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta orden")
    anterior = dict(c.detalles or {})
    estado = estado_de(anterior)
    if estado == "borrador":
        raise HTTPException(status_code=400, detail="Un borrador se termina en Nueva cotización")
    if estado == "entregado":
        raise HTTPException(status_code=400, detail="La orden ya está entregada")
    nuevo_estado = siguiente.get(estado)
    if not nuevo_estado:
        raise HTTPException(status_code=400, detail="Esta orden no se puede avanzar")
    nuevo = {**anterior, "estado": nuevo_estado, "borrador": False}
    c.detalles = marcar_cambio_etapa(anterior, nuevo)
    await db.commit()
    return {"ok": True, "id": c.id, "estado": nuevo_estado, "paso": paso_texto(c.detalles)}
