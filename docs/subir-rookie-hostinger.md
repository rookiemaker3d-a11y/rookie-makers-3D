# Subir Rookie a Hostinger: ERP y app de cajas juntos

> **Versión que se sube: `f5c67f8`.** Es la que se probó completa. No subas otra aunque la rama tenga cambios más nuevos.

Todo se baja desde GitHub, así que **desde tu PC no hay que subir archivos**.

Copia un bloque, pégalo, presiona Enter y espera a que termine antes de pasar al siguiente. Si algo no coincide con lo que dice la guía, detente y mándame lo que salió. Nunca pegues en el chat el contenido de `.env`.

## Antes de empezar

- El ERP y la app de cajas para clientes suben juntos. La app de cajas empieza vacía: las cuentas de tu PC no se copian. Créalas de nuevo en el ERP (paso 8).
- Hazlo cuando nadie esté usando el ERP. Se corta un momento al cambiar de versión.
- Ten a la mano tu teléfono con el autenticador y tu correo. El ERP te los puede pedir al entrar.

| Dirección | Quién la sirve | Qué hacer |
|---|---|---|
| `api.rookiemakers3d.com/app/` (la abre el botón de acceso de tu web) | Hostinger | Pasos 1 a 8 |
| `www.rookiemakers3d.com/app/` | Vercel, desde la rama `main` | Paso 9 |
| `www.rookiemakers3d.com` (la web pública) | Vercel | Nada, no cambia |

Las dos direcciones del ERP usan los mismos datos, que están en Hostinger. Por eso Hostinger va primero.

## 1. Entrar al servidor

**EN TU PC** (PowerShell):

```bash
ssh root@187.124.234.72
```

Si no conecta, entra a hPanel de Hostinger → VPS → tu servidor → Terminal.

Todo lo que sigue, hasta el paso 7, es **EN EL SERVIDOR**.

## 2. Revisar que todo esté encendido

```bash
cd /root/rookie-makers-3D
docker compose ps
curl -sS http://localhost:8080/api/health; echo
curl -sS https://api.rookiemakers3d.com/api/health; echo
```

Bien: `db`, `backend` y `frontend` dicen `Up`, y salen dos veces `{"status":"ok"}`.

**Si la primera responde y la segunda dice 530 o 1033**, el ERP está bien y lo que falló es el túnel de Cloudflare. Mira cómo está instalado:

```bash
systemctl is-active cloudflared; systemctl is-enabled cloudflared
docker ps -a --format '{{.Names}}  {{.Status}}' | grep -i -E 'cloudflared|tunnel'
```

Si es un servicio (sale `inactive`, `failed` o `disabled`), enciéndelo y déjalo automático:

```bash
systemctl enable cloudflared && systemctl restart cloudflared
```

Si salió un contenedor, cambia `NOMBRE` por el nombre que apareció:

```bash
docker update --restart unless-stopped NOMBRE && docker restart NOMBRE
```

No pegues en el chat el resultado de `systemctl status cloudflared`: puede mostrar la llave del túnel.

Ahora revisa si hay cambios hechos a mano en el servidor:

```bash
cd /root/rookie-makers-3D
git status --short
git log -1 --oneline
df -h /
free -h
```

- `git status` no debe mostrar nada. Si aparece alguna línea, **detente** y mándamela. No uses `git reset` ni `git clean`.
- `git log` debería decir `0963be5`.
- En `df`, la columna `Avail` debe tener 10G o más. Si hay menos, detente y avísame.
- En `free`, en la fila `Mem`, la columna `available` debería tener 1.5Gi o más. La app de cajas usa memoria solo mientras arma un PDF. Si hay menos, avísame antes de seguir.

## 3. Revisar la clave, la base y el correo

La versión nueva **no arranca** si `SECRET_KEY` tiene menos de 32 letras. Este bloque lo revisa sin mostrar contraseñas ni cambiar nada:

