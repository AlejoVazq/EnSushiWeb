# Control del local: pagos, clientes, ubicación, stock y deliverys

Fecha: 2026-12-28. Estado: todas las etapas hechas para la app 0.8.0 (planes en `docs/superpowers/plans/2026-12-28-roles-salida-pagos.md` y `docs/superpowers/plans/2026-12-28-etapas-2-a-6.md`). Rama `app-pedidos`.

**Roles (decidido después):** el dueño tiene un usuario `admin`; la cocina no ve Ventas ni Stock ni el total del día. Verifican pagos el dueño y Tomás. El fondo del delivery sale de la caja y vuelve al cierre.

Ideas del dueño, ajustadas en tres rondas de preguntas. Se hace por etapas, en este orden; cada etapa se puede publicar sola.

## Equipo (para entender los casos)
- Alan hace las hamburguesas, Alejo el sushi, Tomás responde los pedidos y además reparte.
- Los días con mucho trabajo se suma Alejandro, que solo reparte. Si se atrasan, sale Tomás.

---

## Etapa 0 — Sacar el total facturado de la lista de pedidos
Arriba de la lista dice "Hoy: 14 confirmados · $ 521.000" (y lo mismo para otro día): cualquier empleado ve cuánto se facturó.
- Queda solo la cantidad: "Hoy: 14 confirmados" (`desktop/src/renderer/Orders.tsx`, `confirmedTotal`).
- El total queda en Ventas, que ya tiene PIN.
- Cambio chico: sale con la próxima versión de la app (y `public/local/`).

## Etapa 1 — "Listo / Salió" en el servidor y pagos verificados

### Listo / Salió
- Hoy "Salió" se guarda solo en la PC (`localStorage` `ensushi-salieron`). Pasa al servidor: `orders.dispatched_at` + quién lo marcó.
- **Envío:** "Salió" (como hoy).
- **Retiro:** "Listo". Además abre WhatsApp con "Tu pedido #N está listo, podés pasar a buscarlo por {BUSINESS.pickup.address}" y la página `/pedido/[id]` del cliente muestra "Listo para retirar".
- Con esto lo ven todas las PCs y el celular, y es el momento en que se descuenta el stock (etapa 4).

### Pagos verificados
- Todos los pagos se verifican (efectivo y transferencia): `orders.payment_verified_at` + `payment_verified_by` (usuario). Se muestra siempre quién y a qué hora.
- **Transferencia:** "Pago recibido" en el detalle, cuando llega el comprobante.
- **Efectivo de retiro:** "Cobrado" en el detalle, quien cobra en el mostrador.
- **Efectivo de envío:** al volver, el delivery deja el pago de ese pedido; en Caja se marca "Entregó $X" y eso lo verifica (reemplaza al "Entregó" de hoy).
- **Mixto:** se verifica cuando están las dos partes.
- La lista marca "pago sin verificar" en los confirmados; Caja muestra cuántos faltan; Ventas y el Excel suman una columna "Verificado (quién, hora)".

### Fondo del delivery
- El delivery arranca la noche con un fondo (hoy ~$ 10.000) que es suyo hasta el final: el cambio sale de ahí, no de cada pedido.
- Caja: un fondo por delivery por noche (en lugar del "cambio" pedido por pedido de hoy). Por cada envío en efectivo, lo que tiene que entregar es el total del pedido.

## Etapa 2 — Clientes para recuperar y código de fidelidad
- **Dirección donde más pide:** la más repetida entre sus envíos no rechazados (mejor con la etapa 3, que junta "Belgrano 450" y "belgrano 450 dpto b").
- **Para recuperar:** clientes con **3 pedidos confirmados o más** y **más de 14 días** sin pedir. Sección en Clientes y número en el menú lateral.
- **Qué pide más:** de `orders.items` (pedidos desde la migración 10; los anteriores no se pueden clasificar) se calcula lo gastado por apartado (`DiscountSection`: Sushiburgers, Combos, rolls, nigiris, Acompañamientos, Salsas). Se muestra en la ficha.
- **Mensaje de fidelidad:** "Mandar mensaje" en el cliente → el % lo elige quien lo manda (a mano), la duración por defecto 7 días. Se crea un código:
  - solo para ese cliente (por su celular o su cuenta), un solo uso;
  - aplica solo a lo que más pide (los demás apartados en `excludes`);
  - se abre WhatsApp con el mensaje y el código.
- Se guarda el contacto (cuándo, quién, qué código). El cliente no vuelve a "Para recuperar" hasta que pida de nuevo o pasen 30 días. En la ficha se ve si volvió con el código.
- Necesita: `discount_codes.client_id`, tabla de contactos.

