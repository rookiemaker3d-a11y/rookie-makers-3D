import asyncio
import copy
import importlib.util
import json
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

os.environ.setdefault("SECRET_KEY", "clave-solo-para-pruebas-0123456789abcdef")

ROOT = Path(__file__).resolve().parents[2]
TEMPORAL = "Temporal-12345"
NUEVA = "Clave-Nueva-2026"


@pytest.fixture
def entorno(tmp_path, monkeypatch):
    monkeypatch.setenv("CAJAS_VENTA_DATA_DIR", str(tmp_path))
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.clientes_cajas_routes import router
    from app.auth import get_current_user

    spec = importlib.util.spec_from_file_location("cajas_venta_prueba", ROOT / "cajas-venta" / "servidor.py")
    venta = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(venta)
    venta.DATA_DIR = tmp_path
    venta.STORE = tmp_path / "tienda.json"
    venta.TRANSFER_FILE = tmp_path / "transferencia.json"
    monkeypatch.delenv("CAJAS_VENTA_TOTP_KEY", raising=False)
    venta.CLAVE_FILE = tmp_path / "llave" / "totp.key"

    data = venta.default_store()
    data["perfiles"] = [{
        "id": "existente",
        "nombre": "Cliente existente",
        "correo": "existente@example.com",
        "salt": "sal-prueba",
        "clave_hash": venta.hash_secret("clave-existente", "sal-prueba"),
        "creado": "2026-01-01T00:00:00+00:00",
    }]
    data["sesiones"] = {"dueno-prueba": venta.sesion_nueva("dueno")}
    venta.save_store(data)

    class Silencioso(venta.Handler):
        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Silencioso)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    app = FastAPI()
    app.include_router(router, prefix="/api")
    actor = {"user": SimpleNamespace(id=1, role="administrador", nombre="Admin de prueba", email="admin@example.com")}

    async def current():
        return actor["user"]

    app.dependency_overrides[get_current_user] = current

    def caja(method, path, body=None, token=None):
        venta._intentos.clear()
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        req = Request(
            f"http://127.0.0.1:{server.server_port}{path}",
            data=json.dumps(body).encode() if body is not None else None,
            headers=headers,
            method=method,
        )
        try:
            with urlopen(req) as r:
                return r.status, json.loads(r.read())
        except HTTPError as e:
            return e.code, json.loads(e.read())

    try:
        with TestClient(app) as client:
            yield SimpleNamespace(
                client=client, actor=actor, caja=caja, venta=venta, monkeypatch=monkeypatch,
                path=tmp_path / "tienda.json",
                leer=lambda: json.loads((tmp_path / "tienda.json").read_text(encoding="utf-8")),
            )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def crear(e, correo="cliente@example.com", clave=TEMPORAL, usos=0):
    r = e.client.post("/api/clientes-cajas", json={"nombre": "Cliente", "correo": correo, "clave": clave})
    assert r.status_code == 201, r.text
    if usos:
        assert e.client.post(f"/api/clientes-cajas/{r.json()['id']}/usos", json={"cambio": usos}).status_code == 200
    return r.json()["id"]


def entrar(e, correo="cliente@example.com", clave=TEMPORAL):
    code, data = e.caja("POST", "/api/perfil/entrar", {"correo": correo, "clave": clave})
    assert code == 200, data
    return data


