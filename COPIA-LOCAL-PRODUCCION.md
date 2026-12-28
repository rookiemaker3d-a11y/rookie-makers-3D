# Probar en local con una copia de los datos en línea

Esta herramienta copia los datos del ERP de Hostinger, incluidas las imágenes de `web-assets`, a una base SQLite local independiente. Conserva los hashes de contraseña y la verificación en dos pasos, por lo que se entra con la misma contraseña del sitio web y el mismo autenticador.

La descarga usa SSH y una transacción de solo lectura en PostgreSQL. Los cambios hechos en la copia local no se envían al servidor. La copia es una instantánea: para traer cambios posteriores del sitio web, vuelve a ejecutarla.

## Crear la copia

Desde PowerShell, en `C:\Users\norbe\Desktop\rokie\backend`:

```powershell
.\venv\Scripts\python.exe -m app.copia_produccion
```

Antes de descargar, crea un respaldo de la base local. La base anterior y las copias anteriores se conservan. Los respaldos y las copias quedan fuera del repositorio, en `%LOCALAPPDATA%\RookieERP\`. Contienen datos personales y hashes de contraseña; no los compartas.

Si SSH pide contraseña, agrega `--interactivo`. El servidor debe estar registrado en los hosts conocidos de SSH.

Después, reinicia el backend local:

```powershell
.\venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8001
```

Abre http://127.0.0.1:5173/login/erp.

## Exportar desde la consola web de Hostinger

Si el servidor funciona pero esta PC no puede conectarse por SSH:

1. En la PC, ejecuta desde `backend`:
   ```powershell
   .\venv\Scripts\python.exe -m app.copia_produccion --preparar-exportacion
   ```
2. Transfiere el archivo `exportar-produccion.py` indicado al servidor. Este archivo contiene una clave temporal; no lo subas a Git.
3. En el servidor, desde `/root/rookie-makers-3D`, ejecuta:
   ```bash
   umask 077
   docker compose exec -T backend python -B - < exportar-produccion.py > produccion.tar.gz
   ```
4. Transfiere `produccion.tar.gz` a la PC de forma segura e impórtalo:
   ```powershell
   .\venv\Scripts\python.exe -m app.copia_produccion --importar C:\ruta\produccion.tar.gz
   ```
5. Borra los archivos de transferencia del servidor y el archivo comprimido de la PC cuando termines.

## Protección de la copia

- Los secretos del autenticador y las tarjetas se vuelven a cifrar con la clave local. La clave secreta de producción no se copia.
- No se copian los dispositivos de confianza, así que el primer inicio de sesión local pide verificación en dos pasos.
- No se copian las tablas de n8n que comparten la base de datos.
- Se desactivan los recordatorios automáticos, los correos generales, Mercado Pago y WhatsApp. Se mantiene el envío del código de correo para iniciar sesión.
- La app de venta de cajas (`cajas-venta`) guarda sus propios datos y no forma parte de esta copia.

## Ver el estado o volver a la base anterior

```powershell
.\venv\Scripts\python.exe -m app.copia_produccion --estado
.\venv\Scripts\python.exe -m app.copia_produccion --usar-original
```

Reinicia el backend después de cambiar. Para activar otra copia conservada:

```powershell
.\venv\Scripts\python.exe -m app.copia_produccion --activar nombre-de-la-carpeta
```

Las carpetas están en `%LOCALAPPDATA%\RookieERP\<identificador>\copies`.

## Publicar cambios

Después de probar, publica únicamente los cambios de código siguiendo `ACTUALIZAR-HOSTINGER.md`. No subas la base local a producción.
