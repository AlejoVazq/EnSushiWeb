# Repartos sugeridos — diseño

Fecha: 2026-12-29.

## Para qué

Con la mayoría de las direcciones ya ubicadas en el mapa, la app ayuda a que los envíos lleguen más fácil y con menos vueltas: **propone qué pedidos llevar juntos** (como mucho 4 por viaje, lo que entra en la caja del delivery) **y en qué orden pasar por cada casa**, y lo **dibuja en el mapa**. Al confirmar un envío nuevo, **sugiere una hora** para que salga con un viaje que ya está armado.

Es una ayuda: **las decisiones las siguen tomando ellos a mano**. No predice cuánto tarda en llegar cada pedido.

## Decisiones del dueño (2026-12-29)

- Predictivo y de ayuda; nada se asigna ni se confirma solo.
- Lo quiere en los dos momentos: **al confirmar un pedido nuevo** y **cuando el delivery está por salir**.
- Viajes de **hasta 4 pedidos**, contados como pedidos y no por tamaño: en la caja del delivery los contenedores pueden ir uno arriba del otro sin romperse, así que el tamaño no limita.
- Algoritmo: **"sumar al viaje que mejor le quede"** (opción 1 de 3; ver Enfoques).

## Objetivos

1. En "Mapa" (`MapScreen`): los viajes sugeridos para los envíos confirmados que no salieron, cada uno con un color, una línea desde el local que pasa por las casas en orden y la lista de viajes al costado ("Viaje del #812 · 21:30 · #812 → #815 → #809").
2. En el detalle de un envío **por responder** (`OrderDetail`, modo confirmar): si se puede sumar a un viaje, un botón junto a +15/+30/+45/+60 con la hora de ese viaje y con quién va ("21:30 · con #812 y #815"). Tocarlo pone la hora en el campo, igual que los botones rápidos.
3. En "Repartir" (`DeliveryApp`, lista y mapa): los envíos agrupados por viaje sugerido, en el orden de las paradas, con la misma línea en el mapa.
4. Se recalcula solo cada vez que cambia la lista (la app ya la consulta cada 5 s): pedido nuevo, confirmado, editado, salió o entregado.

## No objetivos

- No calcula horas de llegada ni le dice nada al cliente.
- No asigna deliverys ni marca nada en el servidor: es una cuenta que se hace en pantalla y no se guarda.
- No tiene en cuenta lo que tarda la cocina ni cuánto puede sacar a la vez: eso lo decide quien maneja la app.
- No usa APIs de rutas ni servicios pagos.
- Retiros en el local: quedan afuera.

## Anti-objetivos (fracaso aunque funcione)

- Que un pedido nuevo **rearme de golpe** viajes que ya estaban a la vista: confunde en plena noche.
- Que la app **ponga la hora sola**: el campo sigue arrancando vacío (regla de 2026-10-23).
- Que no se entienda **por qué** propone algo.

## Restricciones

- Sin dependencias nuevas. El cálculo va en un archivo **sin imports** en `src/lib/` (como `places.ts`), así lo incluye la app de `desktop/` tal cual.
- Corre en la app (renderer) con lo que ya trae `StaffOrder` (`place.lat/lng`, `eta`, `status`, `outAt`, `deliveredAt`, `driver`) y el punto del local (`GET /api/local/mapa` → `StaffMap.shop`).
- La pantalla "Repartir" la ven el delivery (que solo recibe sus envíos y los sin asignar) y cualquier usuario: el cálculo trabaja con la lista que tenga cada uno.
- `tsc` y lint de la raíz, y `npm run typecheck` de `desktop/`.

## Enfoques considerados

1. **Sumar al viaje que mejor le quede (elegido).** Se recorren los pedidos por hora; cada uno se suma al viaje con lugar y hora parecida al que menos camino le agrega, o abre uno nuevo. Después se ordenan las paradas de cada viaje probando todos los órdenes (4! = 24). Fácil de explicar, determinista y estable.
2. **Buscar el mejor reparto de la noche** (búsqueda local que mueve e intercambia pedidos entre viajes). Algo mejor con muchos pedidos, pero un pedido nuevo puede rearmar todo y cuesta explicar por qué. Se puede probar después contra las noches reales, como Adelantar.
3. **Zonas fijas del pueblo.** Predecible, pero casas a una cuadra en zonas distintas nunca van juntas y las zonas se dibujan a mano.

## El cálculo (`src/lib/routes.ts`)

**Entrada:** el punto del local y los envíos a repartir: id, número, punto (lat/lng, y si es aproximado), hora (`eta` "HH:MM") y delivery asignado (o null).

**Qué envíos entran:** de hoy, `confirmado`, `deliveryMethod === 'delivery'`, sin `outAt` y con punto. Los que no tienen punto no entran en ningún viaje y se listan aparte, como hoy en "Mapa". Los aproximados entran, con el borde punteado de siempre.

