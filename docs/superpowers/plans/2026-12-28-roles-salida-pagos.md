# Roles, salida de cocina, pagos verificados y fondo del delivery — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Etapas 0 y 1 del spec: usuario administrador (Ventas y Stock solo para él), sin total facturado para la cocina, "Salió / Listo" guardado en el servidor, pagos verificados con quién y cuándo, y fondo del delivery por noche.

**Architecture:** Una migración (15) agrega `staff.role` y las columnas/tabla nuevas. El servidor decide los permisos (`currentStaffUser`, 403 para lo de admin); la app pide `GET /api/local/sesion` para saber qué mostrar. Las acciones nuevas van por el `PATCH /api/local/pedidos/[id]` de siempre (`applyStaffAction`), que ahora recibe quién la hace.

**Tech Stack:** Next 16 (rutas en `src/app/api/local/`), PostgreSQL/PGlite, app `desktop/` (React + Electron, y `/local` en el navegador).

**Spec:** `docs/superpowers/specs/2026-12-28-control-del-local-design.md`

## Global Constraints
- Textos de la UI en español rioplatense; montos con `formatPrice`.
- TypeScript estricto, sin `any`. `src/types/pedidos.ts` sin imports (la app lo incluye tal cual).
- Migraciones: nunca editar una que ya corrió; se agrega la 15 al final de `MIGRATIONS`.
- Toda ruta GET de la API llama `await connection()` primero.
- Después de cada tarea: `npx tsc --noEmit`, `npm run lint` (raíz) y `npm run typecheck` en `desktop/`; las tres pasan.
- No hay framework de tests: cada tarea se prueba contra `npm run dev` (puerto libre, ver memoria de desarrollo) con `curl` y la app en el navegador (`desktop/` con `node build.mjs`, abierta en `/local`).
- Commits locales; push y deploy solo cuando el dueño lo diga.

## Review Focus
1. **Usuarios existentes al deployar:** la migración los deja como `cocina`; nadie ve Ventas hasta crear el admin con `npm run local-usuario -- NOMBRE --admin`. El 403 tiene que decirlo claro ("Ventas es solo para el administrador.").
2. **App vieja (0.7.0) con un usuario cocina:** sigue abriendo; Ventas responde 403 y la app muestra el error en lugar de romperse.
3. **"Salió" de la PC vieja (`localStorage`):** al actualizar se pierde lo marcado esa noche; los pedidos vuelven a "por salir". Se acepta (se actualiza con el local cerrado).
4. **Verificar un mixto sin el cobro cargado:** 400 "Primero cargá cuánto fue en efectivo."
5. **Deshacer "Entregó" en Caja:** si la verificación salió de ahí, se borra; si alguien la verificó a mano antes, queda.

---

### Task 1: Rol de los usuarios y sesión

**Files:**
- Modify: `src/server/schema.ts` (migración 15), `src/server/auth.ts`, `src/server/http.ts`
- Modify: `src/app/api/local/sesion/route.ts` (GET), `src/app/api/local/ventas/route.ts`, `src/app/api/local/ventas/pin/route.ts`
- Modify: `src/types/pedidos.ts`, `scripts/local-usuario.mjs`, `docs/app-pedidos.md`

**Interfaces:**
- Produces: `type StaffRole = 'admin' | 'cocina' | 'delivery'`; `interface StaffSession { username: string; role: StaffRole }` (pedidos.ts). `currentStaffUser(request): Promise<{ id: string; username: string; role: StaffRole } | null>` (http.ts). `GET /api/local/sesion` → `StaffSession`.

- [ ] **Step 1:** Migración 15:
  ```sql
  ALTER TABLE staff ADD COLUMN role text NOT NULL DEFAULT 'cocina' CHECK (role IN ('admin', 'cocina', 'delivery'));
  ALTER TABLE orders ADD COLUMN out_at timestamptz;
  ALTER TABLE orders ADD COLUMN out_by text;
  ALTER TABLE orders ADD COLUMN payment_verified_at timestamptz;
  ALTER TABLE orders ADD COLUMN payment_verified_by text;
  CREATE TABLE driver_floats (
    day text NOT NULL, driver text NOT NULL,
    amount integer NOT NULL CHECK (amount >= 0),
    returned boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (day, driver)
  );
  ```
  (una sola migración para las tareas 1–4).