```bash
cd /root/rookie-makers-3D
docker compose run --rm --no-deps -T backend python - <<'FIN'
import asyncio, asyncpg, os, smtplib
e = os.environ
s = e.get("SECRET_KEY", "").strip()
print("CLAVE:", "BIEN" if len(s) >= 32 and not s.startswith("cambiar-") else "MAL, haz el paso 3B")
async def base():
    c = await asyncpg.connect(e["DATABASE_URL"].replace("+asyncpg", ""), ssl=False, timeout=15)
    print("BASE: BIEN,", await c.fetchval("select count(*) from users"), "usuarios")
    await c.close()
try:
    asyncio.run(base())
except Exception as x:
    print("BASE: MAL", type(x).__name__)
u = e.get("SMTP_USER", "").strip()
p = e.get("SMTP_PASSWORD", "").strip().strip('"').strip("'").replace(" ", "")
if not (u and p):
    print("CORREO: SIN CONFIGURAR, el ERP no pedira codigo por correo")
else:
    try:
        with smtplib.SMTP(e["SMTP_HOST"], int(e["SMTP_PORT"]), timeout=20) as m:
            m.starttls()
            m.login(u, p)
        print("CORREO: BIEN")
    except Exception as x:
        print("CORREO: MAL", type(x).__name__)
FIN
```

- `CLAVE: BIEN`: sigue al paso 3C y **no cambies la clave**.
- `BASE: MAL` o `CORREO: MAL`: **no subas todavía**. Sin correo, nadie podría recibir el código para entrar.
- `CLAVE: MAL`: haz primero el paso 4, luego el 3B, el 3C y otra vez el paso 4.

### 3B. Solo si salió `CLAVE: MAL`

Crea una clave nueva y la guarda sin mostrarla:

```bash
cd /root/rookie-makers-3D
sed -i '/^SECRET_KEY=/d' .env
printf '\nSECRET_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
grep -c '^SECRET_KEY=' .env
```

Debe salir `1`. Con la clave nueva se cierran todas las sesiones, y el número completo de las tarjetas guardadas de los vendedores solo se podrá leer con la clave anterior, que queda guardada en el paso 4. Las contraseñas y los autenticadores siguen iguales.

### 3C. Crear la clave de la app de cajas

Protege los datos de Google Authenticator de tus clientes. Se crea una sola vez y no se muestra:

```bash
cd /root/rookie-makers-3D
grep -q '^CAJAS_VENTA_TOTP_KEY=.' .env || printf '\nCAJAS_VENTA_TOTP_KEY=%s\n' "$(openssl rand -base64 32 | tr '+/' '-_')" >> .env
grep -c '^CAJAS_VENTA_TOTP_KEY=.' .env
```

Debe salir `1`. Si repites el bloque no la cambia. **No la borres ni la cambies después**: los clientes que estén a la mitad de su primer acceso tendrían que empezar otra vez.

## 4. Respaldar

Hazlo antes de subir. **No lo repitas después de subir**, porque reemplazaría la versión anterior guardada. Si pasan días antes de subir, repítelo justo antes del paso 5.

Los datos quedan en `/root/respaldos-rookie` y las claves aparte, en `/root/claves-rookie`.

```bash
cd /root/rookie-makers-3D
R=/root/respaldos-rookie/$(date +%Y%m%d-%H%M%S)
mkdir -p "$R" /root/claves-rookie && chmod 700 /root/respaldos-rookie /root/claves-rookie "$R"
echo "$R" > /root/respaldos-rookie/ultimo.txt
cp -a .env "/root/claves-rookie/$(basename "$R").env"
for f in backend/database_url.txt backend/rookie_erp.db cajas-venta/config-transferencia.json; do [ -f "$f" ] && cp -a --parents "$f" "$R/"; done
(git symbolic-ref --short -q HEAD || git rev-parse HEAD) > "$R/rama.txt"
docker compose exec -T db pg_dump -U rookie -d rookie_erp -Fc < /dev/null > "$R/base.dump"
docker compose exec -T backend tar czf - -C /app uploads web-assets < /dev/null > "$R/archivos.tgz"
[ -z "$(docker compose ps -q cajas 2>/dev/null)" ] || docker compose exec -T cajas tar czf - -C /datos-cajas . < /dev/null > "$R/cajas.tgz"
```

La primera vez no se crea `cajas.tgz`, porque la app de cajas todavía no está en el servidor.

Guarda también la versión que hoy funciona, para poder regresar rápido:

```bash
cd /root/rookie-makers-3D
docker tag "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q backend)")" rookie-respaldo-backend:antes
docker tag "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q frontend)")" rookie-respaldo-frontend:antes
```

Comprueba el respaldo:

