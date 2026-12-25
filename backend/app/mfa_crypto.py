"""Cifra el secreto MFA en reposo. Un valor antiguo en claro se sigue leyendo."""
from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings

_PREFIX = "enc:"


def _fernet() -> Fernet:
    digest = hashlib.sha256(get_settings().secret_key.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def seal_mfa_secret(secret: str | None) -> str | None:
    value = (secret or "").strip()
    if not value:
        return None
    if value.startswith(_PREFIX):
        return value
    token = _fernet().encrypt(value.encode("utf-8")).decode("utf-8")
    return _PREFIX + token


def open_mfa_secret(stored: str | None) -> str | None:
    value = (stored or "").strip()
    if not value:
        return None
    if not value.startswith(_PREFIX):
        return value
    try:
        return _fernet().decrypt(value[len(_PREFIX):].encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError):
        return None