- [ ] **Step 2:** `getStaffUser(id)` en auth.ts y `currentStaffUser` en http.ts; `GET /api/local/sesion` (con `connection()`, 401 sin sesión).
- [ ] **Step 3:** Ventas (GET, POST) y `ventas/pin` (GET, POST): si el rol no es `admin` → 403 `Ventas es solo para el administrador.`
- [ ] **Step 4:** `local-usuario.mjs`: `-- NOMBRE [--admin | --cocina | --delivery]`; al crear, el rol por defecto es `cocina`; con la marca, también lo cambia a uno existente. Mensaje final con el rol. Actualizar la línea de uso en `docs/app-pedidos.md`.
- [ ] **Step 5: Verificar:** parar dev, `CLAVE=… npm run local-usuario -- prueba-admin --admin`, arrancar dev; `POST /api/local/sesion` → token; `GET /api/local/sesion` → `{"username":"prueba-admin","role":"admin"}`; con un usuario cocina, `POST /api/local/ventas/pin` → 403 con el texto de arriba; con el admin → 200/403 del PIN como antes.
- [ ] **Step 6:** Commit `feat(local): usuario administrador; Ventas solo para el admin`.

### Task 2: La app según el rol y sin total facturado

**Files:**
- Modify: `desktop/src/renderer/Orders.tsx` (NAV, encabezado de la lista), `desktop/src/renderer/App.tsx` si hace falta pasar la sesión.

**Interfaces:**
- Consumes: `GET /api/local/sesion` → `StaffSession`.
- Produces: en NAV, `adminOnly?: true` en Ventas (y en Stock cuando exista). `role` en el estado de `Orders`.

- [ ] **Step 1:** `Orders` pide la sesión al montar (401 → `onLoggedOut`). Mientras no llegue, los ítems `adminOnly` no se muestran.
- [ ] **Step 2:** El encabezado de la lista dice "Hoy: N confirmados" (y "vie 26/12: N confirmados"); `· $ total` solo si `role === 'admin'`.
- [ ] **Step 3: Verificar** en `/local` (navegador): con el usuario cocina no hay Ventas ni monto; con el admin, sí.
- [ ] **Step 4:** Commit `feat(app): la cocina no ve Ventas ni el total del día`.

### Task 3: Salió / Listo en el servidor

**Files:**
- Modify: `src/server/orders.ts` (`OrderRow`, `toStaffOrder`, `applyStaffAction(orderId, body, staff)`, `getCustomerOrder`), `src/app/api/local/pedidos/[id]/route.ts`
- Modify: `src/types/pedidos.ts`, `src/components/checkout/OrderStatus.tsx`
- Modify: `desktop/src/renderer/Kitchen.tsx`, `desktop/src/renderer/Orders.tsx`, `desktop/src/shared/textos.ts`

**Interfaces:**
- Produces: `StaffOrder.outAt: string | null`, `StaffOrder.outBy: string | null`; acciones `{ action: 'salio' }` y `{ action: 'volver-a-cocina' }`; `CustomerOrder.readyAt: string | null`; `readyMessage(order, settings): string` en textos.ts.

