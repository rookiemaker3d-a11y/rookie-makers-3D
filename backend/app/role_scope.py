"""Alcance por rol. Si el perfil no es administrador y no tiene ficha propia, no ve datos ajenos."""
from __future__ import annotations


def seller_scope(user, vendedor) -> str | None:
    """Devuelve el nombre con el que filtrar, o None si no hay alcance propio.
    El administrador no usa este filtro: el llamador debe tratarlo aparte.
    """
    role = getattr(user, "role", None)
    if role == "vendedor" and vendedor is not None and getattr(vendedor, "nombre", None):
        return vendedor.nombre
    if role == "vendedor_ventas":
        email = (getattr(user, "email", None) or "").strip()
        return email or None
    return None
