"""Dispositivos que ya pasaron MFA. Se pueden revocar; no bastan por sí solos tras el logout."""
from __future__ import annotations

import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AppSetting
from app.token_revoke import token_fingerprint

TRUST_KEY = "trusted_device_tokens"
_KEEP = 60 * 60 * 24 * 31


def _clean(store: dict, now: float) -> dict:
    cleaned = {}
    for fp, meta in (store or {}).items():
        if not isinstance(meta, dict):
            continue
        try:
            exp = float(meta.get("exp") or 0)
            uid = int(meta.get("uid"))
        except (TypeError, ValueError):
            continue
        if exp > now:
            cleaned[str(fp)] = {"uid": uid, "exp": exp}
    return cleaned


async def _row(db: AsyncSession) -> tuple[AppSetting, dict]:
    row = (await db.execute(select(AppSetting).where(AppSetting.key == TRUST_KEY))).scalar_one_or_none()
    store = _clean(row.value_json if row and isinstance(row.value_json, dict) else {}, time.time())
    if row is None:
        row = AppSetting(key=TRUST_KEY, value_json=store)
        db.add(row)
        await db.flush()
    else:
        row.value_json = store
    return row, store


async def remember_device(db: AsyncSession, token: str, user_id: int) -> None:
    if not token:
        return
    row, store = await _row(db)
    # Un dict nuevo: SQLAlchemy no detecta cambios hechos dentro del que ya guardó.
    row.value_json = {**store, token_fingerprint(token): {"uid": int(user_id), "exp": time.time() + _KEEP}}


async def device_is_trusted(db: AsyncSession, token: str, user_id: int) -> bool:
    if not token:
        return False
    _unused, store = await _row(db)
    meta = store.get(token_fingerprint(token))
    return bool(meta and int(meta.get("uid")) == int(user_id))


async def forget_device(db: AsyncSession, token: str | None) -> None:
    if not token:
        return
    row, store = await _row(db)
    fingerprint = token_fingerprint(token)
    row.value_json = {fp: meta for fp, meta in store.items() if fp != fingerprint}


async def forget_user_devices(db: AsyncSession, user_id: int) -> None:
    row, store = await _row(db)
    row.value_json = {fp: meta for fp, meta in store.items() if int(meta.get("uid")) != int(user_id)}
