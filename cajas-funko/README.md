# Cajas Funko

Aplicación web para diseñar una caja de figura tipo Funko: medidas en milímetros, plano 2D, vista 3D, arte en las caras, vista previa de un STL y PDF a tamaño real.

No pide inicio de sesión. Es una carpeta estática: se puede copiar al servidor actual o publicar en Netlify.

## Abrirla en local

Hace falta un servidor estático. Abrir `index.html` con doble clic puede bloquear la carga del STL de muestra.

En la carpeta `cajas-funko`:

```bash
python3 -m http.server 8090
```

Luego abre [http://localhost:8090](http://localhost:8090).

En Windows también puedes usar:

```bat
py -m http.server 8090
```

## Qué puedes hacer

- El tamaño estándar sale del PDF carta de la caja 100 × 150 × 100 mm. También hay plantillas alargada, cuadrada grande, de 6", 10" o un tamaño personalizado.
- En la caja alargada, los lados izquierdo y derecho aumentan de ancho y las cuatro caras verticales aumentan de alto. En la caja cuadrada aumentan todas las caras.
- En **Personalizado**, selecciona una cara en el panel o en el plano y cambia su ancho o su alto. Las caras que se unen con ella se ajustan para que la caja cierre.
- Cambiar ancho, alto, fondo, ventana, pestaña y pestaña de pegado, todo en milímetros.
- Ver el plano desplegado con líneas de corte, doblez y ventana.
- Ver la caja armada en 3D.
- Subir una sola imagen del personaje. La app la coloca sola: lados con la figura completa, frente con cabeza y torso a la izquierda de la ventana, tapa con la cabeza y el sombrero, atrás con la figura más pequeña hacia la derecha, y base con la cabeza chica.
- Subir hasta tres fondos. Van al lado izquierdo, al lado derecho y al atrás. Frente, tapa y base no usan esas fotos.
- Subir el logo de la caja, como Funko Pop o Rookie Pop, y el logo de la marca por separado. El logo de la caja va en la tapa, el lado izquierdo, el lado derecho, el encabezado del frente y el atrás. El logo de la marca va en la tapa, el encabezado del frente y el atrás.
- Escribir el nombre y el número. Aparecen en frente, lados, tapa y atrás. El texto de atrás va en la base y en el atrás.
- Subir un STL y verlo dentro o al lado de la caja.
- Exportar PDF en Carta (predeterminado), A4 o A3. Si una caja más grande no cabe, el PDF usa una hoja mayor y conserva las medidas reales.

Al imprimir, usa **100%** o **tamaño real**. No uses “ajustar a la página”. En el PDF hay una barra de 50 mm para comprobar la escala.

## Publicarla

Copia esta carpeta completa (`index.html`, `css`, `js`, `vendor`, `samples`) al servidor actual y sírvela como archivos estáticos, por ejemplo en una ruta `/cajas-funko/`.

En el ERP local, el personal abre **Cajas Funko** en el menú (`/cajas-funko`). El ERP sirve esta misma carpeta; no hace falta copiarla.

En Netlify: arrastra la carpeta `cajas-funko` o apunta el sitio a esa carpeta. No hace falta build: son archivos estáticos.

Las librerías Three.js y jsPDF van dentro de `vendor/`, así que la app no depende de un CDN para funcionar.
