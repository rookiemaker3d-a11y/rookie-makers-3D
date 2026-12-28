# App de cajas para clientes. Contexto: raíz del repo (docker-compose).
FROM node:22-bookworm-slim AS generador
WORKDIR /generador
COPY cajas-generador/package.json cajas-generador/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv/cajas-venta
COPY cajas-venta/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=generador /usr/local/bin/node /usr/local/bin/node
COPY cajas-generador /srv/cajas-generador
COPY --from=generador /generador/node_modules /srv/cajas-generador/node_modules
# El PDF usa el mismo dibujo que el editor del personal.
COPY cajas-funko/js /srv/cajas-funko/js
COPY cajas-funko/vendor/qrcode.js /srv/cajas-funko/vendor/qrcode.js
COPY cajas-venta /srv/cajas-venta
# El generador corre sin permisos de administrador y necesita poder leer su código.
RUN chmod -R a+rX /srv && cd /srv/cajas-generador && node -e "import('@napi-rs/canvas').then(m => m.createCanvas(8, 8).toBuffer('image/png'))"
EXPOSE 8091
CMD ["python", "servidor.py"]
