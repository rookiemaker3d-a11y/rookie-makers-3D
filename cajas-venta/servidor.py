"""Servidor local de la app de cajas para vender. Solo escucha en esta PC."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
STORE = DATA_DIR / "tienda.json"
TRANSFER_FILE = ROOT / "config-transferencia.json"
HOST = "127.0.0.1"
PORT = 8091
PRECIO_LISTA = 15
LOCK = threading.Lock()


@contextmanager
def bloqueo_tienda():
    """Coordina las escrituras con el ERP, que administra las mismas cuentas."""
    with LOCK:
        DATA_DIR.mkdir(exist_ok=True)
        with open(DATA_DIR / "tienda.lock", "a+b") as archivo:
            limite = time.time() + 10
            while True:
                try:
                    archivo.seek(0)
                    if os.name == "nt":
                        import msvcrt
                        msvcrt.locking(archivo.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        import fcntl
                        fcntl.flock(archivo.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError:
                    if time.time() >= limite:
                        raise TimeoutError("No se pudo acceder a los datos de cajas.")
                    time.sleep(0.05)
            try:
                yield
            finally:
                archivo.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(archivo.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(archivo.fileno(), fcntl.LOCK_UN)

MIME_OK = True


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_secret(secret: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt.encode("utf-8"), 120000).hex()


def empty_transfer() -> dict:
    return {
        "banco": "",
        "titular": "",
        "cuenta": "",
        "clabe": "",
        "telefono": "",
        "instrucciones": "",
    }


def transfer_pending(data: dict) -> bool:
    t = data.get("transferencia") or empty_transfer()
    return not any(str(t.get(k) or "").strip() for k in empty_transfer())


def default_store() -> dict:
    transfer = empty_transfer()
    if TRANSFER_FILE.exists():
        try:
            loaded = json.loads(TRANSFER_FILE.read_text(encoding="utf-8"))
            for key in transfer:
                transfer[key] = str(loaded.get(key) or "")
        except Exception:
            pass
    return {
        "perfiles": [],
        "disenos": [],
        "ofertas": [],
        "sesiones": {},
        "dueno": {"salt": "", "pin_hash": ""},
        "transferencia": transfer,
    }


def load_store() -> dict:
    DATA_DIR.mkdir(exist_ok=True)
    if not STORE.exists():
        data = default_store()
        save_store(data)
        return data
    data = json.loads(STORE.read_text(encoding="utf-8"))
    base = default_store()
    for key, value in base.items():
        data.setdefault(key, value)
    return data


def save_store(data: dict) -> None:
    DATA_DIR.mkdir(exist_ok=True)
    tmp = STORE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(STORE)


def public_design(data: dict, design: dict) -> dict:
    perfil = next((p for p in data["perfiles"] if p["id"] == design["perfil_id"]), None)
    return {
        "id": design["id"],
        "titulo": design["titulo"],
        "estado": design["estado"],
        "precio": design["precio"],
        "precio_lista": PRECIO_LISTA,
        "oferta": design.get("oferta") or "",
        "perfil_nombre": (perfil or {}).get("nombre") or "",
        "transferencia_pendiente": transfer_pending(data),
        "transferencia": None if transfer_pending(data) else data.get("transferencia"),
    }


SESION_HORAS = 12
INTENTOS_MAX = 8
INTENTOS_VENTANA = 60
_intentos: dict[str, list[float]] = {}


def _ahora() -> float:
    return datetime.now(timezone.utc).timestamp()


def sesion_nueva(tipo: str, perfil_id: str | None = None) -> dict:
    ses = {"tipo": tipo, "expira": _ahora() + SESION_HORAS * 3600}
    if perfil_id:
        ses["perfil_id"] = perfil_id
    return ses


def find_session(data: dict, token: str) -> dict | None:
    if not token:
        return None
    sesiones = data.get("sesiones") or {}
    ses = sesiones.get(token)
    if not isinstance(ses, dict):
        return None
    expira = ses.get("expira")
    if expira is not None:
        try:
            if float(expira) < _ahora():
                sesiones.pop(token, None)
                return None
        except (TypeError, ValueError):
            sesiones.pop(token, None)
            return None
    return ses


def limitado(ip: str) -> bool:
    ahora = time.time()
    marcas = [t for t in _intentos.get(ip, []) if ahora - t < INTENTOS_VENTANA]
    _intentos[ip] = marcas
    return len(marcas) >= INTENTOS_MAX


def marcar_intento(ip: str) -> None:
    _intentos.setdefault(ip, []).append(time.time())


_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


PUBLIC_EXT = {".html", ".js", ".css", ".png", ".jpg", ".jpeg", ".svg", ".webp", ".ico", ".woff", ".woff2"}


def archivo_publico(path: str) -> bool:
    if path in ("/", "/index.html"):
        return True
    if path.startswith("/data/") or path in ("/data", "/tienda.json"):
        return False
    nombre = path.rsplit("/", 1)[-1].lower()
    if nombre in {"servidor.py", "config-transferencia.json", "readme.md"}:
        return False
    ext = ""
    if "." in nombre:
        ext = "." + nombre.rsplit(".", 1)[-1]
    return ext in PUBLIC_EXT


def request_from_this_pc(handler: SimpleHTTPRequestHandler) -> bool:
    """El PIN inicial solo se puede crear desde esta misma PC."""
    peer = (handler.client_address[0] if handler.client_address else "") or ""
    if peer not in _LOOPBACK:
        return False
    forwarded = handler.headers.get("X-Forwarded-For") or ""
    hops = [part.strip() for part in forwarded.split(",") if part.strip()]
    return all(hop in _LOOPBACK for hop in hops)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.handle_api("GET", parsed.path)
        if not archivo_publico(parsed.path):
            self.send_error(404)
            return
        if parsed.path in ("/", "/index.html"):
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.handle_api("POST", parsed.path)
        self.send_error(404)

    def do_PUT(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.handle_api("PUT", parsed.path)
        self.send_error(404)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            return {}
        return data if isinstance(data, dict) else {}

    def send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def bearer(self) -> str:
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return ""

    def handle_api(self, method: str, path: str) -> None:
        path = unquote(path)
        body = self.read_json() if method in ("POST", "PUT") else {}
        try:
            with bloqueo_tienda():
                data = load_store()
                result, code = self.route(method, path, body, data)
                if code < 400:
                    save_store(data)
            self.send_json(code, result)
        except Exception:
            self.send_json(500, {"error": "Error interno."})

    def route(self, method: str, path: str, body: dict, data: dict):
        if method == "POST" and path == "/api/salir":
            return self.salir(data)
        if path.rstrip("/") == "/api/perfil/crear":
            return {"error": "El registro público está desactivado."}, 403
        if method == "POST" and path == "/api/dueno/perfiles":
            return self.crear_perfil(body, data)
        if method == "POST" and path == "/api/perfil/entrar":
            return self.entrar_perfil(body, data)
        if method == "GET" and path == "/api/yo":
            return self.yo(data)
        if method == "POST" and path == "/api/disenos":
            return self.crear_diseno(body, data)
        if method == "GET" and path.startswith("/api/disenos/") and path.count("/") == 3:
            return self.ver_diseno(path.split("/")[3], data)
        if method == "POST" and path.endswith("/oferta") and path.startswith("/api/disenos/"):
            return self.aplicar_oferta(path.split("/")[3], body, data)
        if method == "POST" and path.endswith("/pago") and path.startswith("/api/disenos/"):
            return self.pedir_pago(path.split("/")[3], data)
        if method == "GET" and path == "/api/dueno/estado":
            return {"pin_listo": bool(data["dueno"].get("pin_hash"))}, 200
        if method == "POST" and path == "/api/dueno/pin-inicial":
            return self.pin_inicial(body, data)
        if method == "POST" and path == "/api/dueno/pin-cambiar":
            return self.pin_cambiar(body, data)
        if method == "POST" and path == "/api/dueno/entrar":
            return self.entrar_dueno(body, data)
        if method == "GET" and path == "/api/dueno/panel":
            return self.panel_dueno(data)
        if method == "PUT" and path == "/api/dueno/transferencia":
            return self.guardar_transferencia(body, data)
        if method == "POST" and path == "/api/dueno/ofertas":
            return self.crear_oferta(body, data)
        if method == "POST" and path.startswith("/api/dueno/pagos/") and path.endswith("/recibido"):
            design_id = path.split("/")[4]
            return self.marcar_pagado(design_id, data)
        return {"error": "No encontrado."}, 404

    def crear_perfil(self, body, data):
        if not self.dueno_ok(data):
            return {"error": "Solo el dueño puede crear perfiles de clientes."}, 403
        nombre = str(body.get("nombre") or "").strip()
        correo = str(body.get("correo") or "").strip().lower()
        clave = str(body.get("clave") or "")
        if not nombre or not correo or "@" not in correo:
            return {"error": "Escribe nombre y correo."}, 400
        if len(clave) < 6:
            return {"error": "La clave debe tener al menos 6 caracteres."}, 400
        if any(p["correo"] == correo for p in data["perfiles"]):
            return {"error": "Ese correo ya tiene perfil."}, 409
        salt = secrets.token_hex(16)
        perfil = {
            "id": secrets.token_hex(8),
            "nombre": nombre[:60],
            "correo": correo,
            "salt": salt,
            "clave_hash": hash_secret(clave, salt),
            "creado": now_iso(),
        }
        data["perfiles"].append(perfil)
        return {"ok": True, "perfil": {"id": perfil["id"], "nombre": perfil["nombre"], "correo": perfil["correo"]}}, 201

    def entrar_perfil(self, body, data):
        ip = self.client_address[0] if self.client_address else "unknown"
        if limitado(ip):
            return {"error": "Demasiados intentos. Espera un minuto."}, 429
        marcar_intento(ip)
        correo = str(body.get("correo") or "").strip().lower()
        clave = str(body.get("clave") or "")
        perfil = next((p for p in data["perfiles"] if p["correo"] == correo), None)
        if not perfil or not hmac.compare_digest(perfil["clave_hash"], hash_secret(clave, perfil["salt"])):
            return {"error": "Correo o clave incorrectos."}, 401
        if perfil.get("activo") is False:
            return {"error": "Esta cuenta está desactivada. Contacta a Rookie Makers 3D."}, 403
        token = secrets.token_hex(24)
        data["sesiones"][token] = sesion_nueva("cliente", perfil["id"])
        return {"token": token, "nombre": perfil["nombre"]}, 200

    def salir(self, data):
        token = self.bearer()
        if token:
            (data.get("sesiones") or {}).pop(token, None)
        return {"ok": True}, 200

    def cliente(self, data):
        ses = find_session(data, self.bearer())
        if not ses or ses.get("tipo") != "cliente":
            return None
        return next(
            (p for p in data["perfiles"] if p["id"] == ses.get("perfil_id") and p.get("activo") is not False),
            None,
        )

    def dueno_ok(self, data) -> bool:
        ses = find_session(data, self.bearer())
        return bool(ses and ses.get("tipo") == "dueno")

    def yo(self, data):
        perfil = self.cliente(data)
        if not perfil:
            return {"error": "Entra con tu perfil."}, 401
        disenos = [public_design(data, d) for d in data["disenos"] if d["perfil_id"] == perfil["id"]]
        return {
            "nombre": perfil["nombre"],
            "correo": perfil["correo"],
            "precio_lista": PRECIO_LISTA,
            "disenos": disenos,
        }, 200

    def crear_diseno(self, body, data):
        perfil = self.cliente(data)
        if not perfil:
            return {"error": "Entra con tu perfil."}, 401
        titulo = str(body.get("titulo") or "Diseño de caja").strip()[:80] or "Diseño de caja"
        design = {
            "id": secrets.token_hex(8),
            "perfil_id": perfil["id"],
            "titulo": titulo,
            "estado": "sin_pagar",
            "precio": PRECIO_LISTA,
            "oferta": "",
            "creado": now_iso(),
            "actualizado": now_iso(),
        }
        data["disenos"].append(design)
        return public_design(data, design), 200

    def propio_diseno(self, design_id, data):
        perfil = self.cliente(data)
        if not perfil:
            return None, None, ({"error": "Entra con tu perfil."}, 401)
        design = next((d for d in data["disenos"] if d["id"] == design_id), None)
        if not design or design["perfil_id"] != perfil["id"]:
            return perfil, None, ({"error": "Diseño no encontrado."}, 404)
        return perfil, design, None

    def ver_diseno(self, design_id, data):
        _, design, err = self.propio_diseno(design_id, data)
        if err:
            return err
        return public_design(data, design), 200

    def aplicar_oferta(self, design_id, body, data):
        _, design, err = self.propio_diseno(design_id, data)
        if err:
            return err
        if design["estado"] == "pagado":
            return {"error": "Este diseño ya está pagado."}, 400
        codigo = str(body.get("codigo") or "").strip().upper()
        oferta = next((o for o in data["ofertas"] if o["codigo"] == codigo and o.get("activa")), None)
        if not oferta:
            return {"error": "Esa oferta no está vigente."}, 400
        design["oferta"] = oferta["codigo"]
        design["precio"] = oferta["precio"]
        design["actualizado"] = now_iso()
        return public_design(data, design), 200

    def pedir_pago(self, design_id, data):
        _, design, err = self.propio_diseno(design_id, data)
        if err:
            return err
        if design["estado"] != "pagado":
            design["estado"] = "pendiente_pago"
            design["actualizado"] = now_iso()
        payload = public_design(data, design)
        if payload["transferencia_pendiente"]:
            payload["mensaje"] = "Los datos de transferencia están pendientes."
        else:
            payload["mensaje"] = "Haz la transferencia. El PDF se abre cuando el dueño marca el pago."
        return payload, 200

    def pin_inicial(self, body, data):
        if data["dueno"].get("pin_hash"):
            return {"error": "El PIN del dueño ya existe."}, 400
        if not request_from_this_pc(self):
            return {"error": "El PIN inicial solo se puede crear desde esta PC."}, 403
        pin = str(body.get("pin") or "")
        if len(pin) < 4:
            return {"error": "El PIN debe tener al menos 4 caracteres."}, 400
        salt = secrets.token_hex(16)
        data["dueno"] = {"salt": salt, "pin_hash": hash_secret(pin, salt)}
        token = secrets.token_hex(24)
        data["sesiones"][token] = sesion_nueva("dueno")
        return {"token": token}, 200

    def pin_cambiar(self, body, data):
        salt = data["dueno"].get("salt") or ""
        pin_hash = data["dueno"].get("pin_hash") or ""
        if not pin_hash:
            return {"error": "Primero crea el PIN del dueño."}, 400
        actual = str(body.get("pin_actual") or "")
        nuevo = str(body.get("pin_nuevo") or "")
        if not hmac.compare_digest(pin_hash, hash_secret(actual, salt)):
            return {"error": "PIN actual incorrecto."}, 401
        if len(nuevo) < 4:
            return {"error": "El PIN debe tener al menos 4 caracteres."}, 400
        new_salt = secrets.token_hex(16)
        data["dueno"] = {"salt": new_salt, "pin_hash": hash_secret(nuevo, new_salt)}
        # Las sesiones de dueño anteriores dejan de valer.
        data["sesiones"] = {
            token: ses
            for token, ses in (data.get("sesiones") or {}).items()
            if not (isinstance(ses, dict) and ses.get("tipo") == "dueno")
        }
        token = secrets.token_hex(24)
        data["sesiones"][token] = sesion_nueva("dueno")
        return {"token": token}, 200

    def entrar_dueno(self, body, data):
        ip = self.client_address[0] if self.client_address else "unknown"
        if limitado(ip):
            return {"error": "Demasiados intentos. Espera un minuto."}, 429
        marcar_intento(ip)
        pin = str(body.get("pin") or "")
        salt = data["dueno"].get("salt") or ""
        pin_hash = data["dueno"].get("pin_hash") or ""
        if not pin_hash or not hmac.compare_digest(pin_hash, hash_secret(pin, salt)):
            return {"error": "PIN incorrecto."}, 401
        token = secrets.token_hex(24)
        data["sesiones"][token] = sesion_nueva("dueno")
        return {"token": token}, 200

    def panel_dueno(self, data):
        if not self.dueno_ok(data):
            return {"error": "Entra como dueño."}, 401
        pagos = []
        for d in data["disenos"]:
            if d["estado"] not in ("pendiente_pago", "pagado"):
                continue
            perfil = next((p for p in data["perfiles"] if p["id"] == d["perfil_id"]), {})
            pagos.append({
                "id": d["id"],
                "titulo": d["titulo"],
                "nombre": perfil.get("nombre") or "",
                "precio": d["precio"],
                "estado": d["estado"],
            })
        return {
            "transferencia": data.get("transferencia") or empty_transfer(),
            "transferencia_pendiente": transfer_pending(data),
            "ofertas": data.get("ofertas") or [],
            "pagos": pagos,
            "perfiles": [
                {"id": p["id"], "nombre": p.get("nombre") or "", "correo": p.get("correo") or ""}
                for p in data["perfiles"]
            ],
            "precio_lista": PRECIO_LISTA,
        }, 200

    def guardar_transferencia(self, body, data):
        if not self.dueno_ok(data):
            return {"error": "Entra como dueño."}, 401
        actual = data.get("transferencia") or empty_transfer()
        for key in empty_transfer():
            if key in body:
                actual[key] = str(body.get(key) or "").strip()
        data["transferencia"] = actual
        return {"ok": True, "transferencia_pendiente": transfer_pending(data)}, 200

    def crear_oferta(self, body, data):
        if not self.dueno_ok(data):
            return {"error": "Entra como dueño."}, 401
        codigo = str(body.get("codigo") or "").strip().upper()
        try:
            precio = float(body.get("precio"))
        except Exception:
            return {"error": "Escribe un precio de oferta."}, 400
        if not codigo:
            return {"error": "Escribe un código."}, 400
        if precio < 0:
            return {"error": "El precio no puede ser negativo."}, 400
        existente = next((o for o in data["ofertas"] if o["codigo"] == codigo), None)
        if existente:
            existente["precio"] = precio
            existente["activa"] = True
        else:
            data["ofertas"].append({"codigo": codigo, "precio": precio, "activa": True})
        return {"ok": True, "codigo": codigo, "precio": precio}, 200

    def marcar_pagado(self, design_id, data):
        if not self.dueno_ok(data):
            return {"error": "Entra como dueño."}, 401
        design = next((d for d in data["disenos"] if d["id"] == design_id), None)
        if not design:
            return {"error": "Diseño no encontrado."}, 404
        design["estado"] = "pagado"
        design["actualizado"] = now_iso()
        design["pagado_en"] = now_iso()
        return {"ok": True, "id": design["id"], "estado": "pagado"}, 200


def main():
    DATA_DIR.mkdir(exist_ok=True)
    with bloqueo_tienda():
        load_store()
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print("Cajas para vender en http://%s:%s/" % (HOST, PORT))
    print("Solo en esta PC. No publicar.")
    httpd.serve_forever()


if __name__ == "__main__":
    main()