**Distancia:** en línea recta (haversine) × factor de calles `STREET_FACTOR = 1.3`. Se compara en metros: es un orden entre opciones, no una predicción de tiempo.

**Armado (determinista):**
1. Ordenar por hora y después por número.
2. Para cada envío, entre los viajes ya armados en los que:
   - hay lugar (menos de `MAX_STOPS = 4`),
   - la hora está dentro de `TIME_WINDOW_MIN = 15` minutos de la del primer pedido del viaje,
   - el delivery coincide (si los dos tienen uno asignado y es distinto, no van juntos; un sin asignar puede ir con cualquiera),
   - el camino que agrega al recorrido ordenado es como mucho `MAX_DETOUR_M = 1200`,
   
   elegir el que menos camino agrega. Si no hay ninguno, abrir un viaje nuevo.
3. Ordenar las paradas de cada viaje por el recorrido más corto local → paradas (sin contar la vuelta), probando todas las permutaciones.
4. La hora del viaje es la más temprana de sus pedidos.
5. Cada viaje se nombra por su primer pedido ("Viaje del #812") y su color sale de ese número, así no cambian de nombre ni de color cuando aparece otro viaje antes (decisión de Claude: con letras por hora, "llevá el viaje B" podía terminar siendo otro).

**Estabilidad:** el cálculo no guarda nada entre consultas: se rearma entero cada vez, igual en todas las PCs y celulares. Si la hora del pedido nuevo es posterior a las de los viajes armados, solo puede sumarse a uno o abrir otro. Si a un pedido se le pone a mano una hora anterior a las de otros ya confirmados, los viajes de después pueden reacomodarse. Se acepta así porque pasa poco y guardar el reparto anterior en cada pantalla complica más de lo que ayuda (decisión de Claude). También cambian cuando se edita la hora de uno o sale un pedido.

**Sugerencia para un pedido por responder** (`suggestTrip`): con los viajes armados como arriba, se buscan los que cumplen lugar, delivery y desvío (no la hora: es justamente la que se sugiere) y cuya hora no sea anterior a ahora + `MIN_LEAD_MIN = 20`. Se elige el que menos camino agrega y, antes de mostrarlo, se rearma todo con el pedido confirmado a esa hora para comprobar que de verdad cae en ese viaje: si no cae, se prueba el siguiente. Así el mapa muestra lo que prometió el botón (decisión de Claude). El botón muestra la hora y los números. Si no hay ninguno, no hay botón. Si el pedido no tiene punto, va un texto chico: "Sin ubicación: no puedo sugerir viaje".

**Explicación:** cada viaje y cada sugerencia llevan el motivo en una línea ("a 400 m del #812, sale a la misma hora"), visible en el `title` y en la lista de viajes.

Los parámetros son constantes con nombre al principio del archivo. Ajustarlos más adelante con datos reales (`out_at` → `delivered_at`) queda fuera de esta versión.

## Pantallas

- **`MapView`**: nueva prop opcional `routes: { id, color, points: {lat,lng}[] }[]` que dibuja polilíneas de Leaflet debajo de los pins. La paleta de colores de viaje vive en el CSS de la app, con colores distintos de los de estado.
- **`MapScreen`**: con el filtro "Pendientes", los viajes sugeridos en el mapa y la lista "Viajes sugeridos" arriba de la de envíos. Cada viaje muestra nombre, hora, paradas en orden (tocar una abre el pedido, como hoy) y el motivo. Los pins de un viaje muestran su número de parada en el `title`.
- **`OrderDetail`**: el botón sugerido va antes de los rápidos, se ve presionado si puso la hora y el atajo es `0`. Solo para envíos `nuevo`. La app necesita la lista de hoy y el punto del local; si el punto del local todavía no llegó, no hay sugerencia.
- **`DeliveryApp`**: en Lista, los envíos agrupados bajo "Viaje del #812 · 21:30" en orden de parada (los que ya salieron, arriba como hoy); en Mapa, las mismas líneas.

## Cómo se prueba

- Un script `scripts/repartos-prueba.mjs` (o el mismo patrón de `adelantar-prueba`) que corre el cálculo sobre una base local con las noches reales e imprime los viajes de cada noche, para mirarlos a ojo. **Nunca contra producción.**
- En el navegador, con el puente simulado y pedidos de prueba de desarrollo ubicados en Arrecifes: "Mapa", el detalle de un pedido nuevo y "Repartir".

## Lo que decide quien lo construya

- Los colores exactos de viaje, el texto de los motivos y dónde va exactamente la lista en "Repartir" (mobile).
- Si `routes.ts` exporta una sola función o varias.
