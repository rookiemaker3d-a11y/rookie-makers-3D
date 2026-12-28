from datetime import date, datetime, timezone, timedelta
import hashlib
import secrets
import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from app.database import get_db
from app.auth import get_password_hash, create_access_token, create_device_token, device_token_user_id, create_mfa_pending_token, decode_mfa_pending_token, decode_mfa_pending_payload, verify_password, require_user, require_admin, get_current_user, get_vendedor_from_user, validate_password
from app.models import User, Vendedor
from app.schemas import (
    LoginRequest,
    Token,
    UserResponse,
    VendedorCreate,
    VendedorResponse,
    UserPasswordUpdate,
    VendedorVentasCreate,
    VendedorVentasUpdate,
    MiPerfilUpdate,
    CambiarContrasenaRequest,
    AdminUsuarioPerfilSuscripcionUpdate,
)
from app.audit import log_audit
from app.config import get_settings
from app.token_revoke import is_token_revoked, revoke_token
from app.device_trust import device_is_trusted, forget_device, forget_user_devices, remember_device
from app.login_guard import (
    LOGIN_LIMIT,
    LOGIN_WINDOW,
    MFA_LIMIT,
    MFA_WINDOW,
    clear_failures,
    hit,
    locked,
    record_failure,
    too_many,
)
from app.mfa_crypto import open_mfa_secret, seal_mfa_secret

_logout_bearer = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)

router = APIRouter(prefix="/auth", tags=["auth"])

# Bloqueo de cuenta tras 5 intentos fallidos (informe ciberseguridad 1.2 / Fase 1)
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_MINUTES = 15
_failed_logins: dict[str, list[float]] = {}  # email -> timestamps


def _clean_failed(email: str) -> None:
    now = time.monotonic()
    window = LOCKOUT_MINUTES * 60
    if email not in _failed_logins:
        return
    _failed_logins[email] = [t for t in _failed_logins[email] if now - t < window]
    if not _failed_logins[email]:
        _failed_logins.pop(email, None)


async def is_account_locked(db: AsyncSession, email: str) -> bool:
    return await locked(db, email)


async def record_failed_login(db: AsyncSession, email: str) -> None:
    await record_failure(db, email)


async def clear_failed_logins(db: AsyncSession, email: str) -> None:
    await clear_failures(db, email)


def _client_ip(request: Request) -> str:
    """IP del cliente (considerando proxy X-Forwarded-For)."""
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@router.post("/login")
async def login(data: LoginRequest, request: Request, db: AsyncSession = Depends(get_db)):
    email = (data.email or "").strip().lower()
    ip = _client_ip(request)
    if await too_many(db, "login", ip, LOGIN_LIMIT, LOGIN_WINDOW):
        raise HTTPException(status_code=429, detail="Demasiados intentos de login. Intente en 1 minuto.")
    await hit(db, "login", ip, LOGIN_WINDOW)
    await db.commit()
    if not email:
        await log_audit(db, "login_failed", ip=ip, details={"reason": "email_empty"})
        await db.commit()
        raise HTTPException(status_code=401, detail="Correo o contraseña incorrectos")
    if await is_account_locked(db, email):
        await log_audit(db, "login_failed", ip=ip, details={"email": email, "reason": "account_locked"})
        await db.commit()
        raise HTTPException(
            status_code=429,
            detail=f"Cuenta bloqueada por demasiados intentos fallidos. Intente de nuevo en {LOCKOUT_MINUTES} minutos.",
        )
    result = await db.execute(
        select(User).where(func.lower(User.email) == email, User.is_active == True)
    )
    user = result.scalar_one_or_none()
    password = (data.password or "").strip()
    if not user or not verify_password(password, user.password_hash):
        await record_failed_login(db, email)
        await log_audit(db, "login_failed", ip=ip, details={"email": email, "reason": "invalid_credentials"})
        await db.commit()
        raise HTTPException(status_code=401, detail="Correo o contraseña incorrectos")
    await clear_failed_logins(db, email)
    await log_audit(db, "login_success", user_id=user.id, ip=ip, details={"email": email})
    # El dispositivo solo omite MFA si sigue registrado y no se revocó al salir.
    device = data.device_token or ""
    if (
        device
        and not await is_token_revoked(db, device)
        and device_token_user_id(device) == user.id
        and await device_is_trusted(db, device, user.id)
    ):
        return await _session_for(user, db)
    return await _phone_step(user, db)


