# Clientes guardados Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guardar clientes (id, nombre, celular, cuenta de la web opcional) en el servidor, unir cada pedido a su cliente y darle a la app del local autocompletar, "Guardar como cliente" y una pantalla "Clientes".

**Architecture:** Tabla `clients` + `orders.client_id` (migración 12). `src/server/clients.ts` concentra todo: buscar por celular, unir pedidos, listar con números y ficha. Las rutas `src/app/api/local/clientes/*` siguen el patrón de `codigos`. En la app, `Clients.tsx` (pantalla nueva) y cambios chicos en `NewOrder.tsx`, `OrderDetail.tsx` y `Orders.tsx`.

**Tech Stack:** Next 16 (rutas API), PostgreSQL / PGlite, Electron + React (desktop), TypeScript estricto.

**Spec:** `docs/superpowers/specs/2026-12-03-clientes-guardados-design.md`

## Global Constraints

- El proyecto no tiene framework de pruebas: cada tarea se verifica con un script de Node contra el servidor de desarrollo (`npx next dev -p 3100`, PGlite) y con `npx tsc --noEmit`, `npm run lint` y `cd desktop && npm run typecheck`. Los scripts van en el scratchpad, no en el repo.
- Para llamar a `/api/local/*` hace falta el token: `POST /api/local/sesion` con el usuario de prueba de `.env.development.local` (la contraseña nunca al chat ni a git; el script la lee del archivo).
- Nunca se edita una migración que ya corrió: la 12 va al final de `MIGRATIONS` en `src/server/schema.ts`.
- Celulares siempre normalizados con `normalizePhone` (`src/lib/phone.ts`, `549XXXXXXXXXX`).
- Nada cambia para el cliente en la web: ni textos, ni campos, ni respuestas de `/api/pedidos` o `/api/cuenta`.
- `orders.customer_id` null sigue significando "cargado a mano" (pitidos, invitados): no se toca.
- Textos de la app en español rioplatense; diseño según "App del local" de `DESIGN.md` (clases existentes: `page`, `block`, `field`, `choices`, `btn`, `figures`, tablas con `td.amt`).
- Tipos compartidos con la app en `src/types/pedidos.ts` (sin imports).
- Commits locales; push y deploy solo cuando lo diga el usuario.

## Review Focus

- Celular escrito de otra forma ("2478 567168", "+54 9 2478…") en "+ Nuevo" o al guardar: tiene que encontrar al mismo cliente, no crear otro (Task 2 lo prueba).
- Guardar un cliente con un celular que ya es de otro: 409 "Ese celular ya es de …", nunca un segundo cliente (Task 2).
- Editar un pedido y cambiarle el celular: pasa al cliente del celular nuevo, o a ninguno (Task 3).
- Pedido de cuenta de la web cuyo celular ya es de otro cliente con otra cuenta: no se pisa `customer_id` del cliente (Task 3).
- Cliente sin pedidos confirmados: la lista muestra "Sin pedidos" y no rompe el orden por "hace cuánto" (Task 2).

---

### Task 1: Tipos y migración

**Files:**
- Modify: `src/server/schema.ts` (agregar la 12 al final)
- Modify: `src/types/pedidos.ts`
- Modify: `src/server/orders.ts` (`OrderRow`, `toStaffOrder`)

**Interfaces:**
- Produces (en `src/types/pedidos.ts`):
  ```ts
  export interface ClientSummary {
    id: string; name: string; phone: string;
    email: string | null;              // de su cuenta de la web
    orders: number;                    // pedidos confirmados
    spent: number;                     // suma de total de los confirmados
    lastOrderAt: string | null;        // ISO del último confirmado
    createdAt: string;
  }
  export interface ClientProduct { name: string; quantity: number }
  export interface ClientDetail extends ClientSummary {
    topProducts: ClientProduct[];      // hasta 5, por cantidad
    recentOrders: { id: string; number: number; createdAt: string; total: number; status: OrderStatus }[]; // hasta 20, nuevos primero
  }
  ```
  y en `StaffOrder`: `clientId: string | null; clientName: string | null;`.
- Produces: `OrderRow.client_id: string | null` y `OrderRow.client_name?: string | null` (viene de un JOIN; ver Task 2).

- [ ] **Step 1:** Migración 12, con el comentario de una línea como las demás:
  ```sql
  CREATE TABLE clients (
    id text PRIMARY KEY, name text NOT NULL, phone text NOT NULL UNIQUE,
    customer_id text UNIQUE REFERENCES customers (id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE orders ADD COLUMN client_id text REFERENCES clients (id);
  CREATE INDEX orders_client_id ON orders (client_id);
  ```
- [ ] **Step 2:** Tipos de arriba; `toStaffOrder` llena `clientId: row.client_id` y `clientName: row.client_name ?? null`.
- [ ] **Step 3:** Verificar: `npx tsc --noEmit`, `npm run lint`, `cd desktop && npm run typecheck` sin errores; levantar `npx next dev -p 3100` y `GET /api/local/pedidos` responde 200 (la migración corrió sobre `.data/`).
- [ ] **Step 4:** Commit `feat(clientes): tabla clients y orders.client_id`.

