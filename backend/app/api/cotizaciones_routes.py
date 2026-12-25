from datetime import date, datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete

from app.database import get_db
from app.auth import require_user, get_vendedor_from_user
from app.models import CotizacionEnEspera, Producto, Vendedor, ArchivoCotizacion, InventarioFilamento, InventarioItem, Venta
from app.schemas import CotizacionEnEsperaCreate, CotizacionEnEsperaResponse
from app.config import get_settings
from app.email_service import send_cotizacion_lista_notification
from app.services.alarmas_proceso import asegurar_etapa, marcar_cambio_etapa
from app.uploads import read_upload_limited
from pydantic import BaseModel


class AutorizarVentaRequest(BaseModel):
    ids: list[int]
    catalogo: str | None = None


class CotizacionUpdate(BaseModel):
    detalles: dict | None = None
    fecha: str | None = None
    costo_base: float | None = None
    costo_final: float | None = None
    descripcion: str | None = None


router = APIRouter(prefix="/cotizaciones-en-espera", tags=["cotizaciones"])


def _can_access_cotizacion(user, vendedor, c: CotizacionEnEspera) -> bool:
    if user.role == "administrador":
        return True
    if user.role == "vendedor" and vendedor and c.vendedor == vendedor.nombre:
        return True
    if user.role == "vendedor_ventas" and c.vendedor == user.email:
        return True
    return False