```bash
cd /root/rookie-makers-3D
R=$(cat /root/respaldos-rookie/ultimo.txt)
ls -lh "$R" /root/claves-rookie
docker compose exec -T db pg_restore -l < "$R/base.dump" | grep -c 'TABLE DATA'
tar tzf "$R/archivos.tgz" | wc -l
docker images | grep rookie-respaldo
```

Bien: `base.dump`, `archivos.tgz` y el archivo que termina en `.env` no pesan 0, los dos números son mayores que 0 y salen dos imágenes `rookie-respaldo`. Si no, **detente aquí**.

Opcional, **EN TU PC**, en otra ventana de PowerShell, para tener una copia fuera del servidor. Contiene datos de clientes; no la compartas:

```bash
scp -r root@187.124.234.72:/root/respaldos-rookie "$HOME\Desktop\respaldos-rookie"
```

Las claves guárdalas en otro lugar, por ejemplo en una memoria USB, no junto a los datos. Cambia `E:` por la letra de tu memoria:

```bash
scp -r root@187.124.234.72:/root/claves-rookie "E:\claves-rookie"
```

## 5. Bajar la versión nueva

```bash
cd /root/rookie-makers-3D
git fetch origin +refs/heads/cursor/rookbooks-escritorio-ce38:refs/remotes/origin/cursor/rookbooks-escritorio-ce38
git checkout -B cursor/rookbooks-escritorio-ce38 f5c67f8919b1e145b3392438977fea8a0f25f2bf
git log -1 --oneline
```

Debe empezar con `f5c67f8`. Si no coincide, o sale `error: Your local changes`, detente y avísame.

Este cambio quita del servidor `backend/database_url.txt` y `backend/rookie_erp.db`. Es normal: el ERP en línea no los usa y ya quedaron en el respaldo.

## 6. Construir y encender

Construir tarda varios minutos y el ERP actual sigue funcionando mientras tanto:

```bash
cd /root/rookie-makers-3D
docker compose build backend cajas frontend && echo CONSTRUIDO
```

Solo si al final dice `CONSTRUIDO`, enciende el backend:

```bash
cd /root/rookie-makers-3D
docker compose up -d --no-deps backend
sleep 20
docker compose logs backend --tail 15
```

Debe decir `Application startup complete`. La base de datos se actualiza sola en este momento. Si dice `SECRET_KEY no es válida` u otro error, ve a **Regresar a la versión anterior**.

Si salió bien, enciende la app de cajas:

```bash
cd /root/rookie-makers-3D
docker compose up -d --no-deps cajas
sleep 45
docker compose ps cajas
docker compose logs cajas --tail 5
```

Debe decir `Up` y `(healthy)`, y abajo `Cajas para vender en http://0.0.0.0:8091/`. Esa dirección es interna: no se abre desde internet. Si dice `Falta CAJAS_VENTA_TOTP_KEY`, haz el paso 3C y repite este bloque. Si falla por otra cosa, mándame lo que salió; el ERP puede seguir, porque no depende de esta app.

Por último, enciende las pantallas:

```bash
cd /root/rookie-makers-3D
docker compose up -d --no-deps --force-recreate frontend
sleep 5
docker compose ps
```

`backend`, `cajas`, `db` y `frontend` deben decir `Up`.

## 7. Comprobar

```bash
curl -sS https://api.rookiemakers3d.com/api/health; echo
curl -sS -o /dev/null -w '%{http_code}\n' https://api.rookiemakers3d.com/api/rookbooks
curl -sS https://api.rookiemakers3d.com/cajas-venta-api/salud; echo
curl -sS -o /dev/null -w '%{http_code}\n' https://api.rookiemakers3d.com/cajas-venta/
curl -sS -o /dev/null -w '%{http_code}\n' https://api.rookiemakers3d.com/cajas-venta/dueno.html
curl -sS -o /dev/null -w '%{http_code}\n' https://api.rookiemakers3d.com/app/cajas-funko/js/pdf-export.js
```

Bien, en este orden:

1. `{"status":"ok"}`: el ERP responde. 
2. `401`: ya está la versión nueva. Un `404` significa que sigue la anterior.
3. `{"ok": true}`: la app de cajas responde. Un `502` significa que está apagada.
4. `200`: la app de cajas abre.
5. `404`: el panel del dueño no se ve desde internet.
6. `401`: el editor del personal pide sesión del ERP.

