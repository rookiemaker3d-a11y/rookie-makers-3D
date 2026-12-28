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
- Cada diseño de caja cuesta **15**. El dueño puede publicar ofertas que cambian ese precio.
- El pago es solo por transferencia. No hay cobrador, tarjeta ni pasarela.
- Los datos de transferencia están vacíos en `config-transferencia.json`. El dueño los llena en `/dueno.html`. Mientras estén vacíos, la app dice que los datos de transferencia están pendientes. No se inventa cuenta, CLABE ni teléfono.
- Un diseño sigue sin pagar hasta que el dueño marca la transferencia como recibida.
- Sin pagar se puede editar. El PDF terminado se descarga solo después de ese marcado.

El dueño entra en [http://127.0.0.1:8091/dueno.html](http://127.0.0.1:8091/dueno.html) y crea un PIN la primera vez. El PIN y los perfiles quedan en `data/`, que no se sube al repositorio.

Las medidas, la geometría y el PDF son los mismos del editor original.
