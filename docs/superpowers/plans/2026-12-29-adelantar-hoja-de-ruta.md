# Adelantar — plan de implementación

Diseño: `docs/superpowers/specs/2026-12-29-adelantar-design.md`. Fecha: 2026-12-29.

## Tareas

1. **Apartar el borrador** en `_borrador-adelantar/` (fuera de git, en `.git/info/exclude`) y dejar `app-pedidos` como estaba. Se borra al terminar.
2. **Copia de la base real** para probar: `pg_dump` de solo lectura del VPS → SQL plano → PGlite en el scratchpad (`_borrador-adelantar/load.mjs`). `db.ts` acepta `PGLITE_DIR` en desarrollo para apuntar ahí.
3. **Cálculo puro** en `src/lib/prep/`:
   - `units.ts`: de pedido a burgers por variedad y unidades de sushi (piezas por roll). Reusa la lectura de texto del borrador.
   - `nights.ts`: noches, tipo, recortadas, especiales, excluidas.
   - `forecast.ts`: referencias, pesos, simulación, cuánto adelantar por nivel, panes, ritmo y pico.
   - `evaluate.ts`: prueba hacia atrás y resultados de noches cerradas.
   - `random.ts`: generador con semilla.
4. **Prueba hacia atrás con datos reales** (`scripts/adelantar-prueba.ts`, `npm run adelantar-prueba`): variantes de vida media, Poisson o no, mezcla general o por día, y el % del promedio del borrador como comparación. Elegir los parámetros de `v1`.
5. **Tipos** compartidos en `src/types/pedidos.ts`.
6. **Servidor**: migración 19 (`prep_nights`), `src/server/prep.ts` (lectura, ajustes, congelar la predicción, cierre), rutas `GET/PUT /api/local/adelantar` y `PATCH /api/local/adelantar/noche`, solo admin.
7. **Pantalla** `desktop/src/renderer/Prep.tsx`: Esta noche / Cierre / Cómo viene / Combos; ítem "Adelantar" solo para el admin. Estilos en `renderer/index.html`. Celular (`/local`).
8. **Verificación**: `tsc`, lint, typecheck de `desktop/`, `next build`; API con la copia real (admin, cocina 403, cierre, exclusión, ajuste); pantalla en Playwright a tamaño PC y celular.
9. **Documentar** en `CLAUDE.md`; versión de la app 0.10.0; `node build.mjs`.
10. **Publicar**: commit, push, deploy (migración 19 corre sola), instalador nuevo de la app; verificar en `ensushi.ar`.
11. Borrar `_borrador-adelantar/` y la copia de la base.

## Después (con cada noche)

- Revisión semanal en "Cómo viene".
- Con ~8 noches propias de cada día y varias cerradas: correr `npm run adelantar-prueba` contra una copia nueva y ajustar (versión `v2`).
- Probar el hot roll con los rolls que sobran (idea del dueño).