Luego, **EN TU PC**, abre https://api.rookiemakers3d.com/app/ y presiona Ctrl+F5:

1. Entra con tu cuenta.
2. Revisa que estén tus clientes, cotizaciones y ventas.
3. Abre **RookBooks** y **Cajas Funko** desde el menú.
4. En **Cajas Funko** descarga un PDF. Debe salir igual que siempre, sin marca de agua y sin gastar usos.
5. Pide a un vendedor que entre y revise sus datos.

## 8. Probar la app de cajas con un cliente de prueba

**EN TU PC**, en el ERP:

1. Abre **Perfiles y suscripción → Clientes de la app de cajas** y presiona **Crear cuenta de cliente**. Usa un correo tuyo y una contraseña temporal. Debe decir que falta su primer acceso.
2. Presiona **+5 usos**.
3. Abre una ventana de incógnito en https://api.rookiemakers3d.com/app/login/cajas y entra con esa cuenta. Debe salir un código QR.
4. Escanéalo con Google Authenticator, escribe el código y elige una contraseña nueva. Debe abrir **Mis diseños** con 5 usos.
5. Crea un diseño, sube una foto y revisa la vista previa: debe tener la marca «VISTA PREVIA · ROOKIE MAKERS 3D» en todas las caras.
6. Presiona **Descargar PDF** y acepta. Puede tardar hasta un minuto. El PDF debe salir **sin** la marca, con 3 hojas, y deben quedar 4 usos.
7. Descárgalo otra vez sin cambiar nada: siguen 4 usos. Cambia el número y descárgalo: quedan 3.
8. Imprime una hoja al 100 % y mide una cara con regla antes de vender.

Cuando esté bien, crea ahí las cuentas de tus clientes reales y desactiva la de prueba.

## 9. Actualizar el ERP de www (Vercel)

Hazlo solo cuando los pasos 7 y 8 estén bien. Es **EN TU NAVEGADOR**, sin comandos:

1. Entra a https://vercel.com y abre el proyecto `rookie-makers-3-d`.
2. Abre **Deployments** y busca el de la rama `cursor/rookbooks-escritorio-ce38` con el código `f5c67f8`, el mismo del paso 5. No elijas otro aunque sea más nuevo. Dice `Preview` y `Ready`.
3. Presiona **⋯** → **Promote to Production** → confirma.
4. Cuando termine, abre https://www.rookiemakers3d.com/app/ y presiona Ctrl+F5.
5. Entra también a https://www.rookiemakers3d.com/app/login/cajas con el cliente de prueba y descarga un PDF con una foto grande.

El punto 5 no se pudo probar antes. Si ahí falla la descarga, da a tus clientes la dirección `https://api.rookiemakers3d.com/app/login/cajas`, que no pasa por Vercel, y avísame.

Si algo sale mal ahí: en la página del proyecto, **Instant Rollback** y elige la versión anterior.

Vercel publica `main` cada vez que `main` cambia. Mientras esta rama no se una a `main`, cualquier cambio en `main` regresaría la versión vieja en www. Cuando compruebes que todo está bien, dime y preparo la unión.

## Regresar a la versión anterior

**EN EL SERVIDOR**. No borra nada de lo capturado después de subir.

La app de cajas se apaga, porque la versión anterior no la tiene. Sus cuentas, diseños y usos se quedan guardados para cuando vuelvas a subir. **Nunca uses `docker compose down -v`**: eso sí borra los datos.

```bash
cd /root/rookie-makers-3D
docker compose rm -sf cajas
```

Luego prepara los autenticadores del ERP. La versión nueva los guarda cifrados y la anterior no sabe leerlos; si te saltas esto, varias personas no podrán entrar:

```bash
cd /root/rookie-makers-3D
docker compose stop backend
docker compose run --rm --no-deps -T backend python - <<'FIN'
import asyncio
from sqlalchemy import select
from app.database import AsyncSessionLocal
from app.models import User
from app.mfa_crypto import open_mfa_secret
async def main():
    async with AsyncSessionLocal() as db:
        n = 0
        for u in (await db.execute(select(User))).scalars():
            if (u.mfa_secret or "").startswith("enc:"):
                claro = open_mfa_secret(u.mfa_secret)
                if claro:
                    u.mfa_secret = claro
                    n += 1
        await db.commit()
        print("Autenticadores listos:", n)
asyncio.run(main())
FIN
```

