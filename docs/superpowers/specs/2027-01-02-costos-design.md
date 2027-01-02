# Costos y Gestión — diseño

Fecha: 2027-01-02. Es la etapa 1 del plan de mejoras. El dueño la aprobó el mismo día.

Los números de los ejemplos son inventados. Los reales, las recetas y los proveedores viven solo en la base de datos: el repositorio es público.

## Para qué

Saber cuánto cuesta de verdad cada producto y cuánto deja, contando lo que se pierde en el camino (piel, hielo, recortes). Con eso se elige proveedor, se ponen los precios y se decide qué piezas quedan en la carta.

## Lo que pidió el dueño (2027-01-02)

- El costo real de cada producto, con todo dentro del programa: packaging, insumos de cocina e insumos de comida.
- Reconocer el desperdicio pesando: el salmón antes y después de porcionar; los langostinos congelados, descongelados, fritos y los usados en la noche.
- Comparar formas de comprar (salmón entero o filet, cajón de paltas) y proveedores.
- Bajar el costo de las Sushiburgers.
- Usar sus planillas y facturas como punto de partida, y estimar lo que todavía no se pueda medir. Las cantidades van como él las piensa: media palta, un cuarto de atado.
- Separar el programa en dos: la cocina y la gestión.

## Objetivos

1. Pantalla **Costos** con tres pestañas: Productos, Insumos y Recetas.
2. El menú de la app, en dos partes: **Local** y **Gestión**. Gestión la ve solo el administrador: Adelantar, Ventas, Costos y Stock.
3. Cargar una sola vez cada cosa: el empaque, lo vendido y los rolls de cada combo salen de lo que la app ya sabe.
4. Usable en la PC y en el celular (`ensushi.ar/local`).

## No objetivos

- Gastos fijos, sueldos y resultado del mes: etapa 3.
- Inventario de comida: no se cuenta cuánto salmón queda.
- No cambia precios de la carta; solo informa.
- La cocina no ve costos. Pesar desde la cocina llega en la etapa 2.

## Anti-objetivos (fracaso aunque funcione)

- **Mostrar un costo más bajo que el real** porque falta cargar algo. Si falta un dato, no hay costo: dice qué falta.
- **Dar trabajo todas las noches.** Se carga al comprar; se pesa cada tanto.
- Que no se entienda de dónde sale un número.

## Enfoques considerados

1. **Última compra, pesadas y recetas dentro de la app (elegido).** Poco para cargar, y cada costo se actualiza solo con la compra siguiente. No dice cuánto queda en la heladera.
2. **Una planilla de Excel.** Sin programar nada, pero las ventas, el empaque y los combos se copian a mano y queda vieja enseguida.
3. **Inventario completo**, descontando ingredientes con cada pedido. Es lo más preciso, pero obliga a cargar todo lo que entra y a contar cada noche. Si se saltea una semana, los números mienten.

## Pantallas

### El menú, en dos

```
[ Local | Gestión ]        solo lo ve el administrador
  Adelantar
  Ventas
  Costos
  Stock
```

Local tiene el resto, como hoy. Al pasar de un lado al otro se vuelve a la última pantalla que se miró. Los pedidos nuevos siguen sonando, y la banda "N pedidos por responder" aparece en las dos partes.

### Productos

```
Costos                                     [Productos] Insumos  Recetas
Lo que cuesta cada producto y lo que te deja, antes de sueldos, alquiler y servicios.
La meta: insumos y empaque hasta el [35] % del precio.

Sushiburgers          Cuesta     Precio     Te deja    Del precio   Vendidas
Salmón · Crudo  ›     $ 7.258    $ 16.000   $ 8.742    45 %         96
Langostinos     ›     $ 5.742    $ 15.000   $ 9.258    38 %         71
  Estimado: falta pesar Langostinos

Combos
Combo Salmón · 15 ›   $ 8.151    $ 34.000   $ 25.849   24 %         18
Combo Green · 15  ›   Falta: receta de Roll Mango
```

Al tocar un producto se abre su detalle:

```
Arroz de sushi   170 g                                        $   447
Salmón           75 g                                         $ 3.357
Palta            0,3 u.                                       $   420
…
Empaque          1 clamshell · 1 nachos · 1 guacamole · 1 FM8 $   760
Insumos $ 6.498 + empaque $ 760 = $ 7.258
Para llegar al 35 % tendría que salir $ 21.000.
```

Cada "Falta" es un link a donde se carga. Los productos que todavía no están a la venta (Arma tu combo) van aparte, al final y plegados.

### Insumos

```
Comida                Última compra         Se aprovecha          Listo para usar
Salmón  ›             $ 40.000 el kilo ↑11 %   89 % · 1 pesada    $ 44.755 el kilo
Palta   ›             $ 1.400 cada una                            $ 1.400 cada una
Mango   ›             Sin precio
Empaque y salsas
Caja grande  ›        $ 620 cada una
```

Adentro de un insumo se comparan sus formas de comprarlo:

```
‹ Insumos     Salmón                     Por semana usás 3,1 kg
                  Precio             Se aprovecha       Listo para usar
Entero            $ 25.000 el kilo   64 % · publicado   $ 39.063 el kilo   La que más conviene
Filet con piel    $ 40.000 el kilo   89 % · 1 pesada    $ 44.755 el kilo   Conviene si baja de $ 34.912
  en uso          Alcanza para 6 días
[Anotar compra]  [Anotar precio]  [Pesar]
Compras y precios (últimos 20)     Pesadas (últimas 10)
```

