from datetime import datetime, timedelta, timezone

from app.services.alarmas_proceso import (
    asegurar_etapa,
    evaluar_orden,
    marcar_cambio_etapa,
    paso_texto,
    perfil_default,
)


def _orden(**detalles):
    creado = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
    return {
        "id": 7,
        "vendedor": "ana",
        "descripcion": "Figura",
        "created_at": creado,
        "detalles": {"folio": "F-7", "cliente_nombre": "Luis", **detalles},
    }


def test_sin_revision_y_paso():
    ahora = datetime(2026, 12, 22, 14, 0, tzinfo=timezone.utc)
    orden = _orden(estado="espera", etapa_cambiada_at="2026-12-20T12:00:00+00:00")
    tipos = {a["tipo"] for a in evaluar_orden(orden, perfil_default(), ahora)}
    assert "sin_revision" in tipos
    assert "paso" in tipos
    assert "no_terminada" not in tipos
    assert "Cotización en espera" in paso_texto(orden["detalles"])


def test_no_terminada_despues_del_limite():
    ahora = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)
    orden = _orden(estado="en_produccion", etapa_cambiada_at="2026-12-23T12:00:00+00:00")
    tipos = {a["tipo"] for a in evaluar_orden(orden, perfil_default(), ahora)}
    assert "no_terminada" in tipos
    assert "sin_revision" not in tipos


def test_entregada_no_alarma():
    ahora = datetime(2026, 12, 30, tzinfo=timezone.utc)
    orden = _orden(estado="entregado")
    assert evaluar_orden(orden, perfil_default(), ahora) == []


def test_cliente_cotizado_en_espera():
    ahora = datetime(2026, 12, 20, 13, 0, tzinfo=timezone.utc)
    orden = _orden(estado="espera", estado_cotizacion_vendedor="cotizado")
    tipos = {a["tipo"] for a in evaluar_orden(orden, perfil_default(), ahora)}
    assert tipos == {"cliente_respuesta"}


def test_perfil_apagado():
    ahora = datetime(2026, 12, 30, tzinfo=timezone.utc)
    cfg = perfil_default()
    cfg["activas"] = False
    assert evaluar_orden(_orden(estado="espera"), cfg, ahora) == []


def test_cambio_de_paso_guarda_hora():
    anterior = {"estado": "espera", "paso_actual": 5}
    nuevo = marcar_cambio_etapa(anterior, {"estado": "aprobado"})
    assert nuevo["etapa_cambiada_at"]
    assert nuevo["estado"] == "aprobado"


def test_rellena_hora_faltante():
    creado = datetime(2026, 12, 1, tzinfo=timezone.utc)
    detalles, cambio = asegurar_etapa({"estado": "espera"}, creado)
    assert cambio
    assert detalles["etapa_cambiada_at"].startswith("2026-12-01")
    otra, cambio2 = asegurar_etapa(detalles, creado)
    assert not cambio2
    assert otra["etapa_cambiada_at"] == detalles["etapa_cambiada_at"]


def test_horas_personalizadas():
    ahora = datetime(2026, 12, 20, 15, 0, tzinfo=timezone.utc)
    cfg = perfil_default()
    cfg["horas_sin_revision"] = 2
    orden = _orden(estado="espera", etapa_cambiada_at=(ahora - timedelta(hours=3)).isoformat())
    tipos = {a["tipo"] for a in evaluar_orden(orden, cfg, ahora)}
    assert "sin_revision" in tipos