Si el backend nuevo nunca llegó a encender, este bloque puede dar error. En ese caso no hay nada que preparar; sigue.

```bash
cd /root/rookie-makers-3D
R=$(cat /root/respaldos-rookie/ultimo.txt)
docker tag rookie-respaldo-backend:antes "$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -aq backend)")"
docker tag rookie-respaldo-frontend:antes "$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -aq frontend)")"
git checkout "$(cat "$R/rama.txt")"
docker compose up -d --no-deps --no-build --force-recreate backend
sleep 20
docker compose up -d --no-deps --no-build --force-recreate frontend
sleep 5
curl -sS http://localhost:8080/api/health; echo
```

Bien: sale `{"status":"ok"}`. Entra al ERP y revisa tus datos.

Para subir otra vez la versión nueva, repite los pasos 5, 6 y 7. **No repitas el 4.**

Si ya habías hecho el paso 9, usa también **Instant Rollback** en Vercel.

### Último recurso: recuperar la base completa

Úsalo solo si los datos quedaron dañados y después de regresar a la versión anterior. **Se pierde todo lo capturado después del respaldo**, también en n8n, que usa la misma base. Avísame antes.

```bash
cd /root/rookie-makers-3D
R=$(cat /root/respaldos-rookie/ultimo.txt)
docker compose stop backend n8n
docker compose exec -T db pg_restore -U rookie -d rookie_erp --clean --if-exists --single-transaction < "$R/base.dump" && echo RECUPERADA
docker compose start backend n8n
docker compose restart frontend
```

## Respaldar y recuperar la app de cajas

Haz este respaldo una vez por semana y antes de cada actualización. No apaga nada:

```bash
cd /root/rookie-makers-3D
C=/root/respaldos-rookie/cajas-$(date +%Y%m%d-%H%M%S).tgz
docker compose exec -T cajas tar czf - -C /datos-cajas . < /dev/null > "$C"
tar tzf "$C" | grep tienda.json
ls -lh "$C"
```

Debe salir `./tienda.json` y el archivo no debe pesar 0. La clave ya está en `/root/claves-rookie`.

Para recuperar el respaldo más nuevo. **Se pierden las cuentas, usos y descargas posteriores a ese respaldo.** Avísame antes:

```bash
cd /root/rookie-makers-3D
C=$(ls -t /root/respaldos-rookie/cajas-*.tgz | head -1); echo "$C"
docker compose stop cajas backend
docker compose run --rm --no-deps -T cajas tar xzf - -C /datos-cajas < "$C" && echo RECUPERADA
docker compose start backend cajas
```

## Qué cambia para tu gente

- Las sesiones abiertas siguen si no cambiaste la clave. Las nuevas duran 12 horas en lugar de 7 días.
- El ERP olvida los equipos recordados. En su próxima entrada, cada persona necesita su autenticador y, si el correo está configurado, el código que le llega.
- Si varias personas entran a la vez puede salir «Demasiados intentos». Esperen un minuto; el límite es para todos juntos.
- Cada vendedor ve solo sus clientes: los que él registre o los que estén en sus cotizaciones, ventas o servicios. Los demás no se borran; el administrador los ve todos.
- El inventario lo ven el administrador y cada diseñador (solo lo suyo). El vendedor de ventas lo verá vacío.
- Solo el administrador cambia el costo de los materiales.

## Qué puede fallar y qué paso lo cubre

