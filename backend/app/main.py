from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import BaseHTTPMiddleware
import os

from app.config import get_settings
from app.database import init_db
from app.middleware.security import SecurityHeadersMiddleware, LoginRateLimitMiddleware
from app.scheduler_notificaciones import start_scheduler
from app import models  # noqa: F401 - asegura que todas las tablas (incl. app_settings, audit_log) estén registradas antes de init_db
from app.api.auth_routes import router as auth_router
from app.api.calculator_routes import router as calculator_router
from app.api.dashboard_routes import router as dashboard_router
from app.api.productos_routes import router as productos_router
from app.api.cotizaciones_routes import router as cotizaciones_router
from app.api.pdf_routes import router as pdf_router
from app.api.clientes_routes import router as clientes_router
from app.api.vendedores_routes import router as vendedores_router
from app.api.servicios_routes import router as servicios_router
from app.api.stl_routes import router as stl_router
from app.api.videos_routes import router as videos_router
from app.api.inventario_routes import router as inventario_router
from app.api.inventario_filamento_routes import router as inventario_filamento_router
from app.api.materiales_filamento_routes import router as materiales_filamento_router
from app.api.pagina_publica_routes import router as pagina_publica_router
from app.api.whatsapp_routes import router as whatsapp_router
from app.api.asistente_routes import router as asistente_router
from app.api.alertas_routes import router as alertas_router
from app.api.alarmas_proceso_routes import router as alarmas_proceso_router
from app.api.rookbooks_routes import router as rookbooks_router
from app.api.suscripciones_routes import router as suscripciones_router
from app.api.web_assets_routes import router as web_assets_router
from app.api.web_gallery_routes import router as web_gallery_router
from app.api.ventas_routes import router as ventas_router
from app.api.compras_routes import router as compras_router
from app.api.catalogo_routes import router as catalogo_router
from app.api.clientes_cajas_routes import router as clientes_cajas_router

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    # Las copias de prueba no envían recordatorios automáticos a clientes reales.
    scheduler = None if settings.local_copy_dir else start_scheduler()
    yield
    if scheduler:
        scheduler.shutdown(wait=False)


app = FastAPI(
    title=settings.app_name,
    description="Mini ERP - Rookie Makers 3D",
    lifespan=lifespan,
)
# CORS: en Render poner CORS_ORIGINS=https://tu-app.vercel.app o CORS_ORIGINS=* para permitir todos
_raw = (settings.cors_origins or "").strip()
if _raw == "*":
    origins = ["*"]
else:
    origins = [o.strip() for o in _raw.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True if origins != ["*"] else False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(LoginRateLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)


class DocsLocalesMiddleware(BaseHTTPMiddleware):
    """La documentación OpenAPI solo se sirve en esta PC."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if path in ("/docs", "/redoc", "/openapi.json") or path.startswith("/docs/"):
            host = request.client.host if request.client else ""
            if host not in ("127.0.0.1", "::1", "localhost"):
                return JSONResponse({"detail": "No encontrado"}, status_code=404)
        return await call_next(request)


app.add_middleware(DocsLocalesMiddleware)

app.include_router(auth_router, prefix="/api")
app.include_router(calculator_router, prefix="/api")
app.include_router(dashboard_router, prefix="/api")
app.include_router(productos_router, prefix="/api")
app.include_router(cotizaciones_router, prefix="/api")
app.include_router(pdf_router, prefix="/api")
app.include_router(clientes_router, prefix="/api")
app.include_router(vendedores_router, prefix="/api")
app.include_router(servicios_router, prefix="/api")
app.include_router(stl_router, prefix="/api")
app.include_router(videos_router, prefix="/api")
app.include_router(inventario_router, prefix="/api")
app.include_router(inventario_filamento_router, prefix="/api")
app.include_router(materiales_filamento_router, prefix="/api")
app.include_router(pagina_publica_router, prefix="/api")
app.include_router(whatsapp_router, prefix="/api")
app.include_router(asistente_router, prefix="/api")
app.include_router(alertas_router, prefix="/api")
app.include_router(alarmas_proceso_router, prefix="/api")
app.include_router(rookbooks_router, prefix="/api")
app.include_router(suscripciones_router, prefix="/api")
app.include_router(web_assets_router, prefix="/api")
app.include_router(web_gallery_router, prefix="/api")
app.include_router(ventas_router, prefix="/api")
app.include_router(compras_router, prefix="/api")
app.include_router(catalogo_router, prefix="/api")
app.include_router(clientes_cajas_router, prefix="/api")

# Archivos estáticos subidos por admin (volumen docker recomendado)
from app.copia_local import assets_override

_assets_dir = assets_override() or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web-assets"))
os.makedirs(_assets_dir, exist_ok=True)
app.mount("/web-assets", StaticFiles(directory=_assets_dir), name="web-assets")


@app.get("/")
def root(request: Request):
    host = request.client.host if request.client else ""
    payload = {"app": settings.app_name}
    if host in ("127.0.0.1", "::1", "localhost"):
        payload["docs"] = "/docs"
    return payload


@app.get("/api/health")
def health():
    """Público: para comprobar que el backend responde (p. ej. desde Vercel)."""
    return {"status": "ok"}
