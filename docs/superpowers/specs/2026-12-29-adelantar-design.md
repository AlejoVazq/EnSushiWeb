# Adelantar — diseño

Fecha: 2026-12-29. Reemplaza al borrador que Claude armó sin pedirlo (apartado en `_borrador-adelantar/`, fuera de git).

## Objetivo

Antes de abrir, decirle al dueño cuántas **sushiburgers** y cuántos **rolls enteros sin cortar** tener hechos, para llegar al pico con la cocina más libre. Lo que falta se hace en el momento (como hoy), así que **sobrar es peor que faltar**. Cada noche guarda lo que predijo, lo que se adelantó, lo que se vendió y lo que sobró, y con eso el cálculo se mide y se mejora.

## Decisiones del dueño (2026-12-29)

- Se adelanta la producción entera de sushiburgers y los rolls sin cortar.
- Sobrar es peor que faltar: lo que falta se hace a pedido.
- Los **panes** de las burgers se pueden reutilizar al día siguiente; todo lo demás se tira. (Idea a probar: un roll que sobra convertirlo en hot roll al otro día.)
- Un roll entero rinde **10 piezas**.
- Al cierre se anota cuánto se adelantó y cuánto sobró o faltó.
- Es **solo para el dueño** (rol `admin`): la cocina no ve cuánto se vende.

## Lo que muestran los datos reales (copia del 2026-12-29)

- 20 noches con pedidos (desde el 20/11), 7 a 18 pedidos por noche. La mayoría cargados a mano.
- Unas 14 burgers por noche: Salmón crudo ~6, Langostinos ~4,5, Salmón cocido ~1,2, Atún ~1 (nueva).
- Unos 4,5 combos por noche, casi todos de 15 piezas: ~8 a 10 rolls por noche, repartidos entre 6 o 7 tipos.
- Los lunes 23/11 y 7/12 fueron feriados abiertos.
- Las pausas y el agotado guardados son alrededor de las 23:00: es el cierre, no recortan la noche.
- La hora de salida (`eta`) se concentra entre 21:00 y 22:30.

Con números tan chicos, promediar cada producto por día de la semana da ruido. El cálculo tiene que (1) estimar el tamaño de la noche, (2) repartirlo con la mezcla de muchas noches, y (3) decidir con probabilidades, no con un porcentaje del promedio.

## El cálculo (versión `v1`)

### Noches que cuentan

- Una noche = el día del local en que se cargó el pedido (antes de las 6:00 cuenta para el día anterior). Solo pedidos confirmados.
- Cuenta si tiene **al menos 3 pedidos**, no la marcó el dueño como "no cuenta" (lluvia, prueba, corte de luz) y es anterior a la noche que se calcula. Últimos 120 días.
- **Tipo de noche:** `regular` (día de apertura habitual) o `feriado` (día fuera de `openDays`, o en `extraOpenDates`).
- **Recortada:** pausa o agotado antes de las 22:30. Una noche con pausa temprana no sirve para el tamaño; un producto agotado temprano no sirve para la mezcla de esa noche.
- **Día especial:** fecha de `SPECIAL_DAYS` (descuento). No se mezcla con las comunes; si la noche a calcular es especial, la pantalla avisa.

### Qué se vendió en cada noche

- Burgers: por variedad (`sb-salmon:crudo`, `sb-langostinos`, …).
- Sushi: cada combo, caja o línea a mano es una **unidad de sushi** con sus piezas por tipo de roll. Los combos usan lo que el dueño cargó de cada combo (o partes iguales según la descripción hasta que lo cargue). Un tamaño que ya no existe (25) va en proporción al más cercano. Una línea a mano con "N p" / "N piezas" en el nombre se toma como mezcla: si nombra rolls conocidos, partes iguales entre ellos; si no, según la mezcla general.
- Pedidos viejos sin `items`: se leen del texto de `lines`.

### Tamaño de la noche

Noches de referencia para la noche a calcular:

1. Las últimas 8 del mismo día de la semana y del mismo tipo, sin las especiales ni las recortadas. Si hay 3 o más, son esas.
2. Si no, todas las noches regulares de las últimas 6 semanas; si el día tiene al menos una noche propia, se escalan por la relación entre ese día y el resto (achicada hacia 1 con pocos datos).
3. Para un feriado: los feriados anteriores si hay 2 o más; si no, como 2.

Cada noche de referencia pesa más cuanto más reciente (vida media de 4 semanas). El dueño puede corregir la noche ("Esta noche espero" −30 % … +30 %): multiplica el tamaño.