async def _session_for(user: User, db: AsyncSession):
    token = create_access_token(data={"sub": str(user.id)})
    device_token = create_device_token(user.id)
    await remember_device(db, device_token, user.id)
    vendedor_nombre = None
    vendedor_correo = None
    vendedor_telefono = None
    vendedor_banco = None
    vendedor_cuenta = None
    vendedor_clabe = None
    vendedor_tarjeta_ultimos4 = None
    if user.vendedor_id:
        res = await db.execute(select(Vendedor).where(Vendedor.id == user.vendedor_id))
        v = res.scalar_one_or_none()
        if v:
            vendedor_nombre = v.nombre
            vendedor_correo = v.correo
            vendedor_telefono = getattr(v, "telefono", None) or None
            vendedor_banco = getattr(v, "banco", None) or None
            vendedor_cuenta = getattr(v, "cuenta", None) or None
            vendedor_clabe = getattr(v, "clabe", None) or None
            vendedor_tarjeta_ultimos4 = getattr(v, "tarjeta_ultimos4", None) or None
    display_nombre = vendedor_nombre or getattr(user, "nombre", None) or user.email
    return {
        "access_token": token,
        "token_type": "bearer",
        "device_token": device_token,
        "user": {
            "id": user.id,
            "email": user.email,
            "role": user.role,
            "vendedor_id": user.vendedor_id,
            "nombre": display_nombre,
            "vendedor_nombre": vendedor_nombre,
            "vendedor_correo": vendedor_correo,
            "vendedor_telefono": vendedor_telefono,
            "vendedor_banco": vendedor_banco,
            "vendedor_cuenta": vendedor_cuenta,
            "vendedor_clabe": vendedor_clabe,
            "vendedor_tarjeta_ultimos4": vendedor_tarjeta_ultimos4,
        },
    }


async def _phone_step(user: User, db: AsyncSession):
    """Obliga el código de la app del teléfono. Si aún no está ligada, devuelve el QR."""
    import pyotp
    if getattr(user, "mfa_enabled", False) and _get_mfa_secret_for_user(user):
        return {
            "mfa_required": True,
            "temp_token": create_mfa_pending_token(user.id, channel="totp"),
            "email": user.email,
            "channel": "totp",
        }
    secret = _get_mfa_secret_for_user(user) or pyotp.random_base32()
    user.mfa_secret = seal_mfa_secret(secret)
    user.mfa_enabled = False
    await db.commit()
    settings = get_settings()
    uri = pyotp.TOTP(secret).provisioning_uri(
        name=user.email,
        issuer_name=getattr(settings, "app_name", "Rookie Makers 3D"),
    )
    return {
        "mfa_required": True,
        "temp_token": create_mfa_pending_token(user.id, channel="enroll"),
        "email": user.email,
        "channel": "enroll",
        "provisioning_uri": uri,
    }


async def _after_phone(user: User, db: AsyncSession):
    """Después del teléfono, manda el código al correo. Nunca lo devuelve en la respuesta."""
    settings = get_settings()
    if getattr(settings, "smtp_user", None) and getattr(settings, "smtp_password", None):
        from app.email_service import send_email
        code = f"{secrets.randbelow(1_000_000):06d}"
        user.email_code_hash = hashlib.sha256(f"{settings.secret_key}:{code}".encode()).hexdigest()
        user.email_code_expires = datetime.now(timezone.utc) + timedelta(minutes=10)
        await db.commit()
        sent = send_email(
            user.email,
            "Código para entrar a Rookie Makers 3D",
            f"Hola,\n\nTu código para entrar es {code}.\nCaduca en 10 minutos.\nSi no fuiste tú, ignora este correo.\n",
            login_code=True,
        )
        if not sent:
            raise HTTPException(status_code=503, detail="El código del teléfono es correcto. Gmail no dejó salir el correo desde rookiemaker3d@gmail.com.")
        return {
            "mfa_required": True,
            "temp_token": create_mfa_pending_token(user.id, channel="email"),
            "email": user.email,
            "channel": "email",
            "email_sent": True,
        }
    return await _session_for(user, db)


@router.post("/logout")
async def logout(
    response: Response,
    body: dict | None = None,
    token: Optional[str] = Depends(_logout_bearer),
    db: AsyncSession = Depends(get_db),
):
    """Invalida el token de esta sesión y, si viene, el token de dispositivo."""
    if token:
        await revoke_token(db, token)
    device = ""
    if isinstance(body, dict):
        device = str(body.get("device_token") or "")
    if device:
        await revoke_token(db, device)
        await forget_device(db, device)
    await db.commit()
    response.delete_cookie("rookie_session", path="/")
    return {"ok": True}


@router.post("/cookie")
async def abrir_cookie(
    response: Response,
    user: User = Depends(require_user),
    token: Optional[str] = Depends(_logout_bearer),
):
    """Cookie HttpOnly para archivos del personal, como el editor de Cajas Funko."""
    if token:
        response.set_cookie(
            "rookie_session",
            token,
            httponly=True,
            samesite="lax",
            path="/",
            max_age=get_settings().access_token_expire_minutes * 60,
        )
    return {"ok": True, "user_id": user.id}