### Task 2: `src/server/clients.ts` y rutas

**Files:**
- Create: `src/server/clients.ts`
- Create: `src/app/api/local/clientes/route.ts` (GET, POST)
- Create: `src/app/api/local/clientes/[id]/route.ts` (GET, PATCH)
- Modify: `src/server/orders.ts` (`listStaffOrders`, `listSales`, y toda lectura que arme `StaffOrder`: agregar `LEFT JOIN clients c ON c.id = orders.client_id` y `c.name AS client_name`)

**Interfaces:**
- Consumes: tipos de Task 1.
- Produces:
  ```ts
  export const findClientIdByPhone = (phone: string): Promise<string | null>;
  export const linkOrdersByPhone = (clientId: string, phone: string): Promise<void>; // UPDATE orders SET client_id WHERE phone = $2 AND client_id IS NULL
  export type ClientResult = { ok: true; client: ClientSummary } | { ok: false; status: number; error: string };
  export const createClient = (body: unknown): Promise<ClientResult>;        // { name, phone }
  export const updateClient = (id: string, body: unknown): Promise<ClientResult>; // { name?, phone? }; los pedidos ya unidos no se tocan, y con un celular nuevo también se le unen los sin cliente de ese número
  export const listClients = (query: string): Promise<ClientSummary[]>;     // q vacío = todos; filtra por nombre (ILIKE) o por dígitos del celular; hasta 500
  export const getClient = (id: string): Promise<ClientDetail | null>;
  ```
- Errores (texto exacto): nombre < 2 letras → 400 "Escribí el nombre."; celular inválido → 400 "Revisá el celular: código de área y número."; celular de otro → 409 `Ese celular ya es de ${otro.name}.`; id inexistente → 404 "No existe ese cliente.".
- Rutas: mismo guardado que `codigos` (`ordersByAppEnabled`, `currentStaff`, `await connection()` en los GET). POST responde 201.

- [ ] **Step 1: Script de verificación (falla).** `scratchpad/clientes.mjs`: ingresa, crea un pedido a mano con celular `2478 567168` (POST `/api/local/pedidos`, como hace la app), y después:
  - `POST /api/local/clientes { name: 'Ana Prueba', phone: '+54 9 2478 56-7168' }` → 201, `orders >= 0`, y `GET /api/local/pedidos` muestra ese pedido con `clientName === 'Ana Prueba'` (se unió el pedido anterior).
  - El mismo POST otra vez con `'2478567168'` → 409 con "Ese celular ya es de Ana Prueba."
  - `GET /api/local/clientes?q=567` y `?q=ana` incluyen a Ana.
  - `POST { name: 'Sin pedidos', phone: '11 2345 6789' }` → 201 con `orders: 0`, `lastOrderAt: null`; `GET /api/local/clientes` responde 200 con los dos.
  - `PATCH /api/local/clientes/<id de Sin pedidos> { phone: '2478567168' }` → 409.
  - `GET /api/local/clientes/no-existe` → 404.
  Correr: `node scratchpad/clientes.mjs` → falla (404 en `/api/local/clientes`).
- [ ] **Step 2:** Implementar `clients.ts` y las rutas. `listClients` ordena por nombre (el orden lo cambia la app). `getClient` arma `topProducts` sumando `quantity` por `name` de `lines` de sus pedidos confirmados.
- [ ] **Step 3:** `node scratchpad/clientes.mjs` pasa; `tsc` y `lint` pasan.
- [ ] **Step 4:** Commit `feat(clientes): API de clientes del local`.

### Task 3: Unir pedidos nuevos y editados a su cliente

**Files:**
- Modify: `src/server/orders.ts` (`insertOrder`)
- Modify: `src/server/manualOrders.ts` (`saveEdit`)
- Modify: `src/server/clients.ts`

**Interfaces:**
- Produces: `export const attachOrder = (orderId: string, phone: string, customerId: string | null): Promise<void>;`
  - pone `orders.client_id` = cliente de ese celular (o null si no hay);
  - si `customerId` no es null y el cliente no tiene cuenta, y esa cuenta no está en otro cliente: `clients.customer_id = customerId`;
  - si `customerId` no es null y no hay cliente con ese celular, y la cuenta no está en ningún cliente: crea el cliente con el nombre del pedido (decisión de la spec: una cuenta de la web pasa a ser cliente sola).
- `insertOrder` la llama después del INSERT y devuelve la fila releída; `saveEdit` la llama con el celular nuevo (customerId = `customer_id` del pedido).

- [ ] **Step 1: Ampliar el script (falla).** Casos:
  - Pedido a mano nuevo con el celular de Ana → su `clientName` es "Ana Prueba".
  - Editar ese pedido (PUT `/api/local/pedidos/[id]`) con el celular de "Sin pedidos" → `clientName === 'Sin pedidos'`; con un celular sin cliente → `clientName === null`.
  - Pedido web con cuenta (`POST /api/pedidos` con la cookie de una cuenta de prueba; en desarrollo se crea con `POST /api/cuenta/codigo` + el código que el servidor de desarrollo escribe en la consola, o directo en la base con `scripts/scriptDb.mjs` si ya existe una cuenta) con un celular nuevo → existe un cliente con ese celular y `email` de la cuenta. Si armar la cuenta en el script no es posible, probar este caso a mano en el navegador y anotarlo.
