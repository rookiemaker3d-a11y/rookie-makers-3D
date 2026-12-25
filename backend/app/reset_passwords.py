"""
Reset de contraseñas de emergencia.

Las contraseñas ya no viven en este archivo. Este script no cambia usuarios.
Para cambiar una contraseña, usa el ERP (Seguridad o Perfiles) o define
RESET_PASSWORD en el entorno y indica RESET_USER_EMAIL. No imprime secretos.
"""
import asyncio
import os

from sqlalchemy import select

from app.auth import get_password_hash, validate_password
from app.database import AsyncSessionLocal
from app.models import User


async def reset_all():
    email = (os.environ.get("RESET_USER_EMAIL") or "").strip().lower()
    password = os.environ.get("RESET_PASSWORD") or ""
    if not email or not password:
        print("No se cambió ninguna contraseña.")
        print("Define RESET_USER_EMAIL y RESET_PASSWORD en el entorno; no hay valores en el código.")
        return
    ok, msg = validate_password(password)
    if not ok:
        print(msg)
        return
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User).where(User.email == email))
        user = result.scalar_one_or_none()
        if user is None:
            print("Usuario no encontrado.")
            return
        user.password_hash = get_password_hash(password)
        await db.commit()
        print("Contraseña actualizada para el correo indicado. El valor no se muestra.")


if __name__ == "__main__":
    asyncio.run(reset_all())
