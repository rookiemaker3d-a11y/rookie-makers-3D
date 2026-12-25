from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.database import get_db
from app.auth import require_user, get_vendedor_from_user
from app.models import Cliente, CotizacionEnEspera, CotizacionServicio, Venta
from app.schemas import ClienteCreate, ClienteResponse

router = APIRouter(prefix="/clientes", tags=["clientes"])


async def _ids_del_vendedor(db: AsyncSession, user, vendedor) -> set[int]:
    nombres = []
    if user.role == "vendedor" and vendedor:
        nombres.append(vendedor.nombre)
    elif user.role == "vendedor_ventas" and user.email:
        nombres.append(user.email)
    ids: set[int] = set()
    propios = await db.execute(select(Cliente.id).where(Cliente.created_by_user_id == user.id))
    ids.update(row[0] for row in propios.all())
    if not nombres:
        return ids
    for modelo in (CotizacionServicio, Venta):
        q = select(modelo.cliente_id).where(modelo.vendedor.in_(nombres), modelo.cliente_id.is_not(None))
        rows = await db.execute(q)
        ids.update(row[0] for row in rows.all() if row[0])
    cotizaciones = await db.execute(select(CotizacionEnEspera).where(CotizacionEnEspera.vendedor.in_(nombres)))
    for cot in cotizaciones.scalars().all():
        detalles = cot.detalles if isinstance(cot.detalles, dict) else {}
        cliente_id = detalles.get("cliente_id")
        try:
            if cliente_id:
                ids.add(int(cliente_id))
        except (TypeError, ValueError):
            continue
    return ids


@router.get("", response_model=list[ClienteResponse])
async def list_clientes(
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
    vendedor=Depends(get_vendedor_from_user),
):
    q = select(Cliente).order_by(Cliente.id.desc())
    if user.role != "administrador":
        ids = await _ids_del_vendedor(db, user, vendedor)
        if not ids:
            return []
        q = q.where(Cliente.id.in_(ids))
    result = await db.execute(q)
    return result.scalars().all()


@router.post("", response_model=ClienteResponse)
async def create_cliente(
    body: ClienteCreate,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_user),
):
    nombre = (body.nombre or "").strip()
    telefono = (body.telefono or "").strip()
    if not nombre:
        raise HTTPException(status_code=400, detail="El nombre es obligatorio")
    if not telefono:
        raise HTTPException(status_code=400, detail="El teléfono es obligatorio")
    correo = (body.correo or "").strip() or "N/A"
    direccion = (body.direccion or "").strip() or "N/A"
    c = Cliente(
        nombre=nombre,
        correo=correo,
        telefono=telefono,
        direccion=direccion,
        created_by_user_id=user.id,
    )
    db.add(c)
    await db.flush()
    await db.refresh(c)
    return c