@router.post("/dispositivos/olvidar")
async def olvidar_dispositivos(
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Revoca los dispositivos recordados de esta cuenta. El siguiente login pide MFA otra vez."""
    await forget_user_devices(db, user.id)
    await db.commit()
    return {"ok": True}


@router.get("/me", response_model=UserResponse)
async def me(user: User = Depends(require_user), db: AsyncSession = Depends(get_db)):
    vendedor_nombre = None
    vendedor_correo = None
    vendedor_telefono = None
    vendedor_banco = None
    vendedor_cuenta = None
    vendedor_clabe = None
    vendedor_tarjeta_ultimos4 = None
    if user.vendedor_id:
        res = await db.execute(select(Vendedor).where(Vendedor.id == user.vendedor_id))
        v = res.scalar_one_or_none()
        if v:
            vendedor_nombre = v.nombre
            vendedor_correo = v.correo
            vendedor_telefono = getattr(v, "telefono", None) or None
            vendedor_banco = getattr(v, "banco", None) or None
            vendedor_cuenta = getattr(v, "cuenta", None) or None
            vendedor_clabe = getattr(v, "clabe", None) or None
            vendedor_tarjeta_ultimos4 = getattr(v, "tarjeta_ultimos4", None) or None
    else:
        # vendedor_ventas: perfil en User
        vendedor_telefono = getattr(user, "telefono", None) or None
        vendedor_banco = getattr(user, "banco", None) or None
        vendedor_cuenta = getattr(user, "cuenta", None) or None
        vendedor_clabe = getattr(user, "clabe", None) or None
    display_nombre = vendedor_nombre or getattr(user, "nombre", None) or user.email
    return UserResponse(
        id=user.id,
        email=user.email,
        role=user.role,
        vendedor_id=user.vendedor_id,
        is_active=bool(getattr(user, "is_active", True)),
        nombre=display_nombre,
        vendedor_nombre=vendedor_nombre,
        vendedor_correo=vendedor_correo,
        vendedor_telefono=vendedor_telefono,
        vendedor_banco=vendedor_banco,
        vendedor_cuenta=vendedor_cuenta,
        vendedor_clabe=vendedor_clabe,
        vendedor_tarjeta_ultimos4=vendedor_tarjeta_ultimos4,
        subscription_plan_role=getattr(user, "subscription_plan_role", None),
        subscription_expires_at=(
            getattr(user, "subscription_expires_at", None).isoformat()
            if getattr(user, "subscription_expires_at", None)
            else None
        ),
        horas_saldo=float(getattr(user, "horas_saldo", 0) or 0),
        horas_paquete_expira_at=(
            getattr(user, "horas_paquete_expira_at", None).isoformat()
            if getattr(user, "horas_paquete_expira_at", None)
            else None
        ),
        disenador_tipo=getattr(user, "disenador_tipo", None),
        recibir_alertas_suscripcion=bool(getattr(user, "recibir_alertas_suscripcion", True)),
    )


@router.patch("/me", response_model=UserResponse)
async def update_me(
    body: MiPerfilUpdate,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """Actualiza perfil del usuario actual. Vendedor: Vendedor; vendedor_ventas: User (nombre, telefono, banco, cuenta, clabe)."""
    if user.vendedor_id:
        res = await db.execute(select(Vendedor).where(Vendedor.id == user.vendedor_id))
        v = res.scalar_one_or_none()
        if v:
            if body.nombre is not None:
                v.nombre = (body.nombre or "").strip() or v.nombre
            if body.telefono is not None:
                v.telefono = (body.telefono or "").strip() or None
            if body.banco is not None:
                v.banco = (body.banco or "").strip() or None
            if body.cuenta is not None:
                v.cuenta = (body.cuenta or "").strip() or None
            if body.clabe is not None:
                v.clabe = (body.clabe or "").strip() or None
        await db.commit()
    else:
        # vendedor_ventas / admin sin vendedor: actualizar User
        if body.nombre is not None:
            user.nombre = (body.nombre or "").strip() or None
        if body.telefono is not None:
            user.telefono = (body.telefono or "").strip() or None
        if body.banco is not None:
            user.banco = (body.banco or "").strip() or None
        if body.cuenta is not None:
            user.cuenta = (body.cuenta or "").strip() or None
        if body.clabe is not None:
            user.clabe = (body.clabe or "").strip() or None
        await db.commit()
        await db.refresh(user)
    vendedor_nombre = None
    vendedor_correo = None
    vendedor_telefono = None
    vendedor_banco = None
    vendedor_cuenta = None
    vendedor_clabe = None
    vendedor_tarjeta_ultimos4 = None
    if user.vendedor_id:
        res = await db.execute(select(Vendedor).where(Vendedor.id == user.vendedor_id))
        v = res.scalar_one_or_none()
        if v:
            vendedor_nombre = v.nombre
            vendedor_correo = v.correo
            vendedor_telefono = getattr(v, "telefono", None) or None
            vendedor_banco = getattr(v, "banco", None) or None
            vendedor_cuenta = getattr(v, "cuenta", None) or None
            vendedor_clabe = getattr(v, "clabe", None) or None
            vendedor_tarjeta_ultimos4 = getattr(v, "tarjeta_ultimos4", None) or None
    else:
        vendedor_telefono = getattr(user, "telefono", None) or None
        vendedor_banco = getattr(user, "banco", None) or None
        vendedor_cuenta = getattr(user, "cuenta", None) or None
        vendedor_clabe = getattr(user, "clabe", None) or None
    display_nombre = vendedor_nombre or getattr(user, "nombre", None) or user.email
    return UserResponse(
        id=user.id,
        email=user.email,
        role=user.role,
        vendedor_id=user.vendedor_id,
        is_active=bool(getattr(user, "is_active", True)),
        nombre=display_nombre,
        vendedor_nombre=vendedor_nombre,
        vendedor_correo=vendedor_correo,
        vendedor_telefono=vendedor_telefono,
        vendedor_banco=vendedor_banco,
        vendedor_cuenta=vendedor_cuenta,
        vendedor_clabe=vendedor_clabe,
        vendedor_tarjeta_ultimos4=vendedor_tarjeta_ultimos4,
        subscription_plan_role=getattr(user, "subscription_plan_role", None),
        subscription_expires_at=(
            getattr(user, "subscription_expires_at", None).isoformat()
            if getattr(user, "subscription_expires_at", None)
            else None
        ),
        horas_saldo=float(getattr(user, "horas_saldo", 0) or 0),
        horas_paquete_expira_at=(
            getattr(user, "horas_paquete_expira_at", None).isoformat()
            if getattr(user, "horas_paquete_expira_at", None)
            else None
        ),
        disenador_tipo=getattr(user, "disenador_tipo", None),
        recibir_alertas_suscripcion=bool(getattr(user, "recibir_alertas_suscripcion", True)),
    )


@router.post("/cambiar-contrasena")
async def cambiar_contrasena(
    body: CambiarContrasenaRequest,
    request: Request,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    """El usuario actual cambia su contraseña. Requiere la actual; envía correo de confirmación al terminar."""
    if not verify_password(body.current_password or "", user.password_hash):
        raise HTTPException(status_code=400, detail="Contraseña actual incorrecta")
    ok, msg = validate_password(body.new_password or "")
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    user.password_hash = get_password_hash(body.new_password)
    await log_audit(
        db, "password_changed",
        user_id=user.id,
        ip=_client_ip(request),
        details={"email": user.email, "by": "self"},
    )
    await db.commit()
    from app.email_service import send_password_changed_notification
    send_password_changed_notification(user.email)
    return {"detail": "Contraseña actualizada. Se envió un correo de confirmación a tu email."}


@router.patch("/users/{user_id}/password")
async def set_user_password(
    user_id: int,
    body: UserPasswordUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo administrador puede cambiar la contraseña de cualquier usuario. Política: mín 12 caracteres, mayúscula, minúscula, número, carácter especial."""
    ok, msg = validate_password(body.new_password or "")
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    result = await db.execute(select(User).where(User.id == user_id))
    u = result.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    u.password_hash = get_password_hash(body.new_password)
    await log_audit(
        db, "password_changed",
        user_id=_admin.id,
        ip=_client_ip(request),
        details={"target_user_id": user_id, "target_email": u.email},
    )
    await db.commit()
    return {"detail": "Contraseña actualizada"}


@router.get("/usuarios-vendedor-ventas", response_model=list[UserResponse])
async def list_usuarios_vendedor_ventas(
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo administrador. Lista usuarios con rol vendedor_ventas (no están en la tabla diseñadores)."""
    r = await db.execute(select(User).where(User.role == "vendedor_ventas").order_by(User.id))
    users = r.scalars().all()
    return [
        UserResponse(
            id=u.id,
            email=u.email,
            role=u.role,
            vendedor_id=u.vendedor_id,
            is_active=bool(getattr(u, "is_active", True)),
            nombre=getattr(u, "nombre", None),
            vendedor_telefono=getattr(u, "telefono", None),
            vendedor_banco=getattr(u, "banco", None),
            vendedor_cuenta=getattr(u, "cuenta", None),
            vendedor_clabe=getattr(u, "clabe", None),
            subscription_plan_role=getattr(u, "subscription_plan_role", None),
            subscription_expires_at=(
                getattr(u, "subscription_expires_at", None).isoformat()
                if getattr(u, "subscription_expires_at", None)
                else None
            ),
            horas_saldo=float(getattr(u, "horas_saldo", 0) or 0),
            horas_paquete_expira_at=(
                getattr(u, "horas_paquete_expira_at", None).isoformat()
                if getattr(u, "horas_paquete_expira_at", None)
                else None
            ),
            disenador_tipo=getattr(u, "disenador_tipo", None),
            recibir_alertas_suscripcion=bool(getattr(u, "recibir_alertas_suscripcion", True)),
        )
        for u in users
    ]


@router.get("/usuarios", response_model=list[UserResponse])
async def list_usuarios_admin(
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo admin. Lista usuarios (para abrir/cerrar perfiles)."""
    r = await db.execute(select(User).order_by(User.id))
    users = r.scalars().all()
    return [
        UserResponse(
            id=u.id,
            email=u.email,
            role=u.role,
            vendedor_id=u.vendedor_id,
            is_active=bool(getattr(u, "is_active", True)),
            # Suscripción
            subscription_plan_role=getattr(u, "subscription_plan_role", None),
            subscription_expires_at=(getattr(u, "subscription_expires_at", None).isoformat() if getattr(u, "subscription_expires_at", None) else None),
            nombre=getattr(u, "nombre", None),
            vendedor_telefono=getattr(u, "telefono", None),
            vendedor_banco=getattr(u, "banco", None),
            vendedor_cuenta=getattr(u, "cuenta", None),
            vendedor_clabe=getattr(u, "clabe", None),
            horas_saldo=float(getattr(u, "horas_saldo", 0) or 0),
            horas_paquete_expira_at=(
                getattr(u, "horas_paquete_expira_at", None).isoformat()
                if getattr(u, "horas_paquete_expira_at", None)
                else None
            ),
            disenador_tipo=getattr(u, "disenador_tipo", None),
            recibir_alertas_suscripcion=bool(getattr(u, "recibir_alertas_suscripcion", True)),
        )
        for u in users
    ]


@router.patch("/usuarios/{user_id}/perfil-suscripcion", response_model=UserResponse)
async def patch_usuario_perfil_suscripcion(
    user_id: int,
    body: AdminUsuarioPerfilSuscripcionUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Admin: tipo diseñador (rookie/emanuel) y saldo de horas (fijo o delta)."""
    r = await db.execute(select(User).where(User.id == user_id))
    u = r.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if body.disenador_tipo is not None:
        raw = (body.disenador_tipo or "").strip().lower()
        if raw in ("", "none", "-"):
            u.disenador_tipo = None
        elif raw in ("rookie", "emanuel"):
            u.disenador_tipo = raw
        else:
            raise HTTPException(status_code=400, detail="disenador_tipo debe ser rookie, emanuel o vacío")
    saldo = float(getattr(u, "horas_saldo", 0) or 0)
    if body.horas_saldo is not None:
        u.horas_saldo = max(0.0, float(body.horas_saldo))
    elif body.horas_saldo_delta is not None:
        u.horas_saldo = max(0.0, saldo + float(body.horas_saldo_delta))
    if body.pack_valid_days_from_now is not None and int(body.pack_valid_days_from_now) > 0:
        u.horas_paquete_expira_at = datetime.now(timezone.utc) + timedelta(days=int(body.pack_valid_days_from_now))
    if body.horas_paquete_expira_at is not None:
        raw = (body.horas_paquete_expira_at or "").strip()
        if raw in ("", "null", "none"):
            u.horas_paquete_expira_at = None
        else:
            try:
                dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                u.horas_paquete_expira_at = dt
            except Exception:
                raise HTTPException(status_code=400, detail="horas_paquete_expira_at inválido (usa ISO 8601)")
    if body.recibir_alertas_suscripcion is not None:
        u.recibir_alertas_suscripcion = bool(body.recibir_alertas_suscripcion)
    await db.commit()
    await db.refresh(u)
    await log_audit(
        db,
        "user_perfil_suscripcion",
        user_id=_admin.id,
        ip=_client_ip(request),
        details={"target_user_id": u.id, "email": u.email},
    )
    await db.commit()
    return UserResponse(
        id=u.id,
        email=u.email,
        role=u.role,
        vendedor_id=u.vendedor_id,
        is_active=bool(getattr(u, "is_active", True)),
        subscription_plan_role=getattr(u, "subscription_plan_role", None),
        subscription_expires_at=(
            getattr(u, "subscription_expires_at", None).isoformat()
            if getattr(u, "subscription_expires_at", None)
            else None
        ),
        nombre=getattr(u, "nombre", None),
        vendedor_telefono=getattr(u, "telefono", None),
        vendedor_banco=getattr(u, "banco", None),
        vendedor_cuenta=getattr(u, "cuenta", None),
        vendedor_clabe=getattr(u, "clabe", None),
        horas_saldo=float(getattr(u, "horas_saldo", 0) or 0),
        horas_paquete_expira_at=(
            getattr(u, "horas_paquete_expira_at", None).isoformat()
            if getattr(u, "horas_paquete_expira_at", None)
            else None
        ),
        disenador_tipo=getattr(u, "disenador_tipo", None),
        recibir_alertas_suscripcion=bool(getattr(u, "recibir_alertas_suscripcion", True)),
    )


@router.post("/usuarios/{user_id}/aviso-pago-correo")
async def post_aviso_pago_correo(
    user_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Admin: envía correo al usuario y al admin (ADMIN_NOTIFY_EMAIL o SMTP_USER) recordando pago/suscripción."""
    from app.email_service import send_suscripcion_pago_reminder

    r = await db.execute(select(User).where(User.id == user_id))
    u = r.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    settings = get_settings()
    if not getattr(settings, "smtp_user", None) or not getattr(settings, "smtp_password", None):
        raise HTTPException(status_code=400, detail="SMTP no configurado")
    admin_em = (getattr(settings, "admin_notify_email", None) or "").strip() or (settings.smtp_user or "").strip()
    app_url = (getattr(settings, "app_base_url", None) or "").strip() or "http://localhost:5173"
    exp = getattr(u, "subscription_expires_at", None)
    dias = None
    vence_iso = None
    if exp:
        if isinstance(exp, datetime) and exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        vence_iso = exp.isoformat()
        dias = max(0, int((exp - datetime.now(timezone.utc)).total_seconds() // 86400))
    ok = send_suscripcion_pago_reminder(u.email, admin_em, dias, vence_iso, app_url)
    await log_audit(
        db,
        "user_aviso_pago_email",
        user_id=_admin.id,
        ip=_client_ip(request),
        details={"target_user_id": u.id, "email": u.email, "ok": ok},
    )
    await db.commit()
    if not ok:
        raise HTTPException(status_code=502, detail="No se pudo enviar uno o más correos")
    return {"ok": True}


@router.patch("/usuarios/{user_id}/activo")
async def set_user_active(
    user_id: int,
    body: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo admin. Activa o desactiva un perfil (bloquea login cuando está inactivo). Body: { is_active: true|false }."""
    is_active = body.get("is_active")
    if not isinstance(is_active, bool):
        raise HTTPException(status_code=400, detail="Body inválido. Usa {\"is_active\": true|false}.")
    r = await db.execute(select(User).where(User.id == user_id))
    u = r.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if u.id == _admin.id and not is_active:
        raise HTTPException(status_code=400, detail="No puedes desactivar tu propio usuario admin")
    u.is_active = is_active
    await db.commit()
    await db.refresh(u)
    await log_audit(
        db,
        "user_active_changed",
        user_id=_admin.id,
        ip=_client_ip(request),
        details={"target_user_id": u.id, "email": u.email, "is_active": is_active},
    )
    await db.commit()
    return {"ok": True, "user_id": u.id, "is_active": bool(u.is_active)}


@router.delete("/usuarios-vendedor-ventas/{user_id}")
async def delete_usuario_vendedor_ventas(
    user_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo administrador. Elimina un usuario con rol vendedor_ventas."""
    r = await db.execute(select(User).where(User.id == user_id, User.role == "vendedor_ventas"))
    u = r.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario vendedor de ventas no encontrado")
    email = u.email
    await db.delete(u)
    await db.commit()
    await log_audit(db, "user_deleted", user_id=_admin.id, ip=_client_ip(request), details={"email": email, "role": "vendedor_ventas"})
    return {"detail": "Usuario eliminado"}


@router.patch("/usuarios-vendedor-ventas/{user_id}", response_model=UserResponse)
async def update_usuario_vendedor_ventas(
    user_id: int,
    body: VendedorVentasUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo administrador. Actualiza email, contraseña, nombre, telefono, banco, cuenta, clabe de un vendedor_ventas."""
    r = await db.execute(select(User).where(User.id == user_id, User.role == "vendedor_ventas"))
    u = r.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario vendedor de ventas no encontrado")
    if body.email is not None:
        email = (body.email or "").strip().lower()
        if not email:
            raise HTTPException(status_code=400, detail="El correo no puede estar vacío")
        ex = await db.execute(select(User).where(User.email == email, User.id != user_id))
        if ex.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Ya existe otro usuario con ese correo")
        u.email = email
    if body.new_password is not None and (body.new_password or "").strip():
        ok, msg = validate_password(body.new_password)
        if not ok:
            raise HTTPException(status_code=400, detail=msg)
        u.password_hash = get_password_hash(body.new_password)
    if body.nombre is not None:
        u.nombre = (body.nombre or "").strip() or None
    if body.telefono is not None:
        u.telefono = (body.telefono or "").strip() or None
    if body.banco is not None:
        u.banco = (body.banco or "").strip() or None
    if body.cuenta is not None:
        u.cuenta = (body.cuenta or "").strip() or None
    if body.clabe is not None:
        u.clabe = (body.clabe or "").strip() or None
    await db.commit()
    await db.refresh(u)
    await log_audit(db, "user_updated", user_id=_admin.id, ip=_client_ip(request), details={"target_user_id": user_id, "email": u.email})
    return UserResponse(
        id=u.id,
        email=u.email,
        role=u.role,
        vendedor_id=u.vendedor_id,
        is_active=bool(getattr(u, "is_active", True)),
        nombre=u.nombre,
        vendedor_telefono=getattr(u, "telefono", None),
        vendedor_banco=getattr(u, "banco", None),
        vendedor_cuenta=getattr(u, "cuenta", None),
        vendedor_clabe=getattr(u, "clabe", None),
        horas_saldo=float(getattr(u, "horas_saldo", 0) or 0),
        disenador_tipo=getattr(u, "disenador_tipo", None),
    )


@router.post("/desbloquear-cuenta")
async def desbloquear_cuenta(
    body: dict,
    _admin=Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Solo administrador. Quita el bloqueo por intentos fallidos de un correo. Body: { \"email\": \"correo@ejemplo.com\" }."""
    email = (body.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Falta el correo")
    await clear_failed_logins(db, email)
    await db.commit()
    return {"detail": f"Cuenta {email} desbloqueada. Ya puede intentar iniciar sesión."}


@router.post("/usuarios-vendedor-ventas", response_model=UserResponse)
async def create_usuario_vendedor_ventas(
    body: VendedorVentasCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo administrador. Crea un usuario con rol vendedor_ventas (ve solo: Dashboard, Productos, Nueva cotización, Cotizaciones espera, Análisis)."""
    email = (body.email or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="El correo es obligatorio")
    ok, msg = validate_password(body.password or "")
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    r = await db.execute(select(User).where(User.email == email))
    if r.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Ya existe un usuario con ese correo")
    u = User(
        email=email,
        password_hash=get_password_hash(body.password),
        role="vendedor_ventas",
        vendedor_id=None,
        is_active=True,
    )
    db.add(u)
    await db.commit()
    await db.refresh(u)
    await log_audit(db, "user_created", user_id=_admin.id, ip=_client_ip(request), details={"email": email, "role": "vendedor_ventas"})
    return UserResponse(
        id=u.id,
        email=u.email,
        role=u.role,
        vendedor_id=None,
        is_active=bool(u.is_active),
        horas_saldo=float(getattr(u, "horas_saldo", 0) or 0),
        disenador_tipo=getattr(u, "disenador_tipo", None),
    )


@router.get("/audit-log")
async def list_audit_log(
    limit: int = 100,
    event_type: str | None = None,
    db: AsyncSession = Depends(get_db),
    _admin=Depends(require_admin),
):
    """Solo administrador. Lista últimos eventos de auditoría (login, cambios de contraseña)."""
    from sqlalchemy import select, desc
    from app.models import AuditLog
    q = select(AuditLog).order_by(desc(AuditLog.created_at)).limit(min(limit, 500))
    if event_type:
        q = q.where(AuditLog.event_type == event_type)
    result = await db.execute(q)
    rows = result.scalars().all()
    return [
        {
            "id": r.id,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "event_type": r.event_type,
            "user_id": r.user_id,
            "ip": r.ip,
            "details": r.details or {},
        }
        for r in rows
    ]


# ----- MFA TOTP (informe ciberseguridad) -----
def _get_mfa_secret_for_user(user: User) -> str | None:
    return open_mfa_secret(getattr(user, "mfa_secret", None))


@router.post("/mfa/verify-login")
async def mfa_verify_login(
    body: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Segundo paso del login cuando el usuario tiene MFA: temp_token + código TOTP."""
    import pyotp
    temp_token = body.get("temp_token") or body.get("tempToken")
    code = (body.get("code") or "").strip().replace(" ", "")
    ip = _client_ip(request)
    if await too_many(db, "mfa", ip, MFA_LIMIT, MFA_WINDOW):
        raise HTTPException(status_code=429, detail="Demasiados intentos de verificación. Intente en 1 minuto.")
    await hit(db, "mfa", ip, MFA_WINDOW)
    await db.commit()
    if not temp_token or not code:
        raise HTTPException(status_code=400, detail="Faltan temp_token y código")
    pending = decode_mfa_pending_payload(temp_token)
    user_id = decode_mfa_pending_token(temp_token)
    if pending is None or user_id is None:
        raise HTTPException(status_code=401, detail="Sesión MFA expirada. Vuelva a iniciar sesión.")
    result = await db.execute(select(User).where(User.id == user_id, User.is_active == True))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=401, detail="Usuario no encontrado")
    if pending.get("channel") == "email":
        settings = get_settings()
        expires = getattr(user, "email_code_expires", None)
        if isinstance(expires, datetime) and expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        expected = getattr(user, "email_code_hash", None)
        got = hashlib.sha256(f"{settings.secret_key}:{code}".encode()).hexdigest()
        if not expected or not expires or expires < datetime.now(timezone.utc) or got != expected:
            await record_failed_login(db, user.email)
            await log_audit(db, "login_failed", user_id=user.id, ip=_client_ip(request), details={"reason": "email_code_invalid"})
            await db.commit()
            raise HTTPException(status_code=401, detail="Código incorrecto o expirado")
        user.email_verified_at = datetime.now(timezone.utc)
        user.email_code_hash = None
        user.email_code_expires = None
        await log_audit(db, "login_success", user_id=user.id, ip=_client_ip(request), details={"email": user.email, "email_code": True})
        await db.commit()
        return await _session_for(user, db)
    secret = _get_mfa_secret_for_user(user)
    if not secret:
        raise HTTPException(status_code=400, detail="MFA no configurado para esta cuenta")
    totp = pyotp.TOTP(secret)
    if not totp.verify(code, valid_window=1):
        await record_failed_login(db, user.email)
        await log_audit(db, "login_failed", user_id=user.id, ip=_client_ip(request), details={"reason": "mfa_invalid_code"})
        await db.commit()
        raise HTTPException(status_code=401, detail="Código incorrecto o expirado")
    await log_audit(db, "login_success", user_id=user.id, ip=_client_ip(request), details={"email": user.email, "mfa": True})
    if secret and not str(getattr(user, "mfa_secret", "") or "").startswith("enc:"):
        user.mfa_secret = seal_mfa_secret(secret)
    if pending.get("channel") == "enroll":
        user.mfa_enabled = True
        await db.commit()
    elif secret:
        await db.commit()
    return await _after_phone(user, db)


@router.get("/mfa/status")
async def mfa_status(user: User = Depends(require_user)):
    """Indica si el usuario tiene MFA activado."""
    return {"mfa_enabled": bool(getattr(user, "mfa_enabled", False))}


@router.post("/mfa/setup")
async def mfa_setup(user: User = Depends(require_user), db: AsyncSession = Depends(get_db)):
    """Genera secreto TOTP y URI para escanear con app de autenticación. No activa MFA hasta confirmar."""
    import pyotp
    secret = pyotp.random_base32()
    user.mfa_secret = seal_mfa_secret(secret)
    user.mfa_enabled = False  # se activa al confirmar con un código
    await db.commit()
    totp = pyotp.TOTP(secret)
    settings = get_settings()
    app_name = getattr(settings, "app_name", "Rookie Makers 3D ERP")
    provisioning_uri = totp.provisioning_uri(name=user.email, issuer_name=app_name)
    return {"secret": secret, "provisioning_uri": provisioning_uri, "message": "Escanea el QR con tu app (Google Authenticator, Authy, etc.) y luego confirma con POST /api/auth/mfa/confirm"}


@router.post("/mfa/confirm")
async def mfa_confirm(body: dict, user: User = Depends(require_user), db: AsyncSession = Depends(get_db)):
    """Confirma activación de MFA con un código TOTP generado por la app."""
    import pyotp
    code = (body.get("code") or "").strip().replace(" ", "")
    if not code:
        raise HTTPException(status_code=400, detail="Falta el código")
    secret = _get_mfa_secret_for_user(user)
    if not secret:
        raise HTTPException(status_code=400, detail="Primero llama a POST /api/auth/mfa/setup")
    totp = pyotp.TOTP(secret)
    if not totp.verify(code, valid_window=1):
        raise HTTPException(status_code=400, detail="Código incorrecto o expirado")
    user.mfa_enabled = True
    if secret and not str(user.mfa_secret or "").startswith("enc:"):
        user.mfa_secret = seal_mfa_secret(secret)
    await db.commit()
    return {"detail": "MFA activado correctamente"}


@router.post("/mfa/disable")
async def mfa_disable(body: dict, user: User = Depends(require_user), db: AsyncSession = Depends(get_db)):
    """Desactiva MFA. Requiere código TOTP actual para confirmar."""
    import pyotp
    code = (body.get("code") or "").strip().replace(" ", "")
    secret = _get_mfa_secret_for_user(user)
    if not secret:
        return {"detail": "MFA no estaba activado"}
    if not code:
        raise HTTPException(status_code=400, detail="Indica el código TOTP actual para desactivar MFA")
    totp = pyotp.TOTP(secret)
    if not totp.verify(code, valid_window=1):
        raise HTTPException(status_code=401, detail="Código incorrecto")
    user.mfa_secret = None
    user.mfa_enabled = False
    await db.commit()
    return {"detail": "MFA desactivado"}
