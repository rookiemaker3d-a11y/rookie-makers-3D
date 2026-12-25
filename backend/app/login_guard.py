"""Límites de login y MFA guardados en la base. Sobreviven al reinicio."""
from __future__ import annotations

import hashlib
import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AppSetting

LOGIN_LIMIT = 10
LOGIN_WINDOW = 60
MFA_LIMIT = 8
MFA_WINDOW = 60
LOCK_AFTER = 5
LOCK_SECONDS = 15 * 60
COMPRAS_LIMIT = 8
COMPRAS_WINDOW = 10 * 60


def _key(kind: str, raw: str) -> str:
    digest = hashlib.sha256(f"{kind}:{raw}".encode("utf-8")).hexdigest()[:32]
    return f"lim:{kind}:{digest}"


async def _load(db: AsyncSession, key: str) -> tuple[AppSetting, list[float]]:
    row = (await db.execute(select(AppSetting).where(AppSetting.key == key))).scalar_one_or_none()
    now = time.time()
    stamps: list[float] = []
    if row and isinstance(row.value_json, dict):
        for item in row.value_json.get("t") or []:
            try:
                stamps.append(float(item))
            except (TypeError, ValueError):
                continue
    if row is None:
        row = AppSetting(key=key, value_json={"t": []})
        db.add(row)
        await db.flush()
    return row, stamps


def _trim(stamps: list[float], window: int, now: float) -> list[float]:
    return [t for t in stamps if now - t < window]


async def too_many(db: AsyncSession, kind: str, raw: str, limit: int, window: int) -> bool:
    _row, stamps = await _load(db, _key(kind, raw or "unknown"))
    return len(_trim(stamps, window, time.time())) >= limit


async def hit(db: AsyncSession, kind: str, raw: str, window: int) -> None:
    row, stamps = await _load(db, _key(kind, raw or "unknown"))
    now = time.time()
    stamps = _trim(stamps, window, now)
    stamps.append(now)
    row.value_json = {"t": stamps}


async def clear(db: AsyncSession, kind: str, raw: str) -> None:
    row, _stamps = await _load(db, _key(kind, raw or "unknown"))
    row.value_json = {"t": []}


async def locked(db: AsyncSession, email: str) -> bool:
    return await too_many(db, "lock", (email or "").lower(), LOCK_AFTER, LOCK_SECONDS)


async def record_failure(db: AsyncSession, email: str) -> None:
    await hit(db, "lock", (email or "").lower(), LOCK_SECONDS)


async def clear_failures(db: AsyncSession, email: str) -> None:
    await clear(db, "lock", (email or "").lower())
