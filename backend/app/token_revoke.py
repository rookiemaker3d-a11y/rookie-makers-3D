"""Revoca tokens de sesión y de dispositivo al cerrar sesión. No guarda el token en claro."""
from __future__ import annotations

import hashlib
import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AppSetting

REVOKE_KEY = "revoked_auth_tokens"
# Cubrir la vida máxima actual del access token (7 días) y del device token (30 días).
_MAX_KEEP_SECONDS = 60 * 60 * 24 * 31


def token_fingerprint(token: str) -> str:
    return hashlib.sha256((token or "").encode("utf-8")).hexdigest()


def _clean(store: dict[str, Any], now: float) -> dict[str, float]:
    cleaned: dict[str, float] = {}
    for key, exp in (store or {}).items():
        try:
            exp_f = float(exp)
        except (TypeError, ValueError):
            continue
        if exp_f > now:
            cleaned[str(key)] = exp_f
    return cleaned


async def _read_store(db: AsyncSession) -> dict[str, float]:
    row = (await db.execute(select(AppSetting).where(AppSetting.key == REVOKE_KEY))).scalar_one_or_none()
    if row is None:
        return {}
    raw = row.value_json if isinstance(row.value_json, dict) else {}
    return _clean(raw, time.time())


async def is_token_revoked(db: AsyncSession, token: str | None) -> bool:
    if not token:
        return False
    store = await _read_store(db)
    return token_fingerprint(token) in store


async def revoke_token(db: AsyncSession, token: str | None, expires_at: float | None = None) -> None:
    if not token:
        return
    row = (await db.execute(select(AppSetting).where(AppSetting.key == REVOKE_KEY))).scalar_one_or_none()
    now = time.time()
    store = _clean(row.value_json if row and isinstance(row.value_json, dict) else {}, now)
    exp = float(expires_at) if expires_at else now + _MAX_KEEP_SECONDS
    if exp < now:
        exp = now + 60
    store[token_fingerprint(token)] = exp
    if row is None:
        db.add(AppSetting(key=REVOKE_KEY, value_json=store))
    else:
        row.value_json = store
