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

Luego abre [http://127.0.0.1:8091/](http://127.0.0.1:8091/). El servidor solo escucha en esta PC. No se publica a internet.

## Qué hace

- Solo el administrador del ERP puede crear y administrar cuentas de clientes, en **Perfiles y suscripción → Clientes de la app de cajas**. También puede hacerlo desde la sección **Clientes** de `/dueno.html`. Ambas usan las mismas cuentas. Los clientes entran con la cuenta que recibieron; el registro público está desactivado.
- La contraseña que pone el administrador es temporal. En su primer acceso, el cliente vincula **Google Authenticator** (código QR o clave manual), escribe el código y elige su contraseña. Hasta terminar, el servidor no le permite nada más. Se hace una sola vez, y otra vez si el administrador le cambia la contraseña. Las cuentas creadas antes de este cambio siguen entrando igual.
- El administrador da **usos** a cada cliente en el ERP: 5, 10, 20 o la cantidad que escriba. También puede quitar los que no se han gastado. Las cuentas empiezan con cero.
- Descargar el PDF de un diseño gasta 1 uso. Volver a descargar el mismo diseño sin cambios es gratis; si cambia, gasta otro. Sin usos, el cliente puede entrar, ver y editar, pero no descargar.
- Los pagos se hacen fuera de la app. Las pantallas y rutas de precio, ofertas y transferencia están apagadas con `PAGOS_EN_APP = False` en `servidor.py` y en `backend/app/api/clientes_cajas_routes.py`. El código y los registros se conservan. Un diseño que ya estaba marcado como pagado conserva una descarga sin gastar usos.

**Límite conocido:** el PDF se arma en el navegador del cliente. El servidor cuenta los usos sin errores, pero una persona con conocimientos técnicos puede llamar al generador directamente y saltarse la cuenta. Para cerrarlo habría que generar el PDF en el servidor.

## Requisitos

```bat
python -m pip install -r requirements.txt
```

`cryptography` cifra la clave de Google Authenticator de cada cliente mientras está guardada. La clave de cifrado se crea sola en `%LOCALAPPDATA%\RookieERP\cajas-venta-totp.key`, fuera de `data/`; también se puede dar en la variable `CAJAS_VENTA_TOTP_KEY`. Si se pierde, los clientes que ya terminaron su primer acceso siguen entrando igual, y a los que no, se les muestra un código nuevo.

El dueño entra en [http://127.0.0.1:8091/dueno.html](http://127.0.0.1:8091/dueno.html) y crea un PIN la primera vez. El PIN y los perfiles quedan en `data/`, que no se sube al repositorio.

Las medidas, la geometría y el PDF son los mismos del editor original.
