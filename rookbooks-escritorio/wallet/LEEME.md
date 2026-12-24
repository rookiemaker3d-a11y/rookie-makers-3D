# RookBooks — Estado de Resultados (Rookie Makers 3D)

Version web del Excel `Estado_de_Resultados_RookieMakers3D.xlsx`.
Carpeta aparte de Rookysis (gastos personales): `D:\ERPS\AI\estado-resultados`

## Que es
Capturas ventas, gastos, productos y activos. Calcula solo:
- Costeo de producto (material + energia + mano de obra + empaque + otros componentes)
- Comisiones por canal
- Estado de Resultados mensual (Ene-Dic)
- Dashboard (KPIs, canales, verificaciones)
- Depreciacion lineal de equipo
- Archivo mensual (cierres sin borrar)

## Vista por mes y día
- En Ventas/Gastos: selector de **Mes** (◀ ▶ para subir/bajar) y **Día** (o «Todo el mes»).
- Solo filtra la tabla; **no borra** datos. No hay «cerrar mes» ni PDF por módulo.

## PDF por mes
- En **Ventas** o **Gastos**: elige Mes/Día → **Descargar PDF** (imprime esa tabla; en el diálogo elige «Guardar como PDF»).
- En **Config** solo queda respaldo JSON técnico (no es el PDF del mes).

## Productos
- Tipo **Impresión 3D**: calculadora (material/peso/horas/MO/empaque) + ligar componentes opcional.
- Tipo **Pieza / PCB**: solo nombre, precio lista y precio material (sin PLA ni horas). Se ve sola en la tabla con su utilidad.
- Ligar una PCB a una impresión es opcional; si solo quieres la PCB, créala como Pieza/PCB.

## Arranque local
```
cd D:\ERPS\AI\estado-resultados
python -m http.server 8766
```
Abre http://localhost:8766

La primera vez carga `seed-data.json` (datos del Excel).

## Subir a Netlify
Arrastra: index.html, app.js, app.css, engine.js, archives.js, seed-data.json, sw.js, manifest.webmanifest, icons/

## Diferencia vs Rookysis
| Rookysis (`gastos`) | RookBooks (`estado-resultados`) |
|---|---|
| Gastos personales / tarjetas / alarmas | P&L del negocio 3D |
| Motor Gmail alarmas | Sin alarmas (por ahora) |
| Cuentas PIN | Un negocio localStorage |

## Excel fuente
`Estado_de_Resultados_RookieMakers3D.xlsx` (incluido en esta carpeta)