def codigo(e, secreto, delta=0):
    return e.venta.codigo_totp(secreto, int(time.time()) // 30 + delta)


def primer_acceso(e, correo="cliente@example.com", temporal=TEMPORAL, nueva=NUEVA):
    login = entrar(e, correo, temporal)
    assert login["primer_acceso"] is True
    code, datos = e.caja("GET", "/api/perfil/primer-acceso", token=login["token"])
    assert code == 200, datos
    code, data = e.caja("POST", "/api/perfil/primer-acceso", {
        "clave_nueva": nueva, "codigo": codigo(e, datos["clave_manual"]),
    }, login["token"])
    assert code == 200, data
    return data["token"]


def disenar(e, token):
    code, d = e.caja("POST", "/api/disenos", {"titulo": "Secreto del cliente"}, token)
    assert code == 200, d
    return d["id"]


def exportar(e, token, diseno, huella="a" * 64, acepta=True):
    return e.caja("POST", f"/api/disenos/{diseno}/exportar", {"huella": huella, "acepta_uso": acepta}, token)


def test_solo_administrador(entorno):
    e = entorno
    antes = e.path.read_bytes()
    rutas = [
        ("GET", "/api/clientes-cajas", None),
        ("POST", "/api/clientes-cajas", {"nombre": "X", "correo": "x@example.com", "clave": "123456"}),
        ("PATCH", "/api/clientes-cajas/existente", {"nombre": "X", "correo": "x@example.com"}),
        ("POST", "/api/clientes-cajas/existente/contrasena", {"clave": "123456"}),
        ("PATCH", "/api/clientes-cajas/existente/activo", {"activo": False}),
        ("POST", "/api/clientes-cajas/existente/usos", {"cambio": 5}),
        ("POST", "/api/clientes-cajas/existente/disenos/d/recibido", None),
    ]
    for user, esperado in [
        (None, 401),
        (SimpleNamespace(role="vendedor"), 403),
        (SimpleNamespace(role="cliente"), 403),
    ]:
        e.actor["user"] = user
        for method, path, body in rutas:
            assert e.client.request(method, path, json=body).status_code == esperado
    assert e.path.read_bytes() == antes
    assert e.caja("POST", "/api/perfil/crear", {
        "nombre": "X", "correo": "x@example.com", "clave": "123456",
    })[0] == 403
    code, login = e.caja("POST", "/api/perfil/entrar", {
        "correo": "existente@example.com", "clave": "clave-existente",
    })
    assert code == 200
    assert e.caja("POST", "/api/dueno/perfiles", {
        "nombre": "X", "correo": "x@example.com", "clave": "123456",
    }, login["token"])[0] == 403
    assert len(e.leer()["perfiles"]) == 1


def test_administrar_mismas_cuentas(entorno):
    e = entorno
    c = e.client
    antes = e.path.read_bytes()
    original = copy.deepcopy(e.leer()["perfiles"][0])
    r = c.get("/api/clientes-cajas")
    assert r.status_code == 200
    assert r.json()[0]["activo"] is True
    assert "clave_hash" not in r.text and "salt" not in r.text
    assert e.path.read_bytes() == antes

    r = c.post("/api/clientes-cajas", json={
        "nombre": "Cliente nuevo", "correo": "Nuevo@Example.com", "clave": "clave-nueva",
    })
    assert r.status_code == 201
    cid = r.json()["id"]
    assert "clave_hash" not in r.text
    assert e.leer()["perfiles"][0] == original
    assert c.post("/api/clientes-cajas", json={
        "nombre": "Otro", "correo": "nuevo@example.com", "clave": "clave-nueva",
    }).status_code == 409
    assert c.post("/api/clientes-cajas", json={
        "nombre": "Otro", "correo": "otro@example.com", "clave": "123",
    }).status_code == 400

    token = primer_acceso(e, "nuevo@example.com", "clave-nueva")
    code, diseno = e.caja("POST", "/api/disenos", {"titulo": "Caja de prueba"}, token)
    assert code == 200

    r = c.patch(f"/api/clientes-cajas/{cid}", json={"nombre": "Nombre editado", "correo": "nuevo@example.com"})
    assert r.status_code == 200
    assert r.json()["nombre"] == "Nombre editado"
    r = c.patch(f"/api/clientes-cajas/{cid}", json={"nombre": "Nombre editado", "correo": "editado@example.com"})
    assert r.status_code == 200

    assert c.post(f"/api/clientes-cajas/{cid}/contrasena", json={"clave": "otra-clave"}).status_code == 200
    assert e.caja("GET", "/api/yo", token=token)[0] == 401
    assert e.caja("POST", "/api/perfil/entrar", {
        "correo": "editado@example.com", "clave": "clave-nueva",
    })[0] == 401
    token = primer_acceso(e, "editado@example.com", "otra-clave")

    assert c.patch(f"/api/clientes-cajas/{cid}/activo", json={"activo": False}).status_code == 200
    assert e.caja("GET", "/api/yo", token=token)[0] == 401
    assert e.caja("POST", "/api/perfil/entrar", {
        "correo": "editado@example.com", "clave": NUEVA,
    })[0] == 403
    assert c.patch(f"/api/clientes-cajas/{cid}/activo", json={"activo": True}).status_code == 200
    code, login = e.caja("POST", "/api/perfil/entrar", {"correo": "editado@example.com", "clave": NUEVA})
    assert code == 200 and "primer_acceso" not in login

    final = e.leer()
    assert final["perfiles"][0] == original
    assert "dueno-prueba" in final["sesiones"]
    assert len(final["disenos"]) == 1


def test_bloqueo_entre_procesos(entorno):
    from app.api import clientes_cajas_routes

    script = """
import importlib.util, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("venta", sys.argv[1])
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
v.DATA_DIR = Path(sys.argv[2])
v.STORE = v.DATA_DIR / "tienda.json"
print("listo", flush=True)
with v.bloqueo_tienda():
    d = v.load_store()
    d["prueba_concurrente"] = True
    v.save_store(d)
"""
    with clientes_cajas_routes._store(write=True) as data:
        p = subprocess.Popen(
            [sys.executable, "-c", script, str(ROOT / "cajas-venta" / "servidor.py"), str(entorno.path.parent)],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        assert p.stdout.readline().strip() == "listo"
        with pytest.raises(subprocess.TimeoutExpired):
            p.wait(timeout=0.4)
        data["prueba_erp"] = True
    out, err = p.communicate(timeout=15)
    assert p.returncode == 0, err
    final = entorno.leer()
    assert final["prueba_erp"] and final["prueba_concurrente"]


def test_primer_acceso_completo(entorno):
    import pyotp

    e = entorno
    cid = crear(e)
    login = entrar(e)
    token = login["token"]

    # Con el primer acceso pendiente, el servidor no deja usar nada más.
    for method, path, body in [
        ("GET", "/api/yo", None),
        ("POST", "/api/salir", {}),
        ("POST", "/api/disenos", {"titulo": "X"}),
        ("GET", "/api/disenos/x", None),
        ("POST", "/api/disenos/x/exportar", {"huella": "a" * 64, "acepta_uso": True}),
        ("POST", "/api/disenos/x/oferta", {}),
        ("POST", "/api/disenos/x/pago", {}),
        ("GET", "/api/dueno/estado", None),
        ("GET", "/api/dueno/panel", None),
        ("POST", "/api/dueno/perfiles", {"nombre": "X", "correo": "x@example.com", "clave": TEMPORAL}),
        ("POST", "/api/dueno/pin-inicial", {"pin": "123456"}),
    ]:
        assert e.caja(method, path, body, token)[0] == 403, path

    code, datos = e.caja("GET", "/api/perfil/primer-acceso", token=token)
    assert code == 200
    secreto = datos["clave_manual"]
    # Es un TOTP estándar: el mismo código que calcula cualquier autenticador.
    assert pyotp.parse_uri(datos["otpauth"]).secret == secreto
    assert pyotp.TOTP(secreto).at(1_700_000_000) == e.venta.codigo_totp(secreto, 1_700_000_000 // 30)
    # Recargar la página conserva el código que ya escaneó.
    assert e.caja("GET", "/api/perfil/primer-acceso", token=token)[1]["clave_manual"] == secreto

    guardado = e.path.read_text(encoding="utf-8")
    assert secreto not in guardado and TEMPORAL not in guardado
    assert e.leer()["perfiles"][1]["totp_secreto"].startswith("enc:")
    lista = e.client.get("/api/clientes-cajas")
    assert "totp" not in lista.text and secreto not in lista.text
    assert lista.json()[1]["primer_acceso_pendiente"] is True

    def completar(clave, cod):
        return e.caja("POST", "/api/perfil/primer-acceso", {"clave_nueva": clave, "codigo": cod}, token)

    from app.auth import validate_password

    bueno = codigo(e, secreto)
    for mala in ("Corta-1", "sin-mayuscula-123", "SIN-MINUSCULA-123", "Sin-Numero-Ninguno", "SinSimbolo12345", ""):
        valida, mensaje = validate_password(mala)
        assert not valida
        code, data = completar(mala, bueno)
        assert (code, data["error"].rstrip(".")) == (400, mensaje)
    code, data = completar(TEMPORAL, bueno)
    assert code == 400 and "distinta" in data["error"]
    assert completar(NUEVA, "12345")[0] == 400
    assert e.leer()["perfiles"][1]["primer_acceso"] is True

    code, data = completar(NUEVA, codigo(e, secreto))
    assert code == 200
    assert e.caja("GET", "/api/yo", token=data["token"])[0] == 200
    # La sesión corta ya no sirve y el paso no se repite.
    assert completar("Otra-Clave-2026", codigo(e, secreto, 1))[0] == 401
    assert e.caja("GET", "/api/perfil/primer-acceso", token=data["token"])[0] == 401
    normal = entrar(e, clave=NUEVA)
    assert "primer_acceso" not in normal
    assert e.caja("GET", "/api/yo", token=normal["token"])[0] == 200
    assert e.caja("POST", "/api/perfil/entrar", {"correo": "cliente@example.com", "clave": TEMPORAL})[0] == 401

    # Contraseña nueva del administrador: se cierran las sesiones y se repite el paso con otro secreto.
    assert e.client.post(f"/api/clientes-cajas/{cid}/contrasena", json={"clave": "Reinicio-98765"}).status_code == 200
    assert e.caja("GET", "/api/yo", token=normal["token"])[0] == 401
    otra = entrar(e, clave="Reinicio-98765")
    assert otra["primer_acceso"] is True
    assert e.caja("GET", "/api/perfil/primer-acceso", token=otra["token"])[1]["clave_manual"] != secreto
    # Un segundo reinicio también cierra el primer acceso a medias, y desactivar igual.
    assert e.client.post(f"/api/clientes-cajas/{cid}/contrasena", json={"clave": "Reinicio-55555"}).status_code == 200
    assert e.caja("GET", "/api/perfil/primer-acceso", token=otra["token"])[0] == 401
    otra = entrar(e, clave="Reinicio-55555")
    assert e.client.patch(f"/api/clientes-cajas/{cid}/activo", json={"activo": False}).status_code == 200
    assert e.caja("GET", "/api/perfil/primer-acceso", token=otra["token"])[0] == 401


def test_primer_acceso_desde_pagina_del_dueno(entorno):
    e = entorno
    assert e.caja("POST", "/api/dueno/perfiles", {
        "nombre": "Cliente", "correo": "cliente@example.com", "clave": TEMPORAL,
    }, "dueno-prueba")[0] == 201
    assert e.caja("GET", "/api/yo", token=primer_acceso(e))[0] == 200


def test_cuentas_anteriores_entran_igual(entorno):
    e = entorno
    original = copy.deepcopy(e.leer()["perfiles"][0])
    login = entrar(e, "existente@example.com", "clave-existente")
    assert "primer_acceso" not in login
    code, yo = e.caja("GET", "/api/yo", token=login["token"])
    assert code == 200
    assert yo["usos"] == {"dados": 0, "gastados": 0, "restantes": 0}
    assert e.leer()["perfiles"][0] == original


def test_codigo_no_se_repite_y_se_bloquea(entorno):
    e = entorno
    crear(e)
    token = entrar(e)["token"]
    secreto = e.caja("GET", "/api/perfil/primer-acceso", token=token)[1]["clave_manual"]
    paso = int(time.time()) // 30
    assert e.venta.paso_valido(secreto, e.venta.codigo_totp(secreto, paso), 0) == paso
    assert e.venta.paso_valido(secreto, e.venta.codigo_totp(secreto, paso), paso) is None
    assert e.venta.paso_valido(secreto, e.venta.codigo_totp(secreto, paso - 1), paso) is None
    assert e.venta.paso_valido(secreto, e.venta.codigo_totp(secreto, paso - 5), 0) is None

    validos = {codigo(e, secreto, d) for d in range(-2, 4)}
    malo = next(f"{n:06d}" for n in range(10) if f"{n:06d}" not in validos)

    def intento(tok, cod):
        return e.caja("POST", "/api/perfil/primer-acceso", {"clave_nueva": NUEVA, "codigo": cod}, tok)[0]

    assert [intento(token, malo) for _ in range(5)] == [400, 400, 400, 400, 429]
    # El bloqueo es de la cuenta: ni el código correcto ni otra sesión lo saltan.
    assert intento(token, codigo(e, secreto)) == 429
    assert intento(entrar(e)["token"], codigo(e, secreto)) == 429
    data = e.leer()
    data["perfiles"][1]["totp_bloqueado_hasta"] = time.time() - 1
    e.venta.save_store(data)
    assert intento(token, codigo(e, secreto)) == 200


def test_primer_acceso_simultaneo(entorno):
    e = entorno
    crear(e)
    token = entrar(e)["token"]
    secreto = e.caja("GET", "/api/perfil/primer-acceso", token=token)[1]["clave_manual"]
    cod = codigo(e, secreto)
    with ThreadPoolExecutor(6) as pool:
        codes = list(pool.map(lambda i: e.caja("POST", "/api/perfil/primer-acceso", {
            "clave_nueva": f"{NUEVA}-{i}", "codigo": cod,
        }, token)[0], range(6)))
    assert sorted(codes) == [200, 401, 401, 401, 401, 401]


def test_dar_y_corregir_usos(entorno):
    e = entorno
    cid = crear(e)
    ruta = f"/api/clientes-cajas/{cid}/usos"

    def usos(cambio, **extra):
        return e.client.post(ruta, json={"cambio": cambio, **extra})

    for malo in (0, True, 1.5, "5", None, 10_001, -10_001):
        assert usos(malo).status_code == 400
    assert usos(-1).status_code == 409
    for n in (5, 10, 20, 7):
        assert usos(n).status_code == 200
    assert usos(-2).json()["usos"] == {"dados": 40, "gastados": 0, "restantes": 40}
    assert usos(-41).status_code == 409
    # El mismo clic repetido por la red suma una sola vez.
    assert usos(3, operacion="operacion-1").json()["usos"]["restantes"] == 43
    r = usos(3, operacion="operacion-1").json()
    assert r["usos"]["restantes"] == 43
    assert [h["cambio"] for h in r["historial"]] == [3, -2, 7, 20, 10, 5]
    assert r["historial"][0]["por"] == "Admin de prueba"
    assert r["historial"][0]["fecha"] and r["historial"][0]["restantes"] == 43

    with ThreadPoolExecutor(8) as pool:
        assert set(pool.map(lambda _: usos(1).status_code, range(8))) == {200}
    assert usos(-51).json()["usos"]["restantes"] == 0


def test_el_erp_no_muestra_disenos(entorno):
    e = entorno
    cid = crear(e, usos=2)
    diseno = disenar(e, primer_acceso(e))
    respuestas = [
        e.client.get("/api/clientes-cajas"),
        e.client.post(f"/api/clientes-cajas/{cid}/usos", json={"cambio": 1}),
        e.client.patch(f"/api/clientes-cajas/{cid}", json={"nombre": "Cliente", "correo": "cliente@example.com"}),
        e.client.patch(f"/api/clientes-cajas/{cid}/activo", json={"activo": True}),
    ]
    for r in respuestas:
        assert r.status_code == 200
        assert "Secreto del cliente" not in r.text and diseno not in r.text and "disenos" not in r.text
    assert len(e.leer()["disenos"]) == 1


def test_exportar_gasta_un_uso_por_version(entorno):
    e = entorno
    crear(e, usos=2)
    token = primer_acceso(e)
    d = disenar(e, token)

    code, r = exportar(e, token, d, acepta=False)
    assert code == 200 and r["autorizado"] is False and r["requiere_confirmacion"] is True
    assert r["usos"] == {"dados": 2, "gastados": 0, "restantes": 2}
    assert exportar(e, token, d)[1]["usos"]["restantes"] == 1
    for acepta in (True, False):
        r = exportar(e, token, d, acepta=acepta)[1]
        assert r["autorizado"] is True and r["gastado"] is False and r["usos"]["restantes"] == 1
    assert exportar(e, token, d, "b" * 64)[1]["usos"]["restantes"] == 0

    code, r = exportar(e, token, d, "c" * 64)
    assert code == 403 and r["codigo"] == "SIN_USOS" and "Contacta a Rookie Makers 3D" in r["error"]
    # Sin usos sigue entrando, viendo y editando, y repite lo que ya descargó.
    assert e.caja("GET", "/api/yo", token=token)[0] == 200
    assert e.caja("GET", f"/api/disenos/{d}", token=token)[0] == 200
    assert disenar(e, token)
    assert exportar(e, token, d, "a" * 64)[1]["autorizado"] is True

    for mala in (None, "", "a" * 63, "Z" * 64, 5, ["a" * 64]):
        assert exportar(e, token, d, mala)[0] == 400
    assert exportar(e, token, "no-existe")[0] in (403, 404)
    assert e.leer()["perfiles"][1]["usos_gastados"] == 2

    # Ni el diseño ni la versión de un cliente sirven para otro.
    crear(e, "otro@example.com")
    otro = primer_acceso(e, "otro@example.com")
    assert exportar(e, otro, d)[0] in (403, 404)
    assert exportar(e, otro, disenar(e, otro))[0] == 403


def test_exportaciones_simultaneas_con_un_uso(entorno):
    e = entorno
    crear(e, usos=1)
    token = primer_acceso(e)
    d = disenar(e, token)
    with ThreadPoolExecutor(12) as pool:
        r = list(pool.map(lambda i: exportar(e, token, d, f"{i:064x}"), range(12)))
    assert sorted(code for code, _ in r) == [200] + [403] * 11
    assert e.leer()["perfiles"][1]["usos_gastados"] == 1

    crear(e, "otro@example.com", usos=1)
    token = primer_acceso(e, "otro@example.com")
    d = disenar(e, token)
    with ThreadPoolExecutor(12) as pool:
        r = list(pool.map(lambda _: exportar(e, token, d), range(12)))
    assert {code for code, _ in r} == {200}
    assert sum(data["gastado"] for _, data in r) == 1
    assert e.leer()["perfiles"][2]["usos_gastados"] == 1


def test_si_no_se_guarda_no_se_autoriza(entorno):
    e = entorno
    crear(e, usos=1)
    token = primer_acceso(e)
    d = disenar(e, token)

    def falla(_data):
        raise OSError("disco lleno")

    with e.monkeypatch.context() as m:
        m.setattr(e.venta, "save_store", falla)
        try:
            code, _ = exportar(e, token, d)
        except OSError:
            code = 500
        assert code >= 500
    assert exportar(e, token, d, acepta=False)[1]["usos"]["restantes"] == 1


def test_pagos_apagados(entorno):
    e = entorno
    cid = crear(e)
    token = primer_acceso(e)
    d = disenar(e, token)
    yo = e.caja("GET", "/api/yo", token=token)[1]
    texto = json.dumps([yo, e.caja("GET", f"/api/disenos/{d}", token=token)[1]])
    for palabra in ("precio", "oferta", "transferencia", "clabe"):
        assert palabra not in texto

    for method, path, body, tok in [
        ("POST", f"/api/disenos/{d}/pago", {}, token),
        ("POST", f"/api/disenos/{d}/oferta", {"codigo": "X"}, token),
        ("POST", f"/api/dueno/pagos/{d}/recibido", {}, "dueno-prueba"),
        ("POST", "/api/dueno/ofertas", {"codigo": "X", "precio": 0}, "dueno-prueba"),
        ("PUT", "/api/dueno/transferencia", {"banco": "X"}, "dueno-prueba"),
    ]:
        assert e.caja(method, path, body, tok)[0] == 410, path
        assert e.caja(method, path + "/", body, tok)[0] in (404, 410), path
    assert e.client.post(f"/api/clientes-cajas/{cid}/disenos/{d}/recibido").status_code == 410
    assert e.leer()["disenos"][0]["estado"] == "sin_pagar"
    assert exportar(e, token, d)[0] == 403


def test_diseno_pagado_antes_conserva_su_descarga(entorno):
    e = entorno
    crear(e)
    token = primer_acceso(e)
    d = disenar(e, token)
    data = e.leer()
    data["disenos"][0]["estado"] = "pagado"
    e.venta.save_store(data)

    r = exportar(e, token, d, acepta=False)[1]
    assert r["incluido"] is True and r["autorizado"] is False
    assert exportar(e, token, d)[1]["autorizado"] is True
    assert exportar(e, token, d)[1]["autorizado"] is True
    assert exportar(e, token, d, "b" * 64)[0] == 403
    assert e.leer()["disenos"][0]["estado"] == "pagado"
    assert not e.leer()["perfiles"][1].get("usos_gastados")


@pytest.fixture
def erp(tmp_path):
    """La aplicación completa del ERP contra una base temporal, sin arrancar tareas programadas."""
    from fastapi.testclient import TestClient
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.auth import create_access_token, get_password_hash
    from app.database import Base, get_db
    from app.main import app
    from app.models import User

    engine = create_async_engine(f"sqlite+aiosqlite:///{(tmp_path / 'erp.db').as_posix()}", poolclass=NullPool)
    sesiones = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def preparar():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sesiones() as db:
            users = [
                User(email=f"{rol}@example.com", password_hash=get_password_hash("Clave-del-ERP-1"), role=rol, is_active=True)
                for rol in ("administrador", "vendedor")
            ]
            db.add_all(users)
            await db.commit()
            return {u.role: create_access_token({"sub": str(u.id)}) for u in users}

    tokens = asyncio.run(preparar())

    async def db_prueba():
        async with sesiones() as db:
            yield db

    app.dependency_overrides[get_db] = db_prueba
    try:
        yield SimpleNamespace(client=TestClient(app, raise_server_exceptions=False), app=app, tokens=tokens)
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_cliente_de_cajas_no_entra_al_erp(entorno, erp):
    from fastapi.routing import APIRoute
    from app.auth import get_current_user, require_user

    e = entorno
    crear(e)
    pendiente = entrar(e)["token"]
    assert erp.client.post("/api/auth/login", json={"email": "cliente@example.com", "password": TEMPORAL}).status_code == 401
    normal = primer_acceso(e)
    assert erp.client.post("/api/auth/login", json={"email": "cliente@example.com", "password": NUEVA}).status_code == 401
    assert erp.client.post("/api/auth/login", json={
        "email": "existente@example.com", "password": "clave-existente",
    }).status_code == 401

    def usa(dep, call):
        return dep.call is call or any(usa(d, call) for d in dep.dependencies)

    protegidas = opcionales = 0
    for route in erp.app.routes:
        if not isinstance(route, APIRoute) or not usa(route.dependant, get_current_user):
            continue
        path = route.path
        for param in route.param_convertors:
            path = path.replace("{" + param + "}", "1").replace("{" + param + ":path}", "1")
        for method in route.methods - {"HEAD", "OPTIONS"}:
            if usa(route.dependant, require_user):
                protegidas += 1
                for token in (pendiente, normal):
                    for headers in (
                        {"Authorization": "Bearer " + token},
                        {"Cookie": f"rookie_session={token}"},
                    ):
                        r = erp.client.request(method, path, headers=headers)
                        assert r.status_code == 401, (method, path, r.status_code)
            else:
                opcionales += 1
                anonimo = erp.client.request(method, path)
                r = erp.client.request(method, path, headers={"Authorization": "Bearer " + normal})
                assert (r.status_code, r.text) == (anonimo.status_code, anonimo.text), (method, path)
    print("rutas del ERP comprobadas:", protegidas, "con sesión obligatoria y", opcionales, "opcional")
    assert protegidas > 50


def test_sesion_del_erp_no_abre_cajas_ni_un_vendedor_administra_clientes(entorno, erp):
    e = entorno
    for token in erp.tokens.values():
        for method, path, body in [
            ("GET", "/api/yo", None),
            ("POST", "/api/disenos", {"titulo": "X"}),
            ("GET", "/api/perfil/primer-acceso", None),
            ("GET", "/api/dueno/panel", None),
        ]:
            assert e.caja(method, path, body, token)[0] in (401, 403), path
    antes = e.path.read_bytes()
    vendedor = {"Authorization": "Bearer " + erp.tokens["vendedor"]}
    for method, path, body in [
        ("GET", "/api/clientes-cajas", None),
        ("POST", "/api/clientes-cajas", {"nombre": "X", "correo": "x@example.com", "clave": TEMPORAL}),
        ("POST", "/api/clientes-cajas/existente/usos", {"cambio": 5}),
        ("POST", "/api/clientes-cajas/existente/contrasena", {"clave": TEMPORAL}),
    ]:
        assert erp.client.request(method, path, json=body, headers=vendedor).status_code == 403
    assert e.path.read_bytes() == antes
    admin = {"Authorization": "Bearer " + erp.tokens["administrador"]}
    r = erp.client.post("/api/clientes-cajas/existente/usos", json={"cambio": 5}, headers=admin)
    assert r.status_code == 200 and r.json()["historial"][0]["por"] == "administrador@example.com"