### Simulación

4000 noches simuladas (generador con semilla fija por día, así el número no cambia al recargar):

1. Se elige una noche de referencia según su peso.
2. Cantidad de burgers ~ Poisson(burgers de esa noche × factores); cantidad de unidades de sushi ~ Poisson(ídem).
3. Cada burger elige variedad según la **mezcla** (todas las noches que cuentan, por peso, con un mínimo para lo nuevo; sin lo que no se vende o está agotado esa noche).
4. Cada unidad de sushi es una unidad real del historial, elegida por peso (sin las de combos que ya no se venden o están agotados).

### Cuánto adelantar

Para cada cosa, la unidad `k` (la burger número k, o el roll entero número k) se adelanta si, en promedio, se vende al menos una parte `τ` de ella:

- Burger: P(se venden k o más) ≥ τ.
- Roll: piezas vendidas esperadas del roll k (entre 10·(k−1) y 10·k) ≥ τ × 10.

Niveles (el dueño elige uno para burgers y otro para rolls; se guarda en el servidor):

| Nivel | τ | Se lee |
|---|---|---|
| Prudente | 0,80 | Lo adelantado se vende entero en 4 de cada 5 noches |
| Medio | 0,67 | 2 de cada 3 noches |
| Jugado | 0,50 | 1 de cada 2 noches |

Arranca en Prudente (sobrar es lo peor).

**Panes:** como se reutilizan, van aparte con τ = 0,25 (alcanzan casi siempre). Si la noche anterior fue ayer y se anotaron panes sobrantes, se restan.

### Durante la noche

- "Ya pidieron" por cosa, y cuánto de lo adelantado ya se vendió.
- **Ritmo:** con la curva de cuándo llegan los pedidos (historial), compara lo pedido hasta ahora con lo normal a esa hora. Si va 30 % arriba o abajo, con al menos un cuarto de la noche pasada, lo dice.
- **Pico:** las horas de salida (`eta`) de las noches de referencia, por media hora.

## Guardar y aprender

Tabla nueva `prep_nights` (migración 19), una fila por noche:

- `forecast` (jsonb): versión del cálculo, niveles, ajuste, noches de referencia y, por cosa, el sugerido en cada nivel, el promedio y el rango. Se congela a la hora de apertura (17:00): hasta entonces se recalcula al abrir la pantalla.
- `adjustment` (−30…30), `excluded` (no cuenta), `note`.
- Cierre: `made` y `leftover` (jsonb, id → cantidad), `closed_at`, `closed_by`.

**Cierre de la noche:** por cosa, sugerido, "Adelanté" (precargado con el sugerido), vendido (de los pedidos), "Sobró" (precargado con adelantado − vendido, se corrige) y lo que faltó (se hizo a pedido). También "Esta noche no cuenta" y una nota.

**Cómo viene:**

- Noches cerradas: adelantado, vendido de lo adelantado, sobró; **cubierto** (% de lo vendido que ya estaba hecho) y **desperdicio** (% de lo adelantado que sobró), por burgers y por rolls, y si se cumplió lo que promete el nivel ("se vendió entero 3 de 5 noches; prometía 4 de 5").
- Prueba hacia atrás: cada nivel en las últimas 8 noches, calculado solo con las anteriores.
- Avisos: si sobra más de lo prometido 3 noches de las últimas 4, sugiere bajar de nivel; si se vende entero casi siempre y falta mucho, sugiere subir.

## Mejorar con el tiempo

- `npm run adelantar-prueba` corre la prueba hacia atrás sobre una base (copia local) con variantes del cálculo y muestra cubierto, desperdicio y error. Toda versión nueva tiene que ganarle a la actual antes de reemplazarla, y se guarda con su nombre (`v2`, …) en `forecast.algo`.
- Revisión semanal en "Cómo viene".

## Fuera de alcance

Clima y servicios externos (no se usan APIs de terceros), día del mes, insumos y kilos, la cocina viendo la pantalla.

## API

- `GET /api/local/adelantar?dia=AAAA-MM-DD` (admin): la noche (por defecto la próxima de apertura), con `days` para elegir otra y las últimas noches cerradas.
- `PUT /api/local/adelantar` (admin): `{ piecesPerRoll, combos, levels }`.
- `PATCH /api/local/adelantar/noche` (admin): `{ day, adjustment? , excluded?, note?, close?: { made, leftover } }`.

Los demás roles reciben 403 "Adelantar es solo para el administrador.".
