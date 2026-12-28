"""PDF final de la app de cajas: revisa el diseño, calcula su identidad y lo dibuja en un proceso aparte.

Nada de lo que manda el cliente se usa sin revisar, y la identidad sale siempre del contenido recibido.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import threading
import time
import unicodedata
import zlib
from contextlib import contextmanager
from pathlib import Path

GENERADOR = Path(__file__).resolve().parent.parent / "cajas-generador" / "generar.mjs"


def _entero(nombre: str, normal: int) -> int:
    try:
        return max(1, int(os.environ.get(nombre) or normal))
    except ValueError:
        return normal


CUERPO_MAX = _entero("CAJAS_PDF_CUERPO_MB", 45) * 1024 * 1024
IMAGEN_MAX = 25 * 1024 * 1024
LADO_MAX = 8000
# La app reduce cada foto a 3000 píxeles por lado (9 millones). Con estos topes un PDF usa cerca de 1.2 GB como máximo.
PIXELES_MAX = 16_000_000
PIXELES_TOTAL = 90_000_000
SEGUNDOS_MAX = _entero("CAJAS_PDF_SEGUNDOS", 90)
SIMULTANEOS = _entero("CAJAS_PDF_SIMULTANEOS", 2)
ESPERA_MAX = 30
POR_CLIENTE_MAX = 12
POR_CLIENTE_VENTANA = 10 * 60


class ErrorPdf(Exception):
    def __init__(self, mensaje: str, code: int = 400, codigo: str = "DISENO"):
        super().__init__(mensaje)
        self.mensaje = mensaje
        self.code = code
        self.codigo = codigo


# --- Revisión del diseño ---

MEDIDAS = {
    "width": (30, 600), "height": (30, 800), "depth": (20, 500),
    "flap": (8, 540), "tuck": (4, 40), "glue": (8, 40),
    "windowW": (10, 1100), "windowH": (10, 800), "windowLeft": (2, 600), "windowTop": (2, 800),
    "dustTop": (6, 500), "dustBottom": (6, 500), "dustSide": (6, 600),
}
TEXTOS = {"name": 40, "number": 8, "backText": 180, "warning": 180, "character2Name": 40}
COLORES = ("principalColor", "marcoColor", "franjaColor", "baseColor")
AJUSTES = ("front", "right", "left", "leftBg", "back", "back2", "top", "bottom")
IMAGENES = ("character", "character2", "bgLeft", "logoBox", "logoBrand")
CARAS_CON_IMAGEN = ("front", "left", "leftBg", "back", "top")
HOJAS = ("carta", "a4", "a3", "a2", "a1", "a0")
_DATA_URL = re.compile(r"data:image/(?:png|jpeg|webp);base64,")


def _numero(valor, minimo: float, maximo: float, que: str) -> float:
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
        raise ErrorPdf(f"El diseño trae un valor que no es un número ({que}).")
    if not minimo - 0.001 <= valor <= maximo + 0.001:
        raise ErrorPdf(f"Una medida del diseño está fuera de los límites ({que}).")
    # + 0.0 convierte -0.0 en 0.0, que de otro modo cambiaría la identidad.
    return round(float(min(maximo, max(minimo, valor))), 4) + 0.0


def _texto(valor, maximo: int) -> str:
    if valor is None:
        return ""
    if not isinstance(valor, str):
        raise ErrorPdf("Uno de los textos no es válido.")
    limpio = "".join(" " if c in "\t\r\n" else c for c in unicodedata.normalize("NFC", valor))
    limpio = "".join(c for c in limpio if unicodedata.category(c)[0] != "C").strip()
    if len(limpio) > maximo:
        raise ErrorPdf(f"Uno de los textos es demasiado largo. Puede tener hasta {maximo} letras.")
    return limpio


def _medidas_jpeg(datos: bytes):
    i = 2
    while i + 9 <= len(datos):
        if datos[i] != 0xFF:
            return None
        marca = datos[i + 1]
        if marca == 0xFF:
            i += 1
            continue
        if 0xC0 <= marca <= 0xCF and marca not in (0xC4, 0xC8, 0xCC):
            return int.from_bytes(datos[i + 7:i + 9], "big"), int.from_bytes(datos[i + 5:i + 7], "big")
        i += 2 + int.from_bytes(datos[i + 2:i + 4], "big")
    return None


def medidas_imagen(datos: bytes):
    """Ancho y alto leídos de la cabecera, sin abrir la imagen. None si no es PNG, JPEG o WebP."""
    if datos[:8] == b"\x89PNG\r\n\x1a\n" and datos[12:16] == b"IHDR" and len(datos) > 33:
        return int.from_bytes(datos[16:20], "big"), int.from_bytes(datos[20:24], "big")
    if datos[:3] == b"\xff\xd8\xff":
        return _medidas_jpeg(datos)
    if datos[:4] == b"RIFF" and datos[8:12] == b"WEBP" and len(datos) > 30:
        tipo = datos[12:16]
        if tipo == b"VP8 " and datos[23:26] == b"\x9d\x01\x2a":
            return int.from_bytes(datos[26:28], "little") & 0x3FFF, int.from_bytes(datos[28:30], "little") & 0x3FFF
        if tipo == b"VP8L" and datos[20] == 0x2F:
            bits = int.from_bytes(datos[21:25], "little")
            return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        if tipo == b"VP8X":
            return int.from_bytes(datos[24:27], "little") + 1, int.from_bytes(datos[27:30], "little") + 1
    return None


def _completa(datos: bytes) -> bool:
    """El lector de imágenes acepta archivos cortados y deja partes en blanco; aquí se rechazan antes de cobrar."""
    if datos[:4] == b"\x89PNG":
        i = 8
        while i + 12 <= len(datos):
            fin = i + 12 + int.from_bytes(datos[i:i + 4], "big")
            if fin > len(datos) or zlib.crc32(datos[i + 4:fin - 4]) != int.from_bytes(datos[fin - 4:fin], "big"):
                return False
            if datos[i + 4:i + 8] == b"IEND":
                return True
            i = fin
        return False
    if datos[:4] == b"RIFF":
        return int.from_bytes(datos[4:8], "little") + 8 <= len(datos)
    return b"\xff\xd9" in datos[-1024:]


def _imagen(valor):
    """Devuelve (base64, huella, píxeles) o ("", "", 0)."""
    if valor is None or valor == "":
        return "", "", 0
    inicio = _DATA_URL.match(valor) if isinstance(valor, str) else None
    if not inicio:
        raise ErrorPdf("Una de las imágenes no se puede usar. Súbela de nuevo como PNG, JPG o WebP.", codigo="IMAGEN")
    crudo = valor[inicio.end():]
    if len(crudo) > IMAGEN_MAX * 4 // 3 + 4:
        raise ErrorPdf("Una de las imágenes pesa demasiado. Usa una más ligera.", 413, "IMAGEN")
    try:
        datos = base64.b64decode(crudo, validate=True)
    except (binascii.Error, ValueError):
        raise ErrorPdf("Una de las imágenes está dañada. Vuelve a subirla.", codigo="IMAGEN")
    medidas = medidas_imagen(datos)
    if not medidas or not medidas[0] or not medidas[1]:
        raise ErrorPdf("Una de las imágenes no se puede usar. Súbela de nuevo como PNG, JPG o WebP.", codigo="IMAGEN")
    ancho, alto = medidas
    if ancho > LADO_MAX or alto > LADO_MAX or ancho * alto > PIXELES_MAX:
        raise ErrorPdf(f"Una de las imágenes es demasiado grande ({ancho} × {alto} píxeles). Vuelve a subirla y la app la ajustará.", 413, "IMAGEN")
    if not _completa(datos):
        raise ErrorPdf("Una de las imágenes está dañada. Vuelve a subirla.", codigo="IMAGEN")
    return crudo, hashlib.sha256(datos).hexdigest(), ancho * alto


def _objeto(valor, que: str) -> dict:
    if valor is None:
        return {}
    if not isinstance(valor, dict):
        raise ErrorPdf(f"No se pudo leer el diseño ({que}).")
    return valor


def revisar(diseno) -> tuple[dict, str]:
    """Devuelve el diseño limpio, listo para dibujar, y su identidad.

    La identidad cubre todo lo que se dibuja. La hoja de papel queda fuera: cambiarla no cambia la caja.
    """
    if not isinstance(diseno, dict):
        raise ErrorPdf("No se recibió el diseño. Recarga la página.")
    medidas = _objeto(diseno.get("params"), "medidas")
    params = {}
    for clave, (minimo, maximo) in MEDIDAS.items():
        if clave not in medidas:
            raise ErrorPdf(f"Falta una medida del diseño ({clave}). Recarga la página.")
        params[clave] = _numero(medidas[clave], minimo, maximo, clave)

    recibido = _objeto(diseno.get("art"), "textos")
    art = {clave: _texto(recibido.get(clave), maximo) for clave, maximo in TEXTOS.items()}
    for clave in COLORES:
        color = recibido.get(clave)
        if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            raise ErrorPdf("Uno de los colores no es válido.")
        art[clave] = color.lower()
    ajustes = _objeto(recibido.get("faceAdjust"), "posiciones")
    art["faceAdjust"] = {}
    for clave in AJUSTES:
        a = _objeto(ajustes.get(clave), "posiciones")
        art["faceAdjust"][clave] = {
            "x": _numero(a.get("x", 0), -5000, 5000, "posición"),
            "y": _numero(a.get("y", 0), -5000, 5000, "posición"),
            "zoom": _numero(a.get("zoom", 1), 0.1, 4, "zoom"),
        }

    recibidas = _objeto(diseno.get("images"), "imágenes")
    caras = _objeto(recibidas.get("faceImages"), "imágenes")
    images, huellas = {"faceImages": {}}, {}
    total = 0
    for clave in IMAGENES:
        images[clave], huellas[clave], pixeles = _imagen(recibidas.get(clave))
        total += pixeles
    for clave in CARAS_CON_IMAGEN:
        datos, huella, pixeles = _imagen(caras.get(clave))
        total += pixeles
        if datos:
            images["faceImages"][clave] = datos
            huellas["cara:" + clave] = huella
    if total > PIXELES_TOTAL:
        raise ErrorPdf("Las imágenes del diseño son demasiado grandes en conjunto. Usa fotos más pequeñas.", 413, "IMAGEN")

    hoja = diseno.get("pageKey")
    identidad = json.dumps(
        {"version": 2, "params": params, "art": art, "imagenes": huellas},
        sort_keys=True, ensure_ascii=False, separators=(",", ":"),
    )
    limpio = {"params": params, "art": art, "images": images, "pageKey": hoja if hoja in HOJAS else "carta"}
    return limpio, hashlib.sha256(identidad.encode("utf-8")).hexdigest()


def nombre_archivo(limpio: dict) -> str:
    p = limpio["params"]
    return "caja-funko-%dx%dx%d.pdf" % tuple(int(p[k] + 0.5) for k in ("width", "height", "depth"))


# --- Turnos: un cliente no puede acaparar el servidor ---

_LUGARES = threading.BoundedSemaphore(SIMULTANEOS)
_TURNOS = threading.Lock()
_ocupados: set[str] = set()
_hechos: dict[str, list[float]] = {}


@contextmanager
def turno(perfil_id: str):
    """Un PDF a la vez por cliente y SIMULTANEOS en total. Se pide antes de leer el diseño, que puede pesar mucho."""
    with _TURNOS:
        if perfil_id in _ocupados:
            raise ErrorPdf("Ya estamos preparando un PDF tuyo. Espera a que termine.", 429, "OCUPADO")
        _ocupados.add(perfil_id)
    try:
        if not _LUGARES.acquire(timeout=ESPERA_MAX):
            raise ErrorPdf("Hay muchos PDF en proceso. Inténtalo en un minuto; no se gastó ningún uso.", 503, "OCUPADO")
        try:
            yield
        finally:
            _LUGARES.release()
    finally:
        with _TURNOS:
            _ocupados.discard(perfil_id)


def contar_pdf(perfil_id: str) -> None:
    ahora = time.time()
    with _TURNOS:
        recientes = [t for t in _hechos.get(perfil_id, []) if ahora - t < POR_CLIENTE_VENTANA]
        if len(recientes) >= POR_CLIENTE_MAX:
            _hechos[perfil_id] = recientes
            raise ErrorPdf("Descargaste muchos PDF seguidos. Espera unos minutos; no se gastó ningún uso.", 429, "ESPERA")
        _hechos[perfil_id] = recientes + [ahora]


# --- Dibujo ---

def _node() -> str:
    return os.environ.get("CAJAS_NODE") or shutil.which("node") or ""


def falta_generador() -> str:
    """Texto con lo que falta para dibujar PDF, o vacío si está completo."""
    if not _node():
        return "falta Node.js"
    if not (GENERADOR.parent / "node_modules" / "@napi-rs" / "canvas").is_dir():
        return "falta ejecutar 'npm ci' en cajas-generador"
    return ""


def dibujar(limpio: dict) -> bytes:
    comando = [_node(), "--expose-gc", "--max-old-space-size=768", str(GENERADOR)]
    # Entorno mínimo: el proceso que abre imágenes ajenas no recibe la clave ni otros datos del servidor.
    entorno = {k: os.environ[k] for k in ("PATH", "SystemRoot", "TEMP", "TMP") if k in os.environ}
    entorno.update(NODE_ENV="production", CAJAS_LADO_MAX=str(LADO_MAX), CAJAS_PIXELES_MAX=str(PIXELES_MAX))
    opciones = {}
    if os.name == "posix":
        if shutil.which("nice"):
            comando = ["nice", "-n", "10", *comando]
        if os.geteuid() == 0:
            opciones.update(user=65534, group=65534, extra_groups=[])
    else:
        opciones["creationflags"] = subprocess.CREATE_NO_WINDOW
    fallo = ErrorPdf("No se pudo preparar el PDF. No se gastó ningún uso. Inténtalo de nuevo.", 500, "GENERADOR")
    try:
        proceso = subprocess.run(
            comando, input=json.dumps(limpio).encode("utf-8"), capture_output=True,
            timeout=SEGUNDOS_MAX, env=entorno, cwd=str(GENERADOR.parent), **opciones,
        )
    except subprocess.TimeoutExpired:
        raise ErrorPdf("El PDF tardó demasiado y se canceló. No se gastó ningún uso.", 503, "TIEMPO")
    except OSError as err:
        print("Generador de PDF:", err)
        raise fallo
    if proceso.returncode == 0 and proceso.stdout.startswith(b"%PDF-"):
        return proceso.stdout
    try:
        detalle = json.loads(proceso.stderr.decode("utf-8"))
    except ValueError:
        detalle = {}
    if detalle.get("codigo") in ("TEXTO", "IMAGEN"):
        raise ErrorPdf(str(detalle.get("error")), 400, detalle["codigo"])
    print("Generador de PDF: salida", proceso.returncode, str(detalle.get("error") or proceso.stderr[-500:])[:1500])
    raise fallo
