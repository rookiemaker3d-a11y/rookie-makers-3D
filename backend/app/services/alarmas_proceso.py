"""Alarmas del proceso de figuras: reglas puras, sin base de datos."""
from __future__ import annotations

from datetime import datetime, timezone

PERFILES = ("administrador", "vendedor", "vendedor_ventas")
TIPOS = ("sin_revision", "no_terminada", "paso", "cliente_respuesta")

ETIQUETA_PERFIL = {
    "administrador": "Administrador",
    "vendedor": "Diseñador",
    "vendedor_ventas": "Vendedor de ventas",
}

ETIQUETA_TIPO = {
    "sin_revision": "Sin revisión",
    "no_terminada": "No terminada",
    "paso": "Paso donde se quedó",
    "cliente_respuesta": "Cliente necesita respuesta",
}

PASO_LABEL = {
    "borrador": "Borrador",
    "espera": "Cotización en espera",
    "pendiente": "Pendiente",
    "aprobado": "Aprobado",
    "en_produccion": "En producción",
    "post_proceso": "Post proceso",
    "anexo_foto": "Anexo foto",
    "entregado": "Entregado",
}

SIN_REVISION = {"borrador", "espera", "pendiente", ""}


def ahora_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def perfil_default() -> dict:
    return {
        "activas": True,
        "horas_sin_revision": 24,
        "horas_no_terminada": 72,
        "recibe": {tipo: True for tipo in TIPOS},
    }


def config_default() -> dict:
    return {
        "perfiles": {rol: perfil_default() for rol in PERFILES},
        "updated_at": None,
    }


def _horas(valor, default: int) -> int:
    try:
        n = int(valor)
    except (TypeError, ValueError):
        return default
    return max(1, min(720, n))


def normalizar_perfil(raw) -> dict:
    base = perfil_default()
    if not isinstance(raw, dict):
        return base
    recibe_in = raw.get("recibe") if isinstance(raw.get("recibe"), dict) else {}
    return {
        "activas": bool(raw.get("activas", True)),
        "horas_sin_revision": _horas(raw.get("horas_sin_revision"), 24),
        "horas_no_terminada": _horas(raw.get("horas_no_terminada"), 72),
        "recibe": {tipo: bool(recibe_in.get(tipo, True)) for tipo in TIPOS},
    }


def normalizar_config(raw) -> dict:
    data = raw if isinstance(raw, dict) else {}
    perfiles_in = data.get("perfiles") if isinstance(data.get("perfiles"), dict) else {}
    return {
        "perfiles": {rol: normalizar_perfil(perfiles_in.get(rol)) for rol in PERFILES},
        "updated_at": data.get("updated_at"),
    }


def parse_dt(value) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        text = str(value).strip()
        if not text:
            return None
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def horas_entre(inicio, ahora: datetime) -> float:
    dt = parse_dt(inicio)
    if dt is None:
        return 0.0
    if ahora.tzinfo is None:
        ahora = ahora.replace(tzinfo=timezone.utc)
    return max(0.0, (ahora - dt).total_seconds() / 3600.0)


def estado_de(detalles: dict | None) -> str:
    d = detalles or {}
    if d.get("borrador") or (d.get("estado") or "") == "borrador":
        return "borrador"
    return (d.get("estado") or "espera").strip() or "espera"


def paso_texto(detalles: dict | None) -> str:
    d = detalles or {}
    estado = estado_de(d)
    if estado == "borrador":
        paso = d.get("paso_actual") or 1
        return f"Borrador, paso {paso} del asistente"
    return PASO_LABEL.get(estado, estado)


def asegurar_etapa(detalles: dict | None, created_at=None) -> tuple[dict, bool]:
    """Guarda la hora del paso actual si todavía no existe."""
    d = dict(detalles or {})
    if d.get("etapa_cambiada_at"):
        return d, False
    creado = parse_dt(created_at)
    d["etapa_cambiada_at"] = creado.isoformat() if creado else ahora_iso()
    return d, True