## Etapa 3 — Ubicación (lo más barato posible)
- **Búsqueda automática con OpenStreetMap (Nominatim)**, gratis, desde el servidor, limitado a Arrecifes. Respetar sus reglas: 1 consulta por segundo, un User-Agent genérico del sistema y guardar el resultado (nunca se busca dos veces la misma dirección).
- Cada dirección de un cliente queda guardada con su punto y su estado: `aproximada` (OpenStreetMap, quizás solo la cuadra) o `confirmada`.
- **Confirmar a mano:** "Ver en Google Maps" abre la búsqueda; si está mal, se pega el link o las coordenadas de Google Maps y queda confirmada. Para los habituales alcanza con esto.
- **"¿Es esta la dirección?"**: un botón **opcional** en el detalle de un envío cuya dirección no está confirmada. Abre un WhatsApp **aparte** con el link de Google Maps del punto. Con la dirección confirmada, el botón no aparece más, salvo que el cliente cambie la dirección.
- El delivery recibe el link de Google Maps del punto.
- Actualizar Privacidad: se guarda la ubicación de la dirección de envío.

## Etapa 4 — Empaque en la comanda y Stock

### Que todos los pedidos salgan iguales
La comanda imprime el **empaque exacto** del pedido; quien arma no decide nada:
```
EMPAQUE
Sushi: 1 caja grande · 1 caja chica · 1 FM9
       3 soja · 3 palitos
Burgers: 2 clamshell · 2 nachos · 2 guacamole · 1 FM8
```
Lo calcula el servidor (una función pura compartida) y va en el pedido de la app.

### Reglas
- **Cajas de sushi:** Combo 15 → chica, 24 → grande, 40 → grande + chica. Arma tu combo: caja chica → chica, grande → grande.
- **Soja y palitos incluidos:** combo 15 → 1 y 1, 24 → 2 y 2, 40 → 3 y 3; caja chica 1 y 1, grande 2 y 2. Más las salsas y palitos comprados aparte (las salsas son blisters sellados).
- **Sushiburger:** 1 clamshell + 1 caja de nachos + 1 tarrito de guacamole cada una. Los nachos salen solo con las burgers.
- **Bolsas:** sushi (frío) y burgers (caliente) **nunca** van juntos.
  - Sushi: hasta 4 chicas y ninguna grande → FM8. Si no, FM9: una grande vale 2 chicas, entran 10 puntos (5 grandes, o 10 chicas muy apretadas). Si sobra, otra bolsa (lo que queda, si son ≤4 chicas, en FM8).
  - Burgers: hasta 3 → FM8; de 4 a 5 → FM9; más de 5 → otra bolsa.
- **Acompañamientos:** sin definir (no están a la venta).

### Stock
- Insumos: caja chica, caja grande, clamshell, caja de nachos, tarrito de guacamole, FM8, FM9, palitos y un blister por cada salsa.
- **Se descuenta al tocar "Salió" / "Listo"**, que muestra el empaque sugerido y deja corregirlo antes; se descuenta lo que de verdad salió.
- **Pedido editado o eliminado después de salir:** se corrige solo (se devuelve lo que se había descontado y se descuenta el nuevo empaque).
- Pantalla **Stock** en la app: cuánto queda, mínimo de aviso por insumo, cargar una compra, ajustar a mano con motivo ("se rompió una bolsa") e historial de movimientos.
- **Aviso** cuando un insumo baja de su mínimo, solo dentro de la app (en Stock y en el menú lateral). **No** marca nada como agotado.
- Tablas: `supplies` (nombre, cantidad, mínimo), `stock_moves` (insumo, ± cantidad, motivo `pedido` / `compra` / `ajuste`, pedido, usuario, nota, fecha).

## Etapa 5 — Deliverys
- Usuario propio para cada delivery (Alejandro). Tomás sigue con la app completa en el celular (`/local`).
- **Vista del delivery** (recortada, en el celular): los envíos confirmados del día, "Lo llevo yo", dirección con el link de Google Maps, cuánto cobrar y forma de pago, "Entregado".
- **Asignación sobre la marcha:** desde la app del local ("Lo lleva: Tomás / Alejandro") o desde su celular ("Lo llevo yo").
- Necesita un rol en los usuarios del local (`staff` / `delivery`): el delivery solo ve y toca sus envíos.
- **Más adelante:** un mapa con los envíos del día en la app del local; seguimiento en vivo para el cliente (desde una página web, solo con la pantalla prendida; si no alcanza, una app nativa).

## Etapa 6 — Aviso de "cocina cerrada" en la web
- Al pausar pedidos, la web muestra algo llamativo y animado que diga que se cerró la cocina porque no queda nada más (hoy solo cambia la banda).
- Sesión de diseño aparte, con 2 o 3 maquetas animadas en HTML para elegir. Debe respetar la reducción de movimiento.

---

## Pendiente de decidir
- Empaque de los acompañamientos (cuando se definan).
- Si un pedido solo de salsas lleva bolsa.
- Mínimos de aviso de cada insumo (se cargan en la app).
- Texto del mensaje de fidelidad y del "Listo para retirar".
- El fondo del delivery, ¿sale de la caja y vuelve al cierre (y entonces entra en la cuenta de Caja)?
- Usuarios: ¿cada empleado tiene el suyo o comparten uno? Define si "quién verificó" muestra a la persona y si los avisos de stock pueden ser solo para el dueño.