- [ ] **Step 1:** `salio`: solo confirmados (400 `Primero confirmá el pedido.`), pone `out_at = now()`, `out_by = username`. `volver-a-cocina`: los borra.
- [ ] **Step 2:** `CustomerOrder.readyAt` = `out_at` solo en retiros; `OrderStatus.tsx` muestra "¡Tu pedido está listo! Podés pasar a buscarlo." cuando lo tiene.
- [ ] **Step 3:** Kitchen sin `localStorage`: `gone` sale de `order.outAt`. El botón dice "Salió" en envíos y "Listo" en retiros; "Listo" además abre WhatsApp con `readyMessage`: `¡Hola {nombre}! Tu pedido #{n} ya está listo. Podés pasar a buscarlo por {dirección de retiro de Ajustes}.` Fila hecha: "salió 21:40" / "listo 21:40".
- [ ] **Step 4: Verificar:** curl `salio` sobre un pedido nuevo → 400; sobre uno confirmado → `outAt`; `GET /api/pedidos/[id]` de un retiro invitado → `readyAt`. En `/local`, En cocina marca y desmarca, y lo ve otra pestaña.
- [ ] **Step 5:** Commit `feat: "Salió / Listo" guardado en el servidor y aviso de retiro`.

### Task 4: Pagos verificados y fondo del delivery

**Files:**
- Modify: `src/server/orders.ts`, `src/server/cash.ts`, `src/app/api/local/caja/route.ts`, `src/types/pedidos.ts`
- Modify: `desktop/src/shared/caja.ts`, `desktop/src/renderer/Cash.tsx`, `desktop/src/renderer/Delivery.tsx`, `desktop/src/renderer/OrderDetail.tsx`, `desktop/src/excel.ts`

**Interfaces:**
- Produces: `StaffOrder.paymentVerifiedAt: string | null`, `paymentVerifiedBy: string | null`; acciones `{ action: 'pago-verificado' }`, `{ action: 'pago-sin-verificar' }`; `StaffCashDay.floats: DriverFloat[]` con `interface DriverFloat { driver: string; amount: number; returned: boolean }`; `PATCH /api/local/caja` también acepta `{ driver, floatAmount, floatReturned }`; `DEFAULT_DRIVER_FLOAT = 10_000` en cash.ts.

- [ ] **Step 1:** `pago-verificado`: solo confirmados; un mixto sin `cash_amount` → 400 `Primero cargá cuánto fue en efectivo.` `pago-sin-verificar` lo borra.
- [ ] **Step 2:** Acción `delivery`: deja de pedir el cambio por pedido (acepta `driverFloat` por compatibilidad, la app nueva manda null). Al cargar `driverReturned` en un envío con efectivo (cash o mixto con cobro) y sin verificar → verifica con quien lo carga; al borrarlo, si la verificación salió de ahí (`payment_verified_by` y mismo envío sin transferencia), la borra. Si el delivery no tiene fondo ese día, se crea con `DEFAULT_DRIVER_FLOAT`.
- [ ] **Step 3:** `summarizeCash`: lo que debe cada envío = efectivo cobrado (+ `driverFloat` viejo si lo tiene); `floatsOut` = fondos de la noche + cambios viejos; los fondos devueltos vuelven a la caja; `unverified` = confirmados sin verificar.
- [ ] **Step 4:** Caja: por delivery, "Fondo $" (editable) y "Devolvió el fondo"; la tabla de envíos sin la columna Cambio; "Pagos sin verificar: N" con la lista y "Verificar" en cada uno. Delivery.tsx sin "Se llevó de cambio". OrderDetail: bloque "Pago" con "Sin verificar" + botón ("Llegó la transferencia", "Cobrado", "Pago completo" en mixtos) o "Verificado por {usuario} a las HH:MM" + "Deshacer".
- [ ] **Step 5:** Excel (hoja Pedidos): columnas "Pago verificado por" y "Verificado a las"; "Cambio que se llevó" se queda para los días viejos.
- [ ] **Step 6: Verificar:** curl de cada acción y sus errores; caja con dos deliverys, fondos de 10.000, uno devuelto; en `/local`, Caja y detalle.
- [ ] **Step 7:** Commit `feat: pagos verificados y fondo del delivery por noche`.

### Task 5: Versión de la app y documentación
- [ ] Subir `desktop/package.json` a 0.8.0 (y el lock), `node build.mjs` para `public/local/`, actualizar CLAUDE.md (roles, Salió/Listo, pagos, fondo) y el estado del spec. Typecheck/lint/build. Commit `chore: app del local 0.8.0`.