def marcar_cambio_etapa(anterior: dict | None, nuevo: dict | None) -> dict:
    prev = anterior or {}
    nxt = dict(nuevo or {})
    cambio = (
        estado_de(prev) != estado_de(nxt)
        or (prev.get("paso_actual") or None) != (nxt.get("paso_actual") or None)
    )
    if cambio or not nxt.get("etapa_cambiada_at"):
        if cambio or not prev.get("etapa_cambiada_at"):
            nxt["etapa_cambiada_at"] = ahora_iso() if cambio else (prev.get("etapa_cambiada_at") or ahora_iso())
        elif prev.get("etapa_cambiada_at") and not nxt.get("etapa_cambiada_at"):
            nxt["etapa_cambiada_at"] = prev.get("etapa_cambiada_at")
    if cambio and nxt.get("cliente_necesita_respuesta"):
        nxt["cliente_necesita_respuesta"] = False
    return nxt


def cliente_espera_respuesta(detalles: dict | None) -> bool:
    d = detalles or {}
    if d.get("cliente_necesita_respuesta"):
        return True
    if estado_de(d) == "borrador":
        return False
    estado = estado_de(d)
    if estado not in ("espera", "pendiente"):
        return False
    return (d.get("estado_cotizacion_vendedor") or "") == "cotizado"


def evaluar_orden(orden: dict, perfil: dict, ahora: datetime | None = None) -> list[dict]:
    cfg = normalizar_perfil(perfil)
    if not cfg["activas"]:
        return []
    ahora = ahora or datetime.now(timezone.utc)
    detalles = orden.get("detalles") or {}
    estado = estado_de(detalles)
    if estado == "entregado":
        return []
    recibe = cfg["recibe"]
    created = orden.get("created_at")
    etapa_at = detalles.get("etapa_cambiada_at") or created
    horas_vida = horas_entre(created, ahora)
    horas_paso = horas_entre(etapa_at, ahora)
    paso = paso_texto(detalles)
    folio = detalles.get("folio") or f"#{orden.get('id')}"
    cliente = detalles.get("cliente_nombre") or ""
    base = {
        "cotizacion_id": orden.get("id"),
        "folio": folio,
        "descripcion": orden.get("descripcion") or "",
        "cliente_nombre": cliente,
        "vendedor": orden.get("vendedor") or "",
        "estado": estado,
        "paso": paso,
        "etapa_cambiada_at": etapa_at if isinstance(etapa_at, str) else (parse_dt(etapa_at).isoformat() if parse_dt(etapa_at) else None),
        "created_at": created if isinstance(created, str) else (parse_dt(created).isoformat() if parse_dt(created) else None),
    }
    alarmas = []

    def add(tipo: str, horas: float, limite: int, mensaje: str):
        if not recibe.get(tipo):
            return
        alarmas.append({
            **base,
            "id": f"{orden.get('id')}:{tipo}",
            "tipo": tipo,
            "titulo": ETIQUETA_TIPO[tipo],
            "mensaje": mensaje,
            "horas": round(horas, 1),
            "limite_horas": limite,
        })

    if estado in SIN_REVISION and horas_vida >= cfg["horas_sin_revision"]:
        add(
            "sin_revision",
            horas_vida,
            cfg["horas_sin_revision"],
            f"{folio} lleva {round(horas_vida, 1)} h sin revisión. Se quedó en: {paso}.",
        )
    if horas_vida >= cfg["horas_no_terminada"]:
        add(
            "no_terminada",
            horas_vida,
            cfg["horas_no_terminada"],
            f"{folio} no está terminada. Lleva {round(horas_vida, 1)} h y sigue en: {paso}.",
        )
    if horas_paso >= cfg["horas_sin_revision"]:
        add(
            "paso",
            horas_paso,
            cfg["horas_sin_revision"],
            f"{folio} se quedó en {paso} desde hace {round(horas_paso, 1)} h.",
        )
    if cliente_espera_respuesta(detalles):
        add(
            "cliente_respuesta",
            horas_paso,
            0,
            f"{folio}: el cliente necesita respuesta. Paso actual: {paso}.",
        )
    return alarmas