| Riesgo | Paso |
|---|---|
| `SECRET_KEY` corta o de ejemplo: el backend no enciende | 3 y 3B |
| Cambiar `SECRET_KEY` después de subir: se pierden los autenticadores cifrados | No la cambies después del paso 6 |
| Certificado de Postgres: no afecta, la base es el contenedor `db` y no usa certificado. Solo fallaría con `DB_FORCE_SSL` o una base externa | 3 y registros del 6 |
| Cambios en la base: agrega una columna a clientes y amplía la del autenticador. No borra datos | 4 y 6 |
| Archivos que git quita del servidor | 4 y 5 |
| Falta la clave de la app de cajas: esa app no enciende, el ERP sí | 3C y 6 |
| Perder `CAJAS_VENTA_TOTP_KEY`: quien no terminó su primer acceso vincula el teléfono otra vez; los demás entran igual | 3C y 4 |
| PDF lento o servidor cargado: se arma uno a la vez y con memoria limitada; los demás esperan su turno. Si uno falla, no gasta usos | 8 |
| Subidas pesadas por www (Vercel) | 9 |
| Regresar con autenticadores ya cifrados | Regresar a la versión anterior |
| Correo caído: nadie recibe el código | 3 |
| Mercado Pago: si `MP_WEBHOOK_SECRET` está en `.env`, ahora se revisa la firma. Una clave equivocada rechazaría los avisos de pago | Haz un pago de prueba después del 7 |
| Pedidos de la web: máximo 8 cada 10 minutos entre todos los visitantes | Avísame si esperas muchos pedidos |

En www, si recargas la pantalla de Cajas Funko o RookBooks, puede abrirse sola y sin el menú del ERP. Vuelve a entrar desde el menú. En la dirección de Hostinger no pasa.

No sigas la guía vieja `ACTUALIZAR-HOSTINGER.md` para esta versión: su `git pull` no trae esta rama y no reconstruye las pantallas.

La contraseña de base que estaba en `database_url.txt` sigue visible en el historial público de GitHub. Si esa base todavía existe, cambia su contraseña. No detiene esta subida.

## Antes de vender: el código está público en GitHub

El repositorio se puede ver sin cuenta, y ahí está el editor del personal, que arma el PDF sin marca y sin contar usos. Alguien que sepa buscarlo podría usarlo gratis. En el servidor ya pide sesión, pero en GitHub no.

Para cerrarlo hay que hacer privado el repositorio (**GitHub → Settings → General → Danger Zone → Change visibility**). Antes hay que darle al servidor permiso para bajarlo, o el paso 5 dejará de funcionar. Hazlo después de subir y avísame para preparar ese permiso.

Tampoco se puede impedir del todo que alguien con conocimientos técnicos modifique la vista previa en su propio navegador para quitarle la marca a sus propias imágenes. La app no ofrece ese camino.

## Qué se probó

Con la versión `f5c67f8`:

- Pasaron las 56 pruebas del backend y la construcción de la página para Vercel. Vercel ya tiene lista su vista previa.
- En Docker, en una PC con Windows, con una base Postgres nueva y datos inventados, se corrieron los bloques de los pasos 3, 3B, 3C, 4, 5, 6 y 7, el regreso a la versión anterior, la recuperación de la base completa, la nueva subida y el respaldo y recuperación de la app de cajas. Solo se cambiaron las carpetas, los puertos y los nombres de las imágenes, y se quitó n8n.
- Al final seguían los 2 usuarios, 25 clientes, 25 cotizaciones y un archivo. El jefe entró con su contraseña y su autenticador de antes.
- Desde el ERP se creó un cliente, hizo su primer acceso y descargó un PDF real desde el navegador: gastó un uso. Volver a descargarlo no costó. Seis descargas al mismo tiempo gastaron uno, y las que fallaron no gastaron. Todo siguió ahí después de reiniciar y de reconstruir.
- Se revisaron las pantallas de entrada, primer acceso, editor, descarga y Mis diseños en modo claro y oscuro, en computadora, tableta y celular de 360 y 390 píxeles, de pie y acostado. Fue en Chrome simulando el toque, no en un celular real ni en Safari.

Con versiones anteriores que tienen el mismo código de PDF:

- El PDF del servidor se comparó con el del editor del personal en 13 diseños: todos los tamaños, caja personalizada, zoom y posición. Las medidas de las hojas y de las piezas son iguales. Solo cambian unos puntos en los bordes de las letras y figuras (menos del 1 %), porque el servidor usa Liberation Sans, que mide lo mismo que Arial.
- Una caja normal tardó unos 5 segundos. La más grande, con nueve fotos de 9 millones de píxeles, tardó 46 y usó 1.1 GB. En un servidor lento ese caso extremo puede pasar de 60 segundos: sale un aviso y no gasta el uso.

No se pudo probar: tu servidor, tu `.env`, el tamaño de tu base, el correo real, el túnel de Cloudflare, Mercado Pago, los contenedores de n8n y Ollama, `ssh`, `scp`, la página ya publicada en Vercel, ni la impresión en papel.