- **Anotar compra:** lo que pagaste. Es lo que usan los costos.
- **Anotar precio:** lo que te pasó un proveedor, para comparar. No cambia ningún costo.
- **Lo que se cuenta** (paltas, mangos, atados, huevos, hojas de nori) va por unidad: el cajón se anota con las que se pueden usar, y no se pesa.
- **Pesar:** lo que pierde peso. Los pasos de ese insumo ("Congelado", "Descongelado", "Frito", "Usado en la noche") y, mientras se escribe, "Se aprovecha el 76 %".

### Recetas

Preparaciones (Arroz de sushi, Guacamole), Sushiburgers, Rolls, Nigiris y Salsas, cada una con su costo o con lo que le falta.

```
Roll Mango: para 1 roll entero (10 piezas)
Arroz de sushi      [ 130 ] g
Alga nori (hoja)    [ 1   ] u.
Mango               [     ] u.
[+ Otro ingrediente]   [Copiar de…]                         [Guardar]
```

Los ingredientes ya vienen sugeridos según la descripción de la carta: faltan solo las cantidades. "Copiar de…" trae los de otra receta: sirve para el crudo y el cocido, o si dos nombres son el mismo roll.

## Las cuentas

- **Precio que se usa:** el de la última compra, no un promedio. Con inflación, es lo que cuesta reponer. Si nunca se compró, el último precio anotado.
- **Se aprovecha:** lo que quedó en el último paso sobre lo que vino, sumando las últimas 5 pesadas de esa forma. Lo que suma al freír no cuenta, porque es panko y aceite: desde "Frito" se compara lo que salió con lo que se frió. Sin pesadas propias, una tabla publicada (salmón y lomo de atún); sin tabla, cuenta entero. En los dos casos, si es algo que pierde peso, el producto avisa: "Estimado: falta pesar Langostinos". El atún en lata va por su peso escurrido y no se pesa.
- **Las recetas van en crudo:** ya limpio o descongelado, antes de empanar. Es como se porciona en la cocina.
- **Empaque:** el que ya calcula la app, como si el producto fuera solo en el pedido, con su bolsa.
- **Salsas en blister** (soja, teriyaki, Buenos Aires, wasabi): cuestan lo que el blister más su receta. Sin receta, se toma como comprado ya lleno.
- **Te deja:** precio menos insumos y empaque. Sin sueldos, alquiler, servicios ni descuentos.
- **Precio para la meta:** se redondea para arriba a $ 500.
- **Uso por semana:** lo que sale de las recetas por lo vendido en 28 días. Lo escrito a mano no se puede contar y la pantalla dice cuántas unidades son.
- **Conviene si baja de:** lo que cuesta la mejor de las otras formas, lista para usar, por lo que se aprovecha de ésta.

Todo esto ya está escrito y probado fuera de la app: 25 pruebas, en `docs/superpowers/plans/2027-01-02-costos/`.

## Qué se carga y cuándo

| Qué | Cuándo | Dónde |
|---|---|---|
| Lo que pagaste | En cada compra | Costos → Insumos, o Stock si es empaque |
| Precio de un proveedor | Cuando consultás | Costos → Insumos |
| Pesadas | 3 al empezar; después, al cambiar de proveedor o de forma de cortar | Costos → Insumos |
| Recetas | Una vez, y cuando cambian | Costos → Recetas |
| Qué rolls trae cada combo | Una vez | Adelantar → Combos (ya existe) |

Comprar empaque suma al stock y guarda el precio, se cargue en Costos o en Stock: nunca dos veces. Si ya lo contaste en Stock, le sacás la marca a `Sumar al stock` y se guarda solo el precio.

## Casos que tienen que salir bien

- **Cambiar el nombre de un roll en Adelantar:** la receta vieja no se pierde, queda disponible en "Copiar de…".
- **Un cero de más:** si el precio nuevo es 5 veces mayor o menor que el anterior, avisa antes de guardar. No bloquea.
- **Borrar un insumo que se usa:** no deja, y dice en qué recetas está.
- **Una preparación adentro de sí misma:** no deja.
- **Sin nada cargado:** la pantalla explica por dónde empezar y cuánto falta.
- **Sin conexión al guardar:** muestra el error y no borra lo escrito.

## Datos

Migración 20: `cost_items` (insumos), `cost_prices` (compras y precios), `cost_weighings` (pesadas), `cost_recipes` (recetas y preparaciones). Vienen cargados 21 insumos con nombre y unidad, y las 2 preparaciones, sin precios ni cantidades. La meta se guarda en `shop_settings`. Cantidades en gramos, mililitros o unidades; plata en pesos enteros.

`GET` y `POST /api/local/costos`, solo para el administrador. Cada guardado devuelve todo recalculado.

## Lo que decidí y conviene que mires

- El selector **Local | Gestión** mueve Adelantar, Ventas y Stock a Gestión.
- Stock se acomoda en el celular, donde hoy queda cortado, porque ahí se suman el precio y el proveedor.
- La meta arranca en 35 %.
- Los 21 insumos con que arranca la lista salen de la carta, de las fotos y de la planilla del dueño. Se agregan y se renombran desde la pantalla.
- El costo del aceite se carga en la receta de cada burger (mililitros por burger), según lo que descartes por semana.
