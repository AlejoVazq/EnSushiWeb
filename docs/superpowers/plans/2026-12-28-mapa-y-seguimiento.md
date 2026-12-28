# Mapa, seguimiento en vivo y pendientes — plan

> Hecho de corrido, en automático, mientras el dueño no está (2026-12-28: "trabaja en automático y tomate atribuciones;
> al volver, lo que no me guste lo cambiamos"). Sale como app 0.9.0.

**Objetivo:** cerrar lo que quedó "para más adelante" en `docs/superpowers/specs/2026-12-28-control-del-local-design.md`
(el mapa de los envíos y el seguimiento en vivo para el cliente), más los pedidos que hizo el dueño en el mismo mensaje.

**Reglas que siguen valiendo:** nada de APIs pagas ni BaaS; OpenStreetMap es gratis pero tiene política de uso
(atribución visible, User-Agent propio, guardar en caché, poco tráfico); `src/types/pedidos.ts` sin imports; textos en
rioplatense; `npx tsc --noEmit`, `npm run lint` y el typecheck de `desktop/` pasan después de cada tarea.

## Tarea 1 — Sin PIN de Ventas (pedido del dueño)
- Ventas y eliminar un pedido quedan **solo para el admin**, sin PIN. Eliminar pide confirmar (dos toques) en lugar del PIN.
- Se borran `src/server/salesPin.ts` y `scripts/pin-ventas.mjs` (y el script de `package.json`). La migración 17 borra la fila
  `sales_pin` de `shop_settings`.
- Las apps 0.8.0 instaladas siguen andando hasta que se actualicen: `GET /api/local/ventas/pin` responde `{ required: false }`
  y los `POST` ignoran el `pin` que manden.
- App: `Sales.tsx` sin pantalla de PIN; "Eliminar pedido" se ve solo para el admin.

## Tarea 2 — La dirección del cliente guardado (pedido del dueño)
- `ClientDetail.addresses: ClientAddress[]` (hasta 4): las direcciones de sus envíos no rechazados, la más pedida primero,
  con cuántas veces, la última fecha y su ubicación (`StaffPlace`, de `placesFor`). `usualAddress` sale de ahí.
- "+ Nuevo" / editar: cuando el celular es de un cliente guardado y la entrega es envío, si la dirección está vacía se completa
  sola con la de siempre ("La de siempre de Ana · 3 envíos · ubicación confirmada. Si hoy es otra, cambiala."); si tiene otras,
  salen como botones para elegir. Nunca pisa lo que ya se escribió.
- Pendientes chicos de la revisión de clientes: buscar por celular escrito con 15 (2478 15 567168) y avisar si guardar el
  cliente después de cargar el pedido falla.

## Tarea 3 — Mosaicos del mapa por nuestro servidor
- `GET /api/mapa/[z]/[x]/[y]` (`y` = "1234.png"): baja el mosaico de `tile.openstreetmap.org` con User-Agent propio, lo guarda
  en memoria (hasta 3000) y responde con `Cache-Control` de una semana (Cloudflare también lo guarda). Solo zoom 11–18 y la zona
  de Arrecifes (no es un proxy abierto). Así el navegador del cliente no habla con terceros y se respeta la política de OSM.
- Leaflet (BSD-2) en la web y en la app; atribución "© OpenStreetMap" siempre visible.

## Tarea 4 — Pantalla "Mapa" en la app del local
- `GET /api/local/mapa` → `{ shop: {lat,lng} | null, drivers: DriverPosition[] }` (el local, ubicado una vez con `locate`,
  y dónde está cada delivery que comparte su ubicación, de los últimos 3 minutos).
- `Mapa` en el menú lateral (todos menos delivery): el local, un punto por envío de hoy con su número, color según cómo va
  (por salir / en camino / entregado; borde punteado si la ubicación es aproximada), los deliverys en vivo con su nombre.
  Tocar un punto: número, cliente, dirección, hora, quién lo lleva, cuánto cobra y "Ver pedido". Al costado: los pendientes
  y los "sin ubicar" (abren el pedido para ubicarlo). Filtro "Pendientes / Todos". Se actualiza con la lista (5 s) y los
  deliverys cada 15 s. CSP de la app: imágenes del servidor.

## Tarea 5 — "Repartir" y el mapa del delivery
- `DeliveryApp` con "Lista / Mapa": sus envíos y los libres, más su propia posición.
- Cualquier usuario del local puede repartir (Tomás atiende y reparte): "Repartir" en el menú lateral abre la misma pantalla
  dentro de la app (filtra en el navegador; el servidor ya filtra para el rol delivery).

## Tarea 6 — Seguimiento en vivo para el cliente
- Migración 17: `driver_positions (driver PK, lat, lng, accuracy, updated_at)`.
- El celular del delivery, con la página abierta y la pantalla prendida (ya hay Wake Lock), manda su posición cada ~15 s
  mientras tiene un envío suyo que ya salió y no se entregó (`POST /api/local/ubicacion`; `DELETE` al terminar). Se ve
  "Los clientes que esperan te ven en el mapa" y se puede apagar. Solo en el navegador (en la app de Windows no hay GPS).
- `CustomerOrder` suma `deliveredAt` y `tracking` (`{ driver: {lat,lng,updatedAt} | null, destination: {lat,lng} | null }`,
  solo para un envío que salió y no se entregó; la posición, solo si es de los últimos 3 minutos).
- `/pedido/[id]`: "¡Tu pedido #N está en camino!" con el mapa (el delivery y su casa) y hace cuánto se actualizó; sigue
  consultando cada 10 s hasta "¡Entregado! Que lo disfrutes." No se muestra el nombre del delivery.
- Privacidad: la ubicación del delivery y que el mapa sale de OpenStreetMap a través de nuestro servidor.

## Tarea 7 — Cierre
- CLAUDE.md, `docs/app-pedidos.md` (sin PIN), memoria; app 0.9.0 (`node build.mjs`, `npm run dist`); `next build`.
- Respaldo de la base, push, deploy, instalador en `/app-local/`, verificar en vivo.

## Para revisar al volver (riesgos)
- La ubicación por GPS del celular del delivery depende de que la página quede abierta y con la pantalla prendida.
- La política de mosaicos de OSM: con la caché del servidor y de Cloudflare, el tráfico de un local es mínimo.