- [ ] **Step 2:** Implementar `attachOrder` y llamarla.
- [ ] **Step 3:** El script pasa; `tsc` y `lint` pasan; el checkout web como invitado sigue andando (un pedido de punta a punta en el navegador).
- [ ] **Step 4:** Commit `feat(clientes): cada pedido queda unido a su cliente`.

### Task 4: App — "+ Nuevo" con clientes

**Files:**
- Modify: `desktop/src/renderer/NewOrder.tsx` (sección "Cliente", ~línea 560)

**Interfaces:**
- Consumes: `GET /api/local/clientes?q=`, `POST /api/local/clientes`, `ClientSummary`.

- [ ] **Step 1:** Al escribir 2+ letras en Nombre o 3+ dígitos en Celular (con 300 ms de espera), pedir `?q=` y mostrar hasta 5 coincidencias debajo del campo ("Ana Prueba · 2478 567168"); elegir una completa los dos. Si el celular escrito ya es de un cliente (coincidencia exacta de dígitos con `phone`), mostrar "Cliente: Ana Prueba"; si no, la casilla "Guardar como cliente", **sin marcar**.
- [ ] **Step 2:** Al guardar el pedido con la casilla marcada: después del 201/200 del pedido, `POST /api/local/clientes { name, phone }` y, si responde 201, recargar el pedido (o actualizar `clientName` en lo que se pasa a `onCreated`). Si el cliente falla, el pedido igual queda guardado y se muestra el error del cliente.
- [ ] **Step 3:** `cd desktop && npm run typecheck`; build de la app (`npm run build`) y probar en Electron o en el navegador: cargar un pedido para Ana eligiéndola de la lista, y otro nuevo marcando la casilla; en Clientes (Task 6) aparece.
- [ ] **Step 4:** Commit `feat(app): clientes al cargar un pedido`.

### Task 5: App — detalle del pedido

**Files:**
- Modify: `desktop/src/renderer/OrderDetail.tsx` (junto al nombre del cliente, ~línea 247)
- Modify: `desktop/src/renderer/Orders.tsx` (pasar `onOpenClient(id)` y refrescar el pedido)

- [ ] **Step 1:** Si `order.clientId`: el nombre del cliente como botón que abre su ficha (Task 6). Si no y el pedido no está rechazado: botón chico "Guardar como cliente" → `POST /api/local/clientes { name: order.customerName, phone: order.phone }`; al 201, refrescar la lista (el pedido vuelve con `clientName`); al 409, mostrar el error.
- [ ] **Step 2:** typecheck + probar con un pedido web de invitado: guardarlo y ver que el nombre pasa a ser el link.
- [ ] **Step 3:** Commit `feat(app): guardar como cliente desde el pedido`.

### Task 6: App — pantalla "Clientes"

**Files:**
- Create: `desktop/src/renderer/Clients.tsx`
- Modify: `desktop/src/renderer/Orders.tsx` (`Panel` suma `'clientes'`; en `NAV` después de "Ventas": `{ panel: 'clientes', label: 'Clientes', icon: 'users' }`; si no hay ícono `users` en `ui.tsx`, agregarlo con el mismo estilo de trazo)
- Modify: `CLAUDE.md` (sección "Pedidos por app": una viñeta "Clientes" con migración 12, unión, rutas y pantalla) y `docs/app-pedidos.md` si lista las pantallas

**Interfaces:**
- Consumes: `GET /api/local/clientes`, `GET/PATCH /api/local/clientes/[id]`, `POST /api/local/clientes`, `ClientSummary`, `ClientDetail`. `Orders` le pasa `openClientId: string | null` para abrir una ficha desde el detalle del pedido.

- [ ] **Step 1:** Lista: buscador, orden con `choices` "Hace más que no pide" (default; los sin pedidos al final) / "Nombre" / "Más gastó"; tabla Nombre · Celular (`formatPhone`) · Último pedido ("hace 23 días", "hoy", "Sin pedidos") · Pedidos · Gastado. "Agregar cliente" abre un formulario corto (nombre, celular).
- [ ] **Step 2:** Ficha (reemplaza la lista, con "← Clientes"): nombre, celular, correo ("Sin cuenta en la web" si no tiene), los números, "Lo que más pide" (hasta 5, "3× SushiBurger Salmón · Crudo"), sus pedidos (#, fecha, total, estado) y "Editar" para nombre y celular (409 → mensaje).
- [ ] **Step 3:** typecheck; probar en la app con los clientes de las tareas anteriores, también con la lista vacía.
- [ ] **Step 4:** Actualizar `CLAUDE.md`; `tsc`, `lint`, `typecheck` y `next build` pasan.
- [ ] **Step 5:** Commit `feat(app): pantalla Clientes`.

### Después

- Subir la versión de la app (`desktop/package.json`) y generar el instalador solo cuando el usuario lo pida, junto con el cambio de Ventas que ya está hecho.
