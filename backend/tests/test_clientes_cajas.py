import copy
import importlib.util
import json
import subprocess
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

ROOT = Path(__file__).resolve().parents[2]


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
    actor = {"user": SimpleNamespace(role="administrador")}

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
                client=client, actor=actor, caja=caja, venta=venta,
                path=tmp_path / "tienda.json",
                leer=lambda: json.loads((tmp_path / "tienda.json").read_text(encoding="utf-8")),
            )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_solo_administrador(entorno):
    e = entorno
    antes = e.path.read_bytes()
    rutas = [
        ("GET", "/api/clientes-cajas", None),
        ("POST", "/api/clientes-cajas", {"nombre": "X", "correo": "x@example.com", "clave": "123456"}),
        ("PATCH", "/api/clientes-cajas/existente", {"nombre": "X", "correo": "x@example.com"}),
        ("POST", "/api/clientes-cajas/existente/contrasena", {"clave": "123456"}),
        ("PATCH", "/api/clientes-cajas/existente/activo", {"activo": False}),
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

    code, login = e.caja("POST", "/api/perfil/entrar", {
        "correo": "nuevo@example.com", "clave": "clave-nueva",
    })
    assert code == 200
    token = login["token"]
    code, diseno = e.caja("POST", "/api/disenos", {"titulo": "Caja de prueba"}, token)
    assert code == 200
    assert e.caja("POST", f"/api/disenos/{diseno['id']}/pago", {}, token)[0] == 200

    r = c.patch(f"/api/clientes-cajas/{cid}", json={"nombre": "Nombre editado", "correo": "nuevo@example.com"})
    assert r.status_code == 200
    assert r.json()["nombre"] == "Nombre editado"
    r = c.patch(f"/api/clientes-cajas/{cid}", json={"nombre": "Nombre editado", "correo": "editado@example.com"})
    assert r.status_code == 200

    ruta_pago = f"/api/clientes-cajas/{cid}/disenos/{diseno['id']}/recibido"
    assert c.post(f"/api/clientes-cajas/existente/disenos/{diseno['id']}/recibido").status_code == 404
    assert c.post(ruta_pago).json()["disenos"][0]["estado"] == "pagado"

    assert c.post(f"/api/clientes-cajas/{cid}/contrasena", json={"clave": "otra-clave"}).status_code == 200
    assert e.caja("GET", "/api/yo", token=token)[0] == 401
    assert e.caja("POST", "/api/perfil/entrar", {
        "correo": "editado@example.com", "clave": "clave-nueva",
    })[0] == 401
    code, login = e.caja("POST", "/api/perfil/entrar", {
        "correo": "editado@example.com", "clave": "otra-clave",
    })
    assert code == 200

    assert c.patch(f"/api/clientes-cajas/{cid}/activo", json={"activo": False}).status_code == 200
    assert e.caja("GET", "/api/yo", token=login["token"])[0] == 401
    assert e.caja("POST", "/api/perfil/entrar", {
        "correo": "editado@example.com", "clave": "otra-clave",
    })[0] == 403
    assert c.patch(f"/api/clientes-cajas/{cid}/activo", json={"activo": True}).status_code == 200
    assert e.caja("POST", "/api/perfil/entrar", {
        "correo": "editado@example.com", "clave": "otra-clave",
    })[0] == 200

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