@router.get("", response_model=list[CotizacionEnEsperaResponse])
async def list_cotizaciones(
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    """Admin ve todas; vendedor (diseñador) solo las suyas; vendedor_ventas solo las suyas (por email)."""
    q = select(CotizacionEnEspera).order_by(CotizacionEnEspera.id.desc())
    if user.role == "administrador":
        pass
    elif user.role == "vendedor" and vendedor:
        q = q.where(CotizacionEnEspera.vendedor == vendedor.nombre)
    elif user.role == "vendedor_ventas":
        q = q.where(CotizacionEnEspera.vendedor == user.email)
    else:
        return []
    result = await db.execute(q)
    items = result.scalars().all()
    # Quiénes tienen archivo adjunto
    ids_with_file = set()
    if items:
        qa = select(ArchivoCotizacion.cotizacion_id).where(
            ArchivoCotizacion.cotizacion_id.in_([c.id for c in items])
        ).distinct()
        ra = await db.execute(qa)
        ids_with_file = {r[0] for r in ra.fetchall()}
    return [
        CotizacionEnEsperaResponse.model_validate(c).model_copy(update={"has_archivo": c.id in ids_with_file})
        for c in items
    ]


@router.get("/{cotizacion_id}", response_model=CotizacionEnEsperaResponse)
async def get_cotizacion(
    cotizacion_id: int,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    """Obtiene una cotización por ID. Mismos permisos que el listado."""
    result = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Cotización no encontrada")
    if not _can_access_cotizacion(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta cotización")
    archivo_row = await db.execute(
        select(ArchivoCotizacion.id).where(ArchivoCotizacion.cotizacion_id == cotizacion_id).limit(1)
    )
    tiene_archivo = archivo_row.scalar_one_or_none() is not None
    return CotizacionEnEsperaResponse.model_validate(c).model_copy(update={"has_archivo": tiene_archivo})


@router.post("/{cotizacion_id}/archivo")
async def upload_archivo(
    cotizacion_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    """Sube o reemplaza el archivo adjunto de una cotización. Un archivo por cotización."""
    result = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Cotización no encontrada")
    if not _can_access_cotizacion(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta cotización")
    content = await read_upload_limited(file)
    nombre_original = (file.filename or "archivo").strip() or "archivo"
    content_type = (file.content_type or "application/octet-stream").strip() or "application/octet-stream"
    await db.execute(delete(ArchivoCotizacion).where(ArchivoCotizacion.cotizacion_id == cotizacion_id))
    archivo = ArchivoCotizacion(
        cotizacion_id=cotizacion_id,
        nombre_original=nombre_original,
        content_type=content_type,
        content=content,
    )
    db.add(archivo)
    await db.commit()
    return {"ok": True, "cotizacion_id": cotizacion_id}


@router.get("/{cotizacion_id}/archivo")
async def download_archivo(
    cotizacion_id: int,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    """Descarga el archivo adjunto de una cotización."""
    result = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Cotización no encontrada")
    if not _can_access_cotizacion(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta cotización")
    ra = await db.execute(
        select(ArchivoCotizacion).where(ArchivoCotizacion.cotizacion_id == cotizacion_id).limit(1)
    )
    archivo = ra.scalar_one_or_none()
    if not archivo:
        raise HTTPException(status_code=404, detail="No hay archivo adjunto")
    return Response(
        content=archivo.content,
        media_type=archivo.content_type,
        headers={
            "Content-Disposition": f'attachment; filename="{archivo.nombre_original}"',
        },
    )


@router.post("", response_model=CotizacionEnEsperaResponse)
async def create_cotizacion(
    body: CotizacionEnEsperaCreate,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    d = body.detalles or {}
    vendedor_nombre = None
    if user.role == "administrador" and isinstance(d, dict):
        vend_email = (d.get("vendedor_email") or "").strip()
        vend_nombre = (d.get("vendedor_nombre") or "").strip()
        vendedor_nombre = vend_email or vend_nombre
    if not vendedor_nombre:
        vendedor_nombre = vendedor.nombre if vendedor else None
    if not vendedor_nombre:
        vendedor_nombre = user.email or user.nombre or str(user.id)
    detalles_alta, _ = asegurar_etapa(body.detalles, None)
    c = CotizacionEnEspera(
        vendedor=vendedor_nombre,
        descripcion=body.descripcion,
        cantidad=body.cantidad,
        costo_base=body.costo_base,
        costo_final=body.costo_final,
        fecha=body.fecha or date.today().isoformat(),
        detalles=detalles_alta,
    )
    db.add(c)
    await db.flush()
    await db.commit()
    await db.refresh(c)
    return c



async def _descontar_inventario(db: AsyncSession, detalles: dict, vendedor_nombre: str) -> list[str]:
    """Descuenta materiales extra y filamento del inventario al autorizar una venta.
    Retorna una lista de advertencias (stock insuficiente, item no encontrado, etc.).
    """
    warnings: list[str] = []
    if not isinstance(detalles, dict):
        return warnings

    # --- 1. Buscar vendedor por nombre para obtener su ID ---
    vendedor_id: int | None = None
    vend_result = await db.execute(select(Vendedor).where(Vendedor.nombre == vendedor_nombre))
    vend = vend_result.scalars().first()
    if vend:
        vendedor_id = vend.id

    # --- 2. Descontar materiales extra (InventarioItem) ---
    materiales_extra = detalles.get("materiales_extra")
    if isinstance(materiales_extra, list):
        for m in materiales_extra:
            if not isinstance(m, dict):
                continue
            inv_id = m.get("inventario_id")
            cantidad = float(m.get("cantidad") or 0)
            nombre = m.get("nombre") or "Material"
            if not inv_id or cantidad <= 0:
                continue
            item_result = await db.execute(select(InventarioItem).where(InventarioItem.id == int(inv_id)))
            item = item_result.scalar_one_or_none()
            if not item:
                warnings.append(f"Material extra '{nombre}' (ID {inv_id}) no encontrado en inventario.")
                continue
            stock_actual = float(item.cantidad or 0)
            if stock_actual < cantidad:
                warnings.append(
                    f"Stock insuficiente para '{nombre}': hay {stock_actual} {item.unidad or 'pza'}, "
                    f"se requieren {cantidad}. Se descontó lo disponible y quedó en 0."
                )
                item.cantidad = 0
            else:
                item.cantidad = round(stock_actual - cantidad, 2)

    # --- 3. Descontar filamento (InventarioFilamento) ---
    # Extraer consumos de filamento: cotización simple o líneas de producto
    consumos_filamento: list[tuple[str, float]] = []  # [(tipo, gramos), ...]

    lineas = detalles.get("lineas")
    if isinstance(lineas, list) and len(lineas) > 0:
        for ln in lineas:
            if not isinstance(ln, dict):
                continue
            tipo = (ln.get("tipo_material") or "").strip()
            gramos = float(ln.get("gramos_estimados") or 0)
            if tipo and gramos > 0:
                consumos_filamento.append((tipo, gramos))
    else:
        # Cotización simple
        tipo = (detalles.get("tipo_material") or "").strip()
        gramos = float(detalles.get("gramos") or 0)
        if tipo and gramos > 0:
            consumos_filamento.append((tipo, gramos))

    for tipo, gramos_necesarios in consumos_filamento:
        # Buscar TODOS los filamentos del vendedor o del grupo compartido.
        # Puede haber varios rollos del mismo tipo; descontamos en orden de mayor a menor stock.
        q = (
            select(InventarioFilamento)
            .where(
                InventarioFilamento.activo == True,
                InventarioFilamento.tipo.ilike(tipo),
            )
            .order_by(InventarioFilamento.cantidad_gramos.desc())
        )
        if vendedor_id:
            # Si conocemos al vendedor, priorizar sus filamentos; si no, usar grupo compartido
            q = q.where(InventarioFilamento.vendedor_id == vendedor_id)
        else:
            # Fallback: grupo compartido (Norberto + Daniel)
            q = q.where(InventarioFilamento.vendedor_id.in_([1, 3]))

        result = await db.execute(q)
        filamentos = result.scalars().all()
        if not filamentos:
            warnings.append(f"No hay filamento '{tipo}' en inventario para descontar {gramos_necesarios} g.")
            continue

        gramos_restantes = float(gramos_necesarios)
        for filamento in filamentos:
            if gramos_restantes <= 0:
                break
            stock_actual = float(filamento.cantidad_gramos or 0)
            if stock_actual <= 0:
                continue
            if stock_actual >= gramos_restantes:
                filamento.cantidad_gramos = round(stock_actual - gramos_restantes, 2)
                gramos_restantes = 0
            else:
                filamento.cantidad_gramos = 0
                gramos_restantes = round(gramos_restantes - stock_actual, 2)
        if gramos_restantes > 0:
            warnings.append(
                f"Stock insuficiente de filamento '{tipo}': se requerían {gramos_necesarios} g "
                f"y solo había {gramos_necesarios - gramos_restantes} g en inventario. "
                f"Se descontó lo disponible y faltaron {gramos_restantes} g."
            )

    return warnings


def _estado_escalado(linea: dict):
    """Estado de resultados de la partida, multiplicado por la cantidad."""
    if not isinstance(linea, dict):
        return None
    er = linea.get("estado_resultados")
    if not isinstance(er, dict) or "costo_real" not in er:
        return None
    cant = float(linea.get("cantidad") or 1) or 1
    keys = (
        "material", "luz", "internet", "desgaste", "mano_obra",
        "costo_real", "precio", "ganancia", "horas", "gramos",
    )
    out = {}
    for k in keys:
        out[k] = round(float(er.get(k) or 0) * cant, 2)
    out["margen"] = (out["ganancia"] / out["precio"]) if out["precio"] else 0
    return out


def _sumar_estados(lineas) -> dict | None:
    partes = [_estado_escalado(l) for l in (lineas or [])]
    partes = [p for p in partes if p]
    if not partes:
        return None
    keys = (
        "material", "luz", "internet", "desgaste", "mano_obra",
        "costo_real", "precio", "ganancia", "horas", "gramos",
    )
    acc = {k: 0.0 for k in keys}
    for p in partes:
        for k in keys:
            acc[k] += p[k]
    for k in keys:
        acc[k] = round(acc[k], 2)
    acc["margen"] = (acc["ganancia"] / acc["precio"]) if acc["precio"] else 0
    return acc


@router.post("/autorizar-venta")
async def autorizar_venta(
    body: AutorizarVentaRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    """Mueve las cotizaciones seleccionadas a productos (autorizar venta).
    Descuenta automáticamente materiales extra e InventarioFilamento.
    """
    ids = body.ids
    catalogo = (body.catalogo or "").strip().lower() or "general"
    all_warnings: list[str] = []
    for cid in ids:
        result = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cid))
        c = result.scalar_one_or_none()
        if c and not _can_access_cotizacion(user, vendedor, c):
            raise HTTPException(status_code=403, detail="No tienes acceso a esta cotización")
        if c:
            d = dict(c.detalles or {})
            if d.get("venta_id"):
                continue
            lineas = d.get("lineas") if isinstance(d, dict) else None
            modo = (d.get("modoProductos") or "unico") if isinstance(d, dict) else "unico"
            kit_nombre = (d.get("kitNombre") or "").strip() if isinstance(d, dict) else ""
            detalles_producto = {**d, "catalogo": catalogo}

            # Descuento automático de inventario
            warnings = await _descontar_inventario(db, d, c.vendedor or "")
            all_warnings.extend(warnings)

            venta_lineas = []
            # Si la cotización trae múltiples partidas (Nueva cotización), decidir si se autoriza como kit o por partida
            if isinstance(lineas, list) and len(lineas) > 0:
                estado_orden = _sumar_estados(lineas)
                if modo == "kit":
                    nombre = kit_nombre or c.descripcion
                    costo_real = float(estado_orden["costo_real"]) if estado_orden else float(c.costo_base or 0)
                    p = Producto(
                        descripcion=f"KIT: {nombre}",
                        costo_base=costo_real,
                        costo_final=c.costo_final,
                        cantidad=1,
                        vendedor=c.vendedor,
                        detalles={
                            **detalles_producto,
                            "tipo_producto": "kit",
                            **({"estado_resultados": estado_orden} if estado_orden else {}),
                        },
                    )
                    db.add(p)
                    linea_kit = {
                        "descripcion": f"KIT: {nombre}",
                        "cantidad": 1,
                        "costo_unitario": costo_real,
                        "precio_unitario": float(c.costo_final or 0),
                        "subtotal": float(c.costo_final or 0),
                    }
                    if estado_orden:
                        linea_kit["estado_resultados"] = estado_orden
                    venta_lineas.append(linea_kit)
                else:
                    # Un producto por partida
                    for l in lineas:
                        if not isinstance(l, dict):
                            continue
                        nombre_prod = (l.get("nombre_producto") or c.descripcion or "Producto").strip()
                        cant = float(l.get("cantidad") or 1)
                        estado_linea = _estado_escalado(l)
                        if estado_linea:
                            costo_base_total = float(estado_linea["costo_real"])
                        elif "costo_base_total" in l:
                            costo_base_total = float(l.get("costo_base_total") or 0)
                        else:
                            costo_base_total = float(l.get("costo_final") or 0)
                        costo_final = float(l.get("costo_final") or 0)
                        p = Producto(
                            descripcion=nombre_prod,
                            costo_base=costo_base_total,
                            costo_final=costo_final,
                            cantidad=cant,
                            vendedor=c.vendedor,
                            detalles={
                                **detalles_producto,
                                "tipo_producto": "unico",
                                "linea": l,
                                **({"estado_resultados": estado_linea} if estado_linea else {}),
                            },
                        )
                        db.add(p)
                        unit_cost = (costo_base_total / cant) if cant else costo_base_total
                        unit_price = (costo_final / cant) if cant else costo_final
                        linea_venta = {
                            "descripcion": nombre_prod,
                            "cantidad": cant,
                            "costo_unitario": unit_cost,
                            "precio_unitario": unit_price,
                            "subtotal": costo_final,
                        }
                        if estado_linea:
                            linea_venta["estado_resultados"] = estado_linea
                        venta_lineas.append(linea_venta)
            else:
                # Cotización simple (una sola pieza)
                p = Producto(
                    descripcion=c.descripcion,
                    costo_base=c.costo_base,
                    costo_final=c.costo_final,
                    cantidad=c.cantidad,
                    vendedor=c.vendedor,
                    detalles=detalles_producto,
                )
                db.add(p)
                cant = float(c.cantidad or 1)
                venta_lineas.append({
                    "descripcion": c.descripcion or "Producto",
                    "cantidad": cant,
                    "costo_unitario": float(c.costo_base or 0) / cant if cant else float(c.costo_base or 0),
                    "precio_unitario": float(c.costo_final or 0) / cant if cant else float(c.costo_final or 0),
                    "subtotal": float(c.costo_final or 0),
                })

            # Contabilidad: la venta se cuenta desde la autorización y la cotización sigue en el tablero hasta entregarse.
            cliente_nombre = None
            if isinstance(d, dict):
                cliente_nombre = (d.get("cliente_nombre") or d.get("cliente") or "").strip() or None
            total_venta = sum(float(x.get("subtotal") or 0) for x in venta_lineas) or float(c.costo_final or 0)
            costo_total = sum(
                float(x.get("costo_unitario") or 0) * float(x.get("cantidad") or 1) for x in venta_lineas
            ) or float(c.costo_base or 0)
            pago = (d.get("pago") or "adeudado").strip().lower()
            if pago not in ("pagado", "adeudado"):
                pago = "adeudado"
            venta = Venta(
                cliente_nombre=cliente_nombre,
                productos=venta_lineas,
                total=total_venta,
                ganancia_neta=round(total_venta - costo_total, 2),
                vendedor=c.vendedor or "sistema",
                fecha=date.today().isoformat(),
                notas=f"Autorizado desde cotización #{c.id}: {c.descripcion or ''}".strip(),
                pago=pago,
            )
            db.add(venta)
            await db.flush()
            nuevo = dict(d)
            nuevo["venta_id"] = venta.id
            nuevo["autorizada"] = True
            nuevo["pago"] = pago
            nuevo["borrador"] = False
            if (nuevo.get("estado") or "espera") in ("espera", "borrador", ""):
                nuevo["estado"] = "aprobado"
            c.detalles = marcar_cambio_etapa(d, nuevo)
    await db.commit()
    return {"ok": True, "count": len(ids), "warnings": all_warnings or None}


async def _contar_en_ventas(db: AsyncSession, c: CotizacionEnEspera):
    """Crea la venta una sola vez para que ventas y contabilidad la cuenten desde la autorización."""
    d = dict(c.detalles or {})
    if d.get("venta_id") or d.get("borrador"):
        return
    lineas = d.get("lineas") if isinstance(d.get("lineas"), list) else []
    venta_lineas = []
    for l in lineas:
        if not isinstance(l, dict):
            continue
        if str(l.get("id_producto") or "").startswith("R"):
            continue
        cant = float(l.get("cantidad") or 1) or 1
        costo_final = float(l.get("costo_final") or 0)
        estado_linea = _estado_escalado(l)
        if estado_linea:
            costo_base_total = float(estado_linea["costo_real"])
        elif "costo_base_total" in l:
            costo_base_total = float(l.get("costo_base_total") or 0)
        else:
            costo_base_total = float(l.get("costo_final") or 0)
        item = {
            "descripcion": (l.get("nombre_producto") or c.descripcion or "Producto"),
            "cantidad": cant,
            "costo_unitario": costo_base_total / cant,
            "precio_unitario": costo_final / cant,
            "subtotal": costo_final,
        }
        if estado_linea:
            item["estado_resultados"] = estado_linea
        venta_lineas.append(item)
    if not venta_lineas:
        cant = float(c.cantidad or 1) or 1
        venta_lineas.append({
            "descripcion": c.descripcion or "Producto",
            "cantidad": cant,
            "costo_unitario": float(c.costo_base or 0) / cant,
            "precio_unitario": float(c.costo_final or 0) / cant,
            "subtotal": float(c.costo_final or 0),
        })
    total_venta = sum(float(x.get("subtotal") or 0) for x in venta_lineas) or float(c.costo_final or 0)
    costo_total = sum(float(x.get("costo_unitario") or 0) * float(x.get("cantidad") or 1) for x in venta_lineas) or float(c.costo_base or 0)
    pago = d.get("pago") if d.get("pago") in ("pagado", "adeudado") else "adeudado"
    venta = Venta(
        cliente_nombre=(d.get("cliente_nombre") or "").strip() or None,
        productos=venta_lineas,
        total=total_venta,
        ganancia_neta=round(total_venta - costo_total, 2),
        vendedor=c.vendedor or "sistema",
        fecha=date.today().isoformat(),
        notas=f"Autorizado desde cotización #{c.id}: {c.descripcion or ''}".strip(),
        pago=pago,
    )
    db.add(venta)
    await db.flush()
    d["venta_id"] = venta.id
    d["autorizada"] = True
    d["pago"] = pago
    c.detalles = d


async def asegurar_ordenes_en_ventas(db: AsyncSession) -> None:
    """Las órdenes pagadas, adeudadas o ya avanzadas entran a ventas si todavía no tienen registro."""
    result = await db.execute(select(CotizacionEnEspera))
    cambio = False
    for c in result.scalars().all():
        d = dict(c.detalles or {})
        if d.get("borrador"):
            continue
        pago = d.get("pago") if d.get("pago") in ("pagado", "adeudado") else None
        estado = d.get("estado") or ""
        cuenta = pago is not None or estado in ("aprobado", "en_produccion", "entregado")
        if not cuenta:
            continue
        if not d.get("venta_id"):
            await _contar_en_ventas(db, c)
            cambio = True
            continue
        venta = await db.get(Venta, d.get("venta_id"))
        if venta and pago and venta.pago != pago:
            venta.pago = pago
            cambio = True
    if cambio:
        await db.commit()


@router.patch("/{cotizacion_id}", response_model=CotizacionEnEsperaResponse)
async def update_cotizacion(
    cotizacion_id: int,
    body: CotizacionUpdate,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    """Actualiza detalles (estado del pipeline, estado_cotizacion_vendedor, etc.), fecha o costos."""
    result = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))
    c = result.scalar_one_or_none()
    if not c:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Cotización no encontrada")
    if not _can_access_cotizacion(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta cotización")
    if body.detalles is not None:
        anterior = dict(c.detalles or {})
        c.detalles = marcar_cambio_etapa(anterior, {**anterior, **body.detalles})
        pago = (c.detalles or {}).get("pago")
        estado = (c.detalles or {}).get("estado")
        borrador = (c.detalles or {}).get("borrador")
        if not borrador and (pago in ("pagado", "adeudado") or estado in ("aprobado", "en_produccion", "entregado")) and not (c.detalles or {}).get("venta_id"):
            await _contar_en_ventas(db, c)
        venta_id = (c.detalles or {}).get("venta_id")
        if pago in ("pagado", "adeudado") and venta_id:
            venta = await db.get(Venta, venta_id)
            if venta:
                venta.pago = pago
    if body.descripcion is not None and body.descripcion.strip():
        c.descripcion = body.descripcion.strip()[:500]
    if body.fecha is not None:
        c.fecha = body.fecha
    if body.costo_base is not None:
        c.costo_base = body.costo_base
    if body.costo_final is not None:
        c.costo_final = body.costo_final
    await db.commit()
    await db.refresh(c)
    # Enviar correo al vendedor cuando se marca como cotizado (vendedor_ventas = email en c.vendedor)
    detalles_final = c.detalles or {}
    if detalles_final.get("estado_cotizacion_vendedor") == "cotizado":
        to_email = (c.vendedor or "").strip()
        if to_email and "@" in to_email:
            try:
                settings = get_settings()
                app_url = (getattr(settings, "app_base_url", None) or "").strip() or "http://localhost:5173"
                send_cotizacion_lista_notification(to_email, c.descripcion or "Cotización", float(c.costo_final or 0), app_url)
                detalles_final["last_email_sent_at"] = datetime.now(timezone.utc).isoformat()
                detalles_final["reminder_count"] = detalles_final.get("reminder_count", 0)
                c.detalles = detalles_final
                await db.commit()
                await db.refresh(c)
            except Exception:
                pass
    return c


@router.post("/marcar-vistas")
async def marcar_cotizaciones_vistas(
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
):
    """Vendedor de ventas: marca todas sus cotizaciones 'cotizado' como vistas. Deja de enviar recordatorios por correo."""
    if user.role != "vendedor_ventas":
        return {"ok": True, "marked": 0}
    result = await db.execute(
        select(CotizacionEnEspera).where(CotizacionEnEspera.vendedor == user.email)
    )
    items = result.scalars().all()
    marked = 0
    for c in items:
        d = c.detalles or {}
        if d.get("estado_cotizacion_vendedor") == "cotizado" and not d.get("visto_por_vendedor"):
            d["visto_por_vendedor"] = True
            c.detalles = d
            marked += 1
    await db.commit()
    return {"ok": True, "marked": marked}


@router.delete("/{cotizacion_id}")
async def delete_cotizacion(
    cotizacion_id: int,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    result = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.id == cotizacion_id))
    c = result.scalar_one_or_none()
    if not c:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Cotización no encontrada")
    if not _can_access_cotizacion(user, vendedor, c):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta cotización")
    await db.delete(c)
    await db.commit()
    return {"ok": True}
