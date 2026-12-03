# Clientes guardados (app del local)

Fecha: 2026-12-03 · Rama: `app-pedidos`

## Para qué

La mayoría de los clientes pide por WhatsApp y el local carga sus pedidos a mano en la app, escribiendo cada vez el
nombre y el celular. El dueño quiere tener a cada cliente guardado para:

- no volver a escribir nombre y celular al cargar un pedido;
- saber hace cuánto no pide cada cliente y qué suele pedir;
- más adelante, ofrecer descuentos exclusivos y un sistema de puntos (tipo Starbucks).

En WhatsApp el dueño marca con listas a cada cliente guardado; eso queda fuera del programa.

## Objetivos

- Un cliente tiene **id único, nombre y celular**; el **correo es opcional** (lo tiene solo si pidió alguna vez con
  cuenta en la web) y se puede completar después.
- Desde la app se marca a alguien como cliente con una opción ("Guardar como cliente").
- Cada pedido queda unido a su cliente por una referencia (`orders.client_id`), no solo por el celular.
- Pantalla "Clientes" en la app con hace cuánto no pide, cuántas veces pidió, cuánto gastó y lo que más pide.

## No objetivos (por ahora)

- Descuentos exclusivos y puntos: este cambio deja los datos listos (id del cliente, historial), no el mecanismo.
  Mientras tanto, la lista de "hace más que no pide" sirve para elegir a quién mandarle un código por WhatsApp.
- Mandar mensajes desde la app.
- Cualquier cambio para el cliente en la web.

## Anti-objetivos

- **Nada nuevo para el cliente en la web.** Pedir sigue igual: como invitado o con su cuenta (correo, que el navegador
  recuerda). No se le pide ningún dato más ni ve la palabra "cliente".
- No romper lo que ya anda: "pedido sin cuenta de la web" (`orders.customer_id` null) sigue significando "cargado a
  mano" para los pitidos y para los invitados.

## Enfoques considerados

- **A. Tabla `clients` aparte, unida con referencias (elegido).** El celular se usa solo para encontrar al cliente en
  el momento; después queda la referencia. El dueño lo eligió, con la condición de que la unión con la cuenta de la web
  y con los pedidos sea explícita y no solo por el celular.
- B. Reusar `customers` (cuentas de la web) con correo opcional: choca con que `customer_id` null hoy significa "pedido
  a mano" y con cuentas que pidieron con dos celulares; obliga a tocar mucho de lo probado.
- C. Solo una marca por celular, sin tabla: no alcanza para correo, descuentos ni puntos.

## Diseño

### Datos (migración 12)

```sql
CREATE TABLE clients (
  id text PRIMARY KEY,                 -- UUID
  name text NOT NULL,
  phone text NOT NULL UNIQUE,          -- 549XXXXXXXXXX (src/lib/phone.ts)
  customer_id text UNIQUE REFERENCES customers (id),  -- su cuenta de la web, si tiene
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN client_id text REFERENCES clients (id);
CREATE INDEX orders_client_id ON orders (client_id);
```

El correo no se guarda en `clients`: es el de su cuenta (`customers.email`, por `customer_id`).

### Cuándo un pedido queda unido a un cliente

- **Al crear un pedido** (web con cuenta, invitado o a mano): si su celular es el de un cliente, se anota `client_id`.
- **Al editar un pedido** desde la app: solo si cambió el celular se vuelve a buscar (si no, sigue siendo del mismo cliente).
- **Al guardar un cliente nuevo**: todos los pedidos anteriores con ese celular (y sin `client_id`) pasan a ser suyos,
  así el historial incluye lo de antes de este cambio.
- **Al cambiarle el celular a un cliente** desde su ficha: sus pedidos viejos siguen siendo suyos.

### Cuenta de la web y correo

- Si alguien con cuenta pide con el celular de un cliente que todavía no tiene cuenta, se anota `clients.customer_id`
  (y con eso su correo).
- *Decisión del implementador, a confirmar:* una cuenta de la web que hace su primer pedido **pasa a ser cliente sola**
  (ya tiene nombre, celular y correo); a los invitados y a los de WhatsApp se los marca a mano.
- Si una cuenta ya está unida a otro cliente, no se pisa (`customer_id` es único).
- Un pedido de una cuenta con un celular que no es de nadie es del cliente de esa cuenta.

### App del local

- **"+ Nuevo" / editar pedido:** al escribir el nombre o el celular aparecen los clientes que coinciden; al elegir uno
  se completan los dos. Si el celular ya es de un cliente se ve "Cliente: Ana"; si no, la casilla
  "Guardar como cliente" (marcada o no, a elección del implementador; propuesta: sin marcar).
- **Detalle de cualquier pedido** (web, invitado o a mano, no rechazado): "Guardar como cliente" si su celular no es de
  ninguno; si ya es, el nombre del cliente, que lleva a su ficha.
- **Pantalla "Clientes"** (en el menú lateral): buscador por nombre o celular, y lista con nombre, celular, último pedido
  ("hace 23 días"), cantidad de pedidos y total gastado; se ordena por nombre, por hace cuánto no pide o por gastado.
  Solo cuentan los pedidos confirmados.
- **Ficha del cliente:** nombre, celular y correo (si tiene cuenta); lo que más pide; sus pedidos (número, fecha,
  total); editar nombre y celular; "Agregar cliente" a mano (nombre y celular) desde la pantalla.

### API (con token del local)

- `GET /api/local/clientes?q=` lista con los números de arriba.
- `POST /api/local/clientes` `{ name, phone }` crea (y une los pedidos de ese celular). 409 si el celular ya es de otro.
- `GET /api/local/clientes/[id]` ficha con pedidos y lo más pedido.
- `PATCH /api/local/clientes/[id]` `{ name?, phone? }`. 409 si el celular ya es de otro.
- `StaffOrder` suma `clientId` y `clientName` (o null).

## Lo que queda al implementador

- Borrar clientes: propuesta, no por ahora (si se guarda uno mal, se corrige el nombre o el celular).
- Dos clientes no pueden tener el mismo celular; dos pueden tener el mismo nombre.
- Cómo se ve cada pantalla, siguiendo "App del local" de `DESIGN.md`.
- Las ventas no cambian.
