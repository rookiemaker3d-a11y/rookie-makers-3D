"""Servidor de la app de cajas para vender.

En una PC solo escucha en esa PC. Con CAJAS_VENTA_PRODUCCION=1 funciona dentro de Docker, detrás de Nginx.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlencode, urlparse

import pdf_final
from pdf_final import ErrorPdf

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("CAJAS_VENTA_DATA_DIR") or ROOT / "data")
STORE = DATA_DIR / "tienda.json"
TRANSFER_FILE = ROOT / "config-transferencia.json"
# Detrás de Nginx: confía en su X-Real-IP, exige la clave de cifrado y no ofrece el panel del dueño.
PRODUCCION = os.environ.get("CAJAS_VENTA_PRODUCCION") == "1"
HOST = "0.0.0.0" if PRODUCCION else "127.0.0.1"
PORT = 8091
PRECIO_LISTA = 15
JSON_MAX = 256 * 1024
# Los pagos se hacen fuera de la app: el PDF se habilita con los usos que da el administrador en el ERP.
# El código y los registros de pagos se conservan, pero ninguna de esas rutas funciona mientras esto sea False.
PAGOS_EN_APP = False
LOCK = threading.Lock()


class TiendaOcupada(Exception):
    pass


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
                        raise TiendaOcupada("No se pudo acceder a los datos de cajas.")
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


ESPECIALES = "!@#$%^&*()_+-=[]{}|;:',.<>?/`~"


def validar_clave(clave: str) -> str:
    """Mismas reglas que las contraseñas del ERP (app/auth.py). Devuelve el error o una cadena vacía."""
    if len(clave) < 12:
        return "La contraseña debe tener al menos 12 caracteres."
    if len(clave) > 128:
        return "La contraseña puede tener hasta 128 caracteres."
    if not any(c.isupper() for c in clave):
        return "La contraseña debe incluir al menos una mayúscula."
    if not any(c.islower() for c in clave):
        return "La contraseña debe incluir al menos una minúscula."
    if not any(c.isdigit() for c in clave):
        return "La contraseña debe incluir al menos un número."
    if not any(c in ESPECIALES for c in clave):
        return "La contraseña debe incluir al menos un carácter especial (!@#$%^&* etc.)."
    return ""


# --- Google Authenticator (TOTP, RFC 6238) ---

TOTP_EMISOR = "Rookie Makers 3D Cajas"
TOTP_PASO = 30
TOTP_FALLOS_MAX = 5
TOTP_BLOQUEO = 15 * 60


def _archivo_clave() -> Path:
    base = os.environ.get("LOCALAPPDATA")
    carpeta = Path(base) / "RookieERP" if base else Path.home() / ".rookie-erp"
    return carpeta / "cajas-venta-totp.key"


# Fuera de data/: una copia de los datos no basta para leer los secretos.
CLAVE_FILE = _archivo_clave()


def _cifrador():
    from cryptography.fernet import Fernet

    clave = (os.environ.get("CAJAS_VENTA_TOTP_KEY") or "").strip().encode("ascii")
    if not clave:
        CLAVE_FILE.parent.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(CLAVE_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, "wb") as out:
                out.write(Fernet.generate_key())
        clave = CLAVE_FILE.read_bytes().strip()
    return Fernet(clave)


def cifrar_totp(secreto: str) -> str:
    return "enc:" + _cifrador().encrypt(secreto.encode("ascii")).decode("ascii")


def abrir_totp(guardado) -> str:
    """Devuelve el secreto, o vacío si no hay o si se cifró con otra clave."""
    from cryptography.fernet import InvalidToken

    if not isinstance(guardado, str) or not guardado.startswith("enc:"):
        return ""
    try:
        return _cifrador().decrypt(guardado[4:].encode("ascii")).decode("ascii")
    except InvalidToken:
        return ""


def codigo_totp(secreto: str, paso: int) -> str:
    digest = hmac.new(base64.b32decode(secreto), paso.to_bytes(8, "big"), hashlib.sha1).digest()
    inicio = digest[-1] & 15
    numero = int.from_bytes(digest[inicio:inicio + 4], "big") & 0x7FFFFFFF
    return f"{numero % 1_000_000:06d}"


def paso_valido(secreto: str, codigo: str, ultimo: int) -> int | None:
    """Acepta el paso actual y uno de margen. Un paso ya usado, o anterior, no vuelve a servir."""
    actual = int(time.time()) // TOTP_PASO
    for paso in (actual, actual - 1, actual + 1):
        if paso > ultimo and hmac.compare_digest(codigo_totp(secreto, paso), codigo):
            return paso
    return None


# --- Usos: cada diseño distinto que se exporta gasta uno ---

SIN_USOS = "Ya no te quedan usos. Contacta a Rookie Makers 3D para que te habilite más."


def usos_de(perfil: dict) -> dict:
    dados = int(perfil.get("usos_dados") or 0)
    gastados = int(perfil.get("usos_gastados") or 0)
    return {"dados": dados, "gastados": gastados, "restantes": max(0, dados - gastados)}


def cerrar_sesiones(data: dict, perfil_id: str) -> None:
    data["sesiones"] = {
        token: ses
        for token, ses in (data.get("sesiones") or {}).items()
        if not (isinstance(ses, dict) and ses.get("perfil_id") == perfil_id)
    }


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


def tiene_descarga_incluida(perfil: dict, design: dict) -> bool:
    """Un pago confirmado antes de los usos conserva su descarga: la primera versión que exporte queda incluida."""
    return design.get("estado") == "pagado" and not any(
        e.get("diseno_id") == design["id"] and e.get("pago_anterior") for e in perfil.get("exportaciones") or []
    )


def public_design(data: dict, design: dict) -> dict:
    perfil = next((p for p in data["perfiles"] if p["id"] == design["perfil_id"]), None)
    if not PAGOS_EN_APP:
        return {
            "id": design["id"],
            "titulo": design["titulo"],
            "perfil_nombre": (perfil or {}).get("nombre") or "",
            "descargado": any(e.get("diseno_id") == design["id"] for e in (perfil or {}).get("exportaciones") or []),
            "incluido": tiene_descarga_incluida(perfil or {}, design),
            "usos": usos_de(perfil or {}),
        }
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
PRIMER_ACCESO_HORAS = 0.5
INTENTOS_MAX = 8
# Varios clientes pueden llegar con la misma dirección (la de Vercel, por ejemplo); el límite fino es por correo.
INTENTOS_MAX_IP = 40 if PRODUCCION else INTENTOS_MAX
INTENTOS_VENTANA = 60
_intentos: dict[str, list[float]] = {}


def _ahora() -> float:
    return datetime.now(timezone.utc).timestamp()


def sesion_nueva(tipo: str, perfil_id: str | None = None) -> dict:
    horas = PRIMER_ACCESO_HORAS if tipo == "primer_acceso" else SESION_HORAS
    ses = {"tipo": tipo, "expira": _ahora() + horas * 3600}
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


def limitado(clave: str, maximo: int = INTENTOS_MAX) -> bool:
    ahora = time.time()
    if len(_intentos) > 5000:
        for otra in [k for k, v in list(_intentos.items()) if not v or ahora - v[-1] >= INTENTOS_VENTANA]:
            _intentos.pop(otra, None)
    marcas = [t for t in _intentos.get(clave, []) if ahora - t < INTENTOS_VENTANA]
    _intentos[clave] = marcas
    return len(marcas) >= maximo


def marcar_intento(clave: str) -> None:
    _intentos.setdefault(clave, []).append(time.time())


_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


PUBLIC_EXT = {".html", ".js", ".css", ".png", ".jpg", ".jpeg", ".svg", ".webp", ".ico", ".woff", ".woff2"}


_MODELO_FONDO = re.compile(r"/vendor/imgly-data/(?:[0-9a-f]{64}|resources\.json)")


def archivo_publico(path: str) -> bool:
    if path in ("/", "/index.html"):
        return True
    # Piezas del quitafondos: no tienen extensión.
    if _MODELO_FONDO.fullmatch(path):
        return True
    if PRODUCCION and unquote(path).rsplit("/", 1)[-1].lower() in ("dueno.html", "venta-dueno.js"):
        return False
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


class CuerpoGrande(Exception):
    pass


class Handler(SimpleHTTPRequestHandler):
    timeout = 120  # Una conexión detenida no ocupa un hilo para siempre.

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        ruta = urlparse(getattr(self, "path", "") or "").path
        # Las piezas del quitafondos pesan mucho y su nombre es la huella del contenido: no se bajan cada vez.
        fija = _MODELO_FONDO.fullmatch(ruta) and not ruta.endswith(".json") and (ROOT / ruta.lstrip("/")).is_file()
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if fija else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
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
        if re.fullmatch(r"/api/disenos/[0-9a-f]+/exportar", parsed.path):
            return self.exportar_pdf(parsed.path.split("/")[3])
        if parsed.path.startswith("/api/"):
            return self.handle_api("POST", parsed.path)
        self.send_error(404)

    def do_PUT(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.handle_api("PUT", parsed.path)
        self.send_error(404)

    def ip_cliente(self) -> str:
        directa = self.client_address[0] if self.client_address else "unknown"
        return (self.headers.get("X-Real-IP") or directa).strip() if PRODUCCION else directa

    def largo_cuerpo(self) -> int:
        try:
            return max(0, int(self.headers.get("Content-Length") or 0))
        except ValueError:
            return 0

    def descartar_cuerpo(self) -> None:
        """Lee lo que falta sin guardarlo; si no, quien envía ve un corte en vez de la respuesta."""
        falta = min(self.largo_cuerpo(), pdf_final.CUERPO_MAX)
        try:
            while falta > 0:
                parte = self.rfile.read(min(falta, 65536))
                if not parte:
                    break
                falta -= len(parte)
        except OSError:
            pass

    def read_json(self, maximo: int = JSON_MAX) -> dict:
        length = self.largo_cuerpo()
        if length > maximo:
            raise CuerpoGrande()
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
        try:
            body = self.read_json() if method in ("POST", "PUT") else {}
        except CuerpoGrande:
            self.descartar_cuerpo()
            return self.send_json(413, {"error": "Se enviaron demasiados datos."})
        self.guardar_fallo = False
        try:
            with bloqueo_tienda():
                data = load_store()
                result, code = self.route(method, path, body, data)
                # Se guarda antes de responder: si falla, el cliente recibe un error y no una autorización.
                if code < 400 or self.guardar_fallo:
                    save_store(data)
            self.send_json(code, result)
        except Exception:
            self.send_json(500, {"error": "Error interno."})

    def route(self, method: str, path: str, body: dict, data: dict):
        if path == "/api/salud":
            return {"ok": True}, 200
        if PRODUCCION and path.startswith("/api/dueno"):
            return {"error": "No encontrado."}, 404
        if path.rstrip("/") == "/api/perfil/crear":
            return {"error": "El registro público está desactivado."}, 403
        if path == "/api/perfil/primer-acceso":
            if method == "GET":
                return self.ver_primer_acceso(data)
            if method == "POST":
                return self.completar_primer_acceso(body, data)
        ses = find_session(data, self.bearer())
        if ses and ses.get("tipo") == "primer_acceso" and path != "/api/perfil/entrar":
            return {"error": "Primero termina tu primer acceso.", "codigo": "PRIMER_ACCESO"}, 403
        if method == "POST" and path == "/api/salir":
            return self.salir(data)
        if not PAGOS_EN_APP and self.es_ruta_de_pago(path):
            return {"error": "Los pagos ya no se manejan en esta app."}, 410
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

    @staticmethod
    def es_ruta_de_pago(path: str) -> bool:
        path = path.rstrip("/")
        if path.startswith("/api/disenos/"):
            return path.endswith("/oferta") or path.endswith("/pago")
        return path.startswith(("/api/dueno/pagos", "/api/dueno/ofertas", "/api/dueno/transferencia"))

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
            "primer_acceso": True,
        }
        data["perfiles"].append(perfil)
        return {"ok": True, "perfil": {"id": perfil["id"], "nombre": perfil["nombre"], "correo": perfil["correo"]}}, 201

    def entrar_perfil(self, body, data):
        ip = self.ip_cliente()
        correo = str(body.get("correo") or "").strip().lower()
        cuenta = "correo:" + correo[:200]
        if limitado(ip, INTENTOS_MAX_IP) or limitado(cuenta):
            return {"error": "Demasiados intentos. Espera un minuto."}, 429
        marcar_intento(ip)
        marcar_intento(cuenta)
        clave = str(body.get("clave") or "")
        perfil = next((p for p in data["perfiles"] if p["correo"] == correo), None)
        if not perfil or not hmac.compare_digest(perfil["clave_hash"], hash_secret(clave, perfil["salt"])):
            return {"error": "Correo o clave incorrectos."}, 401
        if perfil.get("activo") is False:
            return {"error": "Esta cuenta está desactivada. Contacta a Rookie Makers 3D."}, 403
        token = secrets.token_hex(24)
        if perfil.get("primer_acceso"):
            data["sesiones"][token] = sesion_nueva("primer_acceso", perfil["id"])
            return {"primer_acceso": True, "token": token, "nombre": perfil["nombre"]}, 200
        data["sesiones"][token] = sesion_nueva("cliente", perfil["id"])
        return {"token": token, "nombre": perfil["nombre"]}, 200

    def perfil_primer_acceso(self, data):
        ses = find_session(data, self.bearer())
        if not ses or ses.get("tipo") != "primer_acceso":
            return None
        return next(
            (
                p for p in data["perfiles"]
                if p["id"] == ses.get("perfil_id") and p.get("activo") is not False and p.get("primer_acceso")
            ),
            None,
        )

    def ver_primer_acceso(self, data):
        perfil = self.perfil_primer_acceso(data)
        if not perfil:
            return {"error": "Vuelve a entrar con tu contraseña temporal."}, 401
        # El mismo secreto hasta terminar: así sirve el código que ya escaneó si recarga la página.
        secreto = abrir_totp(perfil.get("totp_secreto"))
        if not secreto:
            secreto = base64.b32encode(secrets.token_bytes(20)).decode("ascii")
            perfil["totp_secreto"] = cifrar_totp(secreto)
            perfil.pop("totp_ultimo", None)
        etiqueta = quote(f"{TOTP_EMISOR}:{perfil['correo']}")
        datos = urlencode({"secret": secreto, "issuer": TOTP_EMISOR}, quote_via=quote)
        return {
            "nombre": perfil["nombre"],
            "correo": perfil["correo"],
            "clave_manual": secreto,
            "otpauth": f"otpauth://totp/{etiqueta}?{datos}",
        }, 200

    def completar_primer_acceso(self, body, data):
        perfil = self.perfil_primer_acceso(data)
        if not perfil:
            return {"error": "Vuelve a entrar con tu contraseña temporal."}, 401
        if float(perfil.get("totp_bloqueado_hasta") or 0) > _ahora():
            return {"error": "Demasiados códigos incorrectos. Espera 15 minutos y vuelve a intentarlo."}, 429
        secreto = abrir_totp(perfil.get("totp_secreto"))
        if not secreto:
            return {"error": "Vuelve a cargar la página para vincular Google Authenticator."}, 409
        # La contraseña se revisa antes: un error ahí no gasta el código ni cuenta como intento.
        clave = body.get("clave_nueva")
        clave = clave if isinstance(clave, str) else ""
        error = validar_clave(clave)
        if error:
            return {"error": error}, 400
        if hmac.compare_digest(perfil["clave_hash"], hash_secret(clave, perfil["salt"])):
            return {"error": "La contraseña nueva debe ser distinta de la temporal."}, 400
        codigo = re.sub(r"\s", "", str(body.get("codigo") or ""))
        if not re.fullmatch(r"[0-9]{6}", codigo):
            return {"error": "Escribe el código de 6 números de Google Authenticator."}, 400
        paso = paso_valido(secreto, codigo, int(perfil.get("totp_ultimo") or 0))
        if paso is None:
            self.guardar_fallo = True
            fallos = int(perfil.get("totp_fallos") or 0) + 1
            if fallos >= TOTP_FALLOS_MAX:
                perfil["totp_fallos"] = 0
                perfil["totp_bloqueado_hasta"] = _ahora() + TOTP_BLOQUEO
                return {"error": "Demasiados códigos incorrectos. Espera 15 minutos y vuelve a intentarlo."}, 429
            perfil["totp_fallos"] = fallos
            return {"error": "El código no es correcto o ya venció. Escribe el que aparece ahora en la app."}, 400
        salt = secrets.token_hex(16)
        perfil["salt"] = salt
        perfil["clave_hash"] = hash_secret(clave, salt)
        perfil["totp_ultimo"] = paso
        perfil["primer_acceso"] = False
        perfil["primer_acceso_completado"] = now_iso()
        perfil.pop("totp_fallos", None)
        perfil.pop("totp_bloqueado_hasta", None)
        cerrar_sesiones(data, perfil["id"])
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
            (
                p for p in data["perfiles"]
                if p["id"] == ses.get("perfil_id") and p.get("activo") is not False and not p.get("primer_acceso")
            ),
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
        if not PAGOS_EN_APP:
            return {
                "nombre": perfil["nombre"],
                "correo": perfil["correo"],
                "usos": usos_de(perfil),
                "disenos": disenos,
            }, 200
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

    def exportar_pdf(self, design_id: str) -> None:
        """Recibe el diseño, arma el PDF y cobra el uso en la misma petición.

        El dibujo tarda, así que ocurre fuera del bloqueo de la tienda. El cobro se decide otra vez al terminar,
        dentro del bloqueo y con los datos de ese momento: si algo falla antes, no se gasta nada.
        """
        leido = respondido = False
        try:
            with bloqueo_tienda():
                data = load_store()
                ses = find_session(data, self.bearer())
                perfil, _, err = self.propio_diseno(design_id, data)
                perfil_id = perfil["id"] if perfil else ""
            if ses and ses.get("tipo") == "primer_acceso":
                err = ({"error": "Primero termina tu primer acceso.", "codigo": "PRIMER_ACCESO"}, 403)
            if err:
                self.descartar_cuerpo()
                return self.send_json(err[1], err[0])
            with pdf_final.turno(perfil_id):
                body = self.read_json(pdf_final.CUERPO_MAX)
                leido = True
                limpio, huella = pdf_final.revisar(body.get("diseno"))
                acepta = body.get("acepta_uso") is True
                body = None
                with bloqueo_tienda():
                    data = load_store()
                    perfil, design, err = self.propio_diseno(design_id, data)
                    result, code = err or self.decidir_exportacion(perfil, design, huella, acepta)
                if code >= 400 or not result["autorizado"]:
                    return self.send_json(code, result)
                pdf_final.contar_pdf(perfil_id)
                pdf = pdf_final.dibujar(limpio)
                with bloqueo_tienda():
                    data = load_store()
                    perfil, design, err = self.propio_diseno(design_id, data)
                    result, code = err or self.decidir_exportacion(perfil, design, huella, acepta, cobrar=True)
                    if code < 400 and result["autorizado"]:
                        # Se guarda antes de responder: si falla, el cliente recibe un error y no un PDF sin cobrar.
                        save_store(data)
                if code >= 400 or not result["autorizado"]:
                    return self.send_json(code, result)
            respondido = True
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(pdf)))
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % pdf_final.nombre_archivo(limpio))
            self.send_header("X-Cajas-Resultado", json.dumps(result))
            self.end_headers()
            self.wfile.write(pdf)
        except CuerpoGrande:
            self.descartar_cuerpo()
            self.send_json(413, {
                "error": "El diseño pesa demasiado. Usa imágenes más ligeras. No se gastó ningún uso.", "codigo": "IMAGEN",
            })
        except ErrorPdf as err:
            if not leido:
                self.descartar_cuerpo()
            self.send_json(err.code, {"error": err.mensaje, "codigo": err.codigo})
        except TiendaOcupada:
            self.send_json(503, {"error": "La app está ocupada. Inténtalo de nuevo; no se gastó ningún uso."})
        except (ConnectionError, TimeoutError) as err:
            # El cliente cerró la conexión. Si ya se cobró, repetir la descarga no gasta otro uso.
            print("Descarga interrumpida:", type(err).__name__)
        except Exception as err:
            print("Error al exportar:", type(err).__name__, err)
            if respondido:
                return
            self.send_json(500, {"error": "Error interno. No se gastó ningún uso."})

    def decidir_exportacion(self, perfil, design, huella, acepta, cobrar=False):
        """Dentro del bloqueo de la tienda: con cobrar=True anota la descarga y el uso, una sola vez por contenido."""
        exportaciones = perfil.setdefault("exportaciones", [])
        # Repetir una descarga, o reintentar tras un corte, no gasta otro uso.
        if any(e.get("huella") == huella for e in exportaciones):
            return {"autorizado": True, "gastado": False, "usos": usos_de(perfil)}, 200
        incluido = tiene_descarga_incluida(perfil, design)
        if not incluido and usos_de(perfil)["restantes"] < 1:
            return {"error": SIN_USOS, "codigo": "SIN_USOS", "usos": usos_de(perfil)}, 403
        if not acepta:
            return {
                "autorizado": False, "requiere_confirmacion": True, "incluido": incluido, "usos": usos_de(perfil),
            }, 200
        if cobrar:
            registro = {"huella": huella, "diseno_id": design["id"], "fecha": now_iso()}
            if incluido:
                registro["pago_anterior"] = True
            else:
                perfil["usos_gastados"] = int(perfil.get("usos_gastados") or 0) + 1
            exportaciones.append(registro)
        return {"autorizado": True, "gastado": not incluido, "usos": usos_de(perfil)}, 200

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
        ip = self.ip_cliente()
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
            "pagos": pagos if PAGOS_EN_APP else [],
            "pagos_en_app": PAGOS_EN_APP,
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


def revisar_produccion() -> None:
    """En el servidor una clave perdida o un generador incompleto deben verse al encender, no cuando entra un cliente."""
    if not (os.environ.get("CAJAS_VENTA_TOTP_KEY") or "").strip():
        raise SystemExit("Falta CAJAS_VENTA_TOTP_KEY en .env. La app de cajas no se encendió.")
    try:
        _cifrador()
    except ValueError:
        raise SystemExit("CAJAS_VENTA_TOTP_KEY no es válida. La app de cajas no se encendió.")
    falta = pdf_final.falta_generador()
    if falta:
        raise SystemExit("No se pueden generar PDF: " + falta)
    # El generador corre con otro usuario y no debe poder leer las cuentas.
    os.chmod(DATA_DIR, 0o700)


def main():
    DATA_DIR.mkdir(exist_ok=True)
    if PRODUCCION:
        revisar_produccion()
    with bloqueo_tienda():
        load_store()
    try:
        import cryptography  # noqa: F401
    except ImportError:
        print("AVISO: falta 'cryptography'. Los clientes nuevos no podrán terminar su primer acceso.")
        print("       Instálalo con: python -m pip install -r requirements.txt")
    falta = pdf_final.falta_generador()
    if falta:
        print("AVISO: los clientes no podrán descargar PDF: %s." % falta)
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print("Cajas para vender en http://%s:%s/" % (HOST, PORT), flush=True)
    if not PRODUCCION:
        print("Solo en esta PC. No publicar.")
    httpd.serve_forever()


if __name__ == "__main__":
    main()
