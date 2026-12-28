# Cajas para vender

Copia del editor de cajas para clientes externos. No es el menú del ERP.

El personal sigue usando **Cajas Funko** en el ERP, ruta `/cajas-funko`. Esa carpeta y ese menú no cambian.

## Abrirla en esta PC

```bat
abrir.bat
```

O:

```bat
python servidor.py
```

Luego abre [http://127.0.0.1:8091/](http://127.0.0.1:8091/). Así, el servidor solo escucha en esta PC.

En producción corre en Docker (servicio `cajas` de `docker-compose.yml`), sin puerto propio: se entra por el dominio del ERP, en `/cajas-venta/`. Los pasos están en `docs/subir-rookie-hostinger.md`.

## Qué hace

- Solo el administrador del ERP puede crear y administrar cuentas de clientes, en **Perfiles y suscripción → Clientes de la app de cajas**. También puede hacerlo desde la sección **Clientes** de `/dueno.html`. Ambas usan las mismas cuentas. Los clientes entran con la cuenta que recibieron; el registro público está desactivado.
- La contraseña que pone el administrador es temporal. En su primer acceso, el cliente vincula **Google Authenticator** (código QR o clave manual), escribe el código y elige su contraseña. Hasta terminar, el servidor no le permite nada más. Se hace una sola vez, y otra vez si el administrador le cambia la contraseña. Las cuentas creadas antes de este cambio siguen entrando igual.
- El administrador da **usos** a cada cliente en el ERP: 5, 10, 20 o la cantidad que escriba. También puede quitar los que no se han gastado. Las cuentas empiezan con cero.
- Descargar el PDF de un diseño gasta 1 uso. Volver a descargar el mismo diseño sin cambios es gratis; si cambia, gasta otro. Sin usos, el cliente puede entrar, ver y editar, pero no descargar.
- Los pagos se hacen fuera de la app. Las pantallas y rutas de precio, ofertas y transferencia están apagadas con `PAGOS_EN_APP = False` en `servidor.py` y en `backend/app/api/clientes_cajas_routes.py`. El código y los registros se conservan. Un diseño que ya estaba marcado como pagado conserva una descarga sin gastar usos.

## El PDF final

- Lo arma el servidor con `cajas-generador/`, que usa el mismo dibujo y las mismas medidas que el editor del personal (`cajas-funko/js`). El navegador del cliente ya no trae ningún generador de PDF.
- El servidor revisa el diseño, arma el PDF y cuenta el uso en la misma operación. Reconoce el diseño por su contenido, no por un dato que mande el navegador. Si el PDF falla, no se gasta nada.
- Lo que el cliente ve es una vista previa en baja resolución y con marca de agua. El archivo de proyecto que puede guardar solo trae sus propias imágenes y ajustes.
- Límites: 45 MB por diseño, 25 MB y 8000 píxeles por lado en cada imagen, 100 millones de píxeles entre todas, un PDF a la vez por cliente y uno en total en el servidor (dos en esta PC). Se cambian con `CAJAS_PDF_CUERPO_MB`, `CAJAS_PDF_SEGUNDOS` y `CAJAS_PDF_SIMULTANEOS`.

**Límite conocido:** el código de la vista previa corre en el navegador. Alguien con conocimientos técnicos podría modificarlo para dibujar sus propias imágenes sin marca y en más resolución. La app no ofrece ese camino, pero ningún editor que dibuje en el navegador puede impedirlo del todo.

## Requisitos

```bat
python -m pip install -r requirements.txt
cd ..\cajas-generador
npm ci
```

El generador de PDF necesita Node 20 o más nuevo.

`cryptography` cifra la clave de Google Authenticator de cada cliente mientras está guardada. La clave de cifrado se crea sola en `%LOCALAPPDATA%\RookieERP\cajas-venta-totp.key`, fuera de `data/`; también se puede dar en la variable `CAJAS_VENTA_TOTP_KEY`. Si se pierde, los clientes que ya terminaron su primer acceso siguen entrando igual, y a los que no, se les muestra un código nuevo.

El dueño entra en [http://127.0.0.1:8091/dueno.html](http://127.0.0.1:8091/dueno.html) y crea un PIN la primera vez. El PIN y los perfiles quedan en `data/`, que no se sube al repositorio.

`js/dieline.js` debe ser igual al de `cajas-funko/js`; una prueba lo revisa.
