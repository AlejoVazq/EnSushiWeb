import { randomUUID } from 'node:crypto';

import { cartTotal, lineMenuItems, lineSubtotal, restoreItems } from '@/lib/cartItems';
import { getLineDetail, getLineName } from '@/lib/cartLine';
import { createOrder, NOTES_MAX_LENGTH, validateCheckout, type CheckoutForm } from '@/lib/checkout';
import { normalizeCode } from '@/lib/discounts';
import { computePackaging } from '@/lib/packaging';
import { BUSINESS } from '@/config/business';
import { formatList } from '@/lib/format';
import { normalizePhone } from '@/lib/phone';
import { checkSchedule, getScheduleStatus, getShopDate } from '@/lib/schedule';
import type { CartItem, DiscountCode, OrderDetails } from '@/types';
import type {
  CustomerOrder,
  DeliveryTracking,
  ManualOrderLine,
  OrderLineSnapshot,
  OrderStatus,
  PackagingLine,
  StaffOrder,
  StaffPlace,
} from '@/types/pedidos';

import { attachOrder } from './clients';
import type { StaffUser } from './auth';
import { ensureDriverFloat } from './cash';
import { getDb } from './db';
import { checkServerCode } from './discounts';
import { requestDate } from './http';
import { getLiveMenu } from './liveMenu';
import { locateLater, placesFor } from './places';
import { readPackaging, setOrderPacked } from './stock';
import { clearPosition, positionOf } from './driverPositions';

/** A customer (or a guest's phone) can't have more than this many orders waiting for the shop's answer */
const MAX_PENDING_PER_CUSTOMER = 3;
/** A guest's checkout sent faster than this after opening it is a robot's (a person has to at least reach the button) */
const MIN_GUEST_FILL_MS = 2000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

export type CreateOrderResult = { ok: true; id: string } | { ok: false; status: number; error: string };

/** The requested lines against the current menu; null if any isn't valid or there are none */
export const readItems = (rawItems: readonly unknown[]): { items: CartItem[] } | null => {
  const items = restoreItems({ items: rawItems });
  return items.length === 0 || items.length !== rawItems.length ? null : { items };
};

/** What to tell whoever is ordering if a line has something marked as sold out today */
export const soldOutError = (items: readonly CartItem[], soldOutIds: readonly string[], place: 'carrito' | 'pedido'): string | null => {
  const names = [...new Set(items.flatMap(lineMenuItems).filter((item) => soldOutIds.includes(item.id)).map((item) => item.name))];
  if (names.length === 0) return null;
  const [verb, remove] = names.length === 1 ? ['se agotó', 'Sacalo'] : ['se agotaron', 'Sacalos'];
  return `${formatList(names)} ${verb} hoy. ${remove} del ${place} para seguir.`;
};

/** The code, only if it's the discount the order ended up with */
export const usedCodeOf = (order: OrderDetails, code: string): string | null =>
  order.discount?.label === normalizeCode(code) ? order.discount.label : null;

/** A line as text and prices of this moment (the menu can change later) */
export const snapshotLine = (item: CartItem): OrderLineSnapshot => ({
  quantity: item.quantity,
  name: getLineName(item),
  detail: getLineDetail(item),
  subtotal: lineSubtotal(item),
});

/** Lines typed by hand: limits of what the app can send */
export const CUSTOM_NAME_MAX = 80;
export const CUSTOM_DETAIL_MAX = 160;
const MAX_LINE_QUANTITY = 999;

/**
 * A line as it's saved to edit the order later: only the fields of its kind (the request may carry more).
 * Menu lines are checked against the menu elsewhere (readItems); here only their shape.
 */
export const toManualLine = (raw: unknown, allowCustom: boolean): ManualOrderLine | null => {
  if (!isRecord(raw) || typeof raw.quantity !== 'number' || !Number.isInteger(raw.quantity)) return null;
  const { quantity } = raw;
  if (quantity < 1 || quantity > MAX_LINE_QUANTITY) return null;
  switch (raw.kind) {
    case 'box':
      return typeof raw.size === 'string' && isRecord(raw.steps)
        ? {
            kind: 'box',
            size: raw.size,
            steps: Object.fromEntries(Object.entries(raw.steps).filter((entry): entry is [string, number] => typeof entry[1] === 'number')),
            quantity,
          }
        : null;
    case 'extra':
      return typeof raw.itemId === 'string' ? { kind: 'extra', itemId: raw.itemId, quantity } : null;
    case 'custom': {
      if (!allowCustom) return null;
      const name = text(raw.name, CUSTOM_NAME_MAX).trim();
      const detail = text(raw.detail, CUSTOM_DETAIL_MAX).trim();
      const { price } = raw;
      if (!name || typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > MAX_CASH) return null;
      return { kind: 'custom', name, detail: detail || null, price, quantity };
    }
    // Carts saved before boxes existed have no kind: they're product lines
    case 'product':
    case undefined:
      return typeof raw.productId === 'string'
        ? {
            kind: 'product',
            productId: raw.productId,
            ...(typeof raw.pieces === 'number' && { pieces: raw.pieces }),
            ...(typeof raw.optionId === 'string' && { optionId: raw.optionId }),
            quantity,
          }
        : null;
    default:
      return null;
  }
};

/** Saves the order with its lines as text and prices of this moment (the menu can change later) */
export const insertOrder = async (
  order: OrderDetails,
  who: {
    customerId: string | null;
    phone: string;
    email: string | null;
    usedCode: string | null;
    guest?: boolean;
    /** Orders loaded by hand: their lines as menu references, to edit them later */
    items?: ManualOrderLine[];
  },
): Promise<OrderRow> => {
  const lines = order.items.map(snapshotLine);
  const db = await getDb();
  const [row] = await db.query<OrderRow>(
    `INSERT INTO orders (id, customer_id, customer_name, phone, email, delivery_method, address, payment_method,
       lines, subtotal, discount_label, discount_amount, delivery_fee, total, discount_code, notes, guest, items)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     RETURNING *`,
    [
      randomUUID(),
      who.customerId,
      order.customer.name,
      who.phone,
      who.email,
      order.fulfillment.method,
      order.fulfillment.method === 'delivery' ? order.fulfillment.address : null,
      order.paymentMethod,
      JSON.stringify(lines),
      cartTotal(order.items),
      order.discount?.label ?? null,
      order.discount?.amount ?? 0,
      order.deliveryFee,
      order.total,
      who.usedCode,
      order.notes || null,
      who.guest ?? false,
      who.items ? JSON.stringify(who.items) : null,
    ],
  );
  if (!row) throw new Error('El pedido no se guardó.');
  if (row.delivery_method === 'delivery') locateLater(row.address);
  // The order is already saved: a failure linking its client must not turn it into an error (the customer would send
  // it again); saving the client later links it
  try {
    return { ...row, client_id: await attachOrder(row.id, who.phone, who.customerId, order.customer.name) };
  } catch (cause) {
    console.error('No se pudo unir el pedido a su cliente', cause);
    return row;
  }
};

/**
 * POST /api/pedidos. The cart arrives as menu references (the same format the phone saves); every price,
 * discount and the total are rebuilt here from the menu, never taken from the request.
 * `who`: the logged-in customer, or nulls for a guest (no account: only the discount codes open to guests, and a trap for robots).
 */
export const createOrderFromRequest = async (
  who: { customerId: string | null; email: string | null },
  body: unknown,
): Promise<CreateOrderResult> => {
  if (!isRecord(body) || !Array.isArray(body.items)) return { ok: false, status: 400, error: 'Pedido inválido.' };
  const { customerId, email } = who;
  const guest = customerId === null;
  if (guest) {
    // A hidden field a person never sees, and a form filled faster than anyone could
    if (typeof body.website === 'string' && body.website.trim() !== '') return { ok: false, status: 400, error: 'Pedido inválido.' };
    if (typeof body.elapsedMs !== 'number' || body.elapsedMs < MIN_GUEST_FILL_MS) {
      return { ok: false, status: 429, error: 'Esperá un momento y probá de nuevo.' };
    }
  }

  const date = requestDate(body.ahora);
  const live = await getLiveMenu(date);
  const schedule = getScheduleStatus(date, live);
  if (!checkSchedule(schedule).canCheckout) {
    const error = schedule.isPaused ? 'Por hoy no tomamos más pedidos.' : 'Ahora no estamos tomando pedidos.';
    return { ok: false, status: 409, error };
  }

  const read = readItems(body.items);
  if (!read) return { ok: false, status: 409, error: 'Algo de tu pedido ya no está disponible. Revisá el carrito.' };
  const { items } = read;

  // Marked as sold out from the shop's app after the customer added it
  const soldOut = soldOutError(items, live.soldOut, 'carrito');
  if (soldOut) return { ok: false, status: 409, error: soldOut };

  const form: CheckoutForm = {
    name: text(body.name, 60),
    deliveryMethod: body.deliveryMethod === 'pickup' || body.deliveryMethod === 'delivery' ? body.deliveryMethod : null,
    address: text(body.address, 160),
    paymentMethod:
      body.paymentMethod === 'cash' || body.paymentMethod === 'transfer' || body.paymentMethod === 'mixed'
        ? body.paymentMethod
        : null,
    notes: text(body.notes, NOTES_MAX_LENGTH),
    discountCode: text(body.discountCode, 40),
  };
  const errors = validateCheckout(form);
  const firstError = Object.values(errors)[0];
  if (firstError) return { ok: false, status: 400, error: firstError };

  const phone = normalizePhone(text(body.phone, 40));
  if (!phone) return { ok: false, status: 400, error: 'Revisá el celular: código de área y número.' };

  // A code from the shop's app: paused or used up since the customer applied it, the order stops here so the
  // total they saw never changes behind their back
  let extraCodes: DiscountCode[] = [];
  if (form.discountCode) {
    const check = await checkServerCode(form.discountCode, { customerId, phone });
    if (check && !check.ok) return { ok: false, status: 409, error: `${check.error} Quitalo para seguir.` };
    if (guest && !check?.openToGuests) {
      return { ok: false, status: 401, error: 'Ese código es para clientes registrados. Ingresá con tu correo o quitalo para seguir.' };
    }
    if (check?.ok) extraCodes = [check.definition];
  }

  const order = createOrder(form, items, date, extraCodes);
  if (!order) return { ok: false, status: 400, error: 'Pedido inválido.' };
  // Kept as menu references too, so the shop's app can edit the order
  const refs = body.items.map((raw) => toManualLine(raw, false));
  // The code, only if it's the discount the order ended up with (a special day can save more)
  const usedCode = usedCodeOf(order, form.discountCode);

  const db = await getDb();
  const [pending] = await db.query<{ count: number }>(
    guest
      ? "SELECT count(*)::int AS count FROM orders WHERE phone = $1 AND guest AND status = 'nuevo'"
      : "SELECT count(*)::int AS count FROM orders WHERE customer_id = $1 AND status = 'nuevo'",
    [guest ? phone : customerId],
  );
  if ((pending?.count ?? 0) >= MAX_PENDING_PER_CUSTOMER) {
    return { ok: false, status: 429, error: 'Ya tenés pedidos esperando confirmación. Esperá la respuesta del local.' };
  }

  const row = await insertOrder(order, {
    customerId,
    phone,
    email,
    usedCode,
    guest,
    ...(refs.every((ref) => ref !== null) && { items: refs.filter((ref): ref is ManualOrderLine => ref !== null) }),
  });
  return { ok: true, id: row.id };
};

// ─── Reading ────────────────────────────────────────────────────────────────

export interface OrderRow {
  id: string;
  number: number;
  created_at: Date | string;
  customer_id: string | null;
  customer_name: string;
  phone: string;
  email: string | null;
  delivery_method: 'pickup' | 'delivery';
  address: string | null;
  payment_method: 'cash' | 'transfer' | 'mixed';
  cash_amount: number | null;
  notes: string | null;
  lines: OrderLineSnapshot[] | string;
  subtotal: number;
  discount_label: string | null;
  discount_amount: number;
  delivery_fee: number;
  total: number;
  status: OrderStatus;
  eta: string | null;
  reject_reason: string | null;
  printed_at: Date | string | null;
  print_requested_at: Date | string | null;
  driver: string | null;
  driver_float: number | null;
  driver_returned: number | null;
  out_at: Date | string | null;
  out_by: string | null;
  payment_verified_at: Date | string | null;
  payment_verified_by: string | null;
  packed: PackagingLine[] | string | null;
  delivered_at: Date | string | null;
  guest: boolean;
  adjustment: number;
  discount_code: string | null;
  items: ManualOrderLine[] | string | null;
  client_id: string | null;
  /** Only when the query joins it (see `withClients`) */
  client_name?: string | null;
}

/** pg parses jsonb; keep working if a driver hands it back as text */
const jsonColumn = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

const iso = (value: Date | string): string => new Date(value).toISOString();

export const toStaffOrder = (row: OrderRow): StaffOrder => ({
  id: row.id,
  number: row.number,
  createdAt: iso(row.created_at),
  customerName: row.customer_name,
  phone: row.phone,
  email: row.email,
  // Loaded by hand in the shop's app (a guest's order has no account either, but came from the site)
  manual: row.customer_id === null && !row.guest,
  deliveryMethod: row.delivery_method,
  address: row.address,
  paymentMethod: row.payment_method,
  cashAmount: row.cash_amount,
  notes: row.notes,
  lines: jsonColumn(row.lines),
  items: row.items === null ? null : jsonColumn(row.items),
  adjustment: row.adjustment ?? 0,
  discountCode: row.discount_code,
  subtotal: row.subtotal,
  discountLabel: row.discount_label,
  discountAmount: row.discount_amount,
  deliveryFee: row.delivery_fee,
  total: row.total,
  status: row.status,
  eta: row.eta,
  rejectReason: row.reject_reason,
  printedAt: row.printed_at ? iso(row.printed_at) : null,
  printRequestedAt: row.print_requested_at ? iso(row.print_requested_at) : null,
  driver: row.driver,
  driverFloat: row.driver_float,
  driverReturned: row.driver_returned,
  outAt: row.out_at ? iso(row.out_at) : null,
  outBy: row.out_by,
  paymentVerifiedAt: row.payment_verified_at ? iso(row.payment_verified_at) : null,
  paymentVerifiedBy: row.payment_verified_by,
  packaging: computePackaging(row.items === null ? null : jsonColumn(row.items)),
  packed: row.packed === null || row.packed === undefined ? null : jsonColumn(row.packed),
  deliveredAt: row.delivered_at ? iso(row.delivered_at) : null,
  place: null,
  clientId: row.client_id ?? null,
  clientName: row.client_name ?? null,
});

/** Orders for the shop's app, with the name of the client each belongs to */
export const withClients = async (rows: readonly OrderRow[]): Promise<StaffOrder[]> => {
  const ids = [...new Set(rows.map((row) => row.client_id).filter((id): id is string => id !== null))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const db = await getDb();
    const found = await db.query<{ id: string; name: string }>('SELECT id, name FROM clients WHERE id = ANY($1)', [ids]);
    for (const client of found) names.set(client.id, client.name);
  }
  const places = await placesFor(rows.flatMap((row) => (row.delivery_method === 'delivery' && row.address ? [row.address] : [])));
  return rows.map((row) => ({
    ...toStaffOrder({ ...row, client_name: row.client_id ? (names.get(row.client_id) ?? null) : null }),
    place: row.delivery_method === 'delivery' && row.address ? (places.get(row.address) ?? null) : null,
  }));
};

export const withClient = async (row: OrderRow): Promise<StaffOrder> => {
  const [order] = await withClients([row]);
  if (!order) throw new Error('Pedido vacío.');
  return order;
};

const ORDER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DELETE /api/local/pedidos/[id] (behind the Ventas PIN): gone for good, from Ventas, Caja and the client's history,
 * and a discount code it used gets that use back. If it was the last number, the next order takes it again (owner,
 * 2026-12-29: a cancelled #234 leaves the next one as #234); a number in the middle stays unused. False if it didn't exist.
 */
export const deleteOrder = async (orderId: string): Promise<boolean> => {
  if (!ORDER_ID_PATTERN.test(orderId)) return false;
  const db = await getDb();
  // What it took from the stock goes back first
  const rows = await db.transaction(async (tx) => {
    // No order can be created meanwhile (and one being created is waited for), so the numbering can be set back safely
    await tx.query('LOCK TABLE orders IN SHARE ROW EXCLUSIVE MODE');
    await setOrderPacked(tx, orderId, null, null, 'Pedido eliminado');
    const deleted = await tx.query<{ id: string }>('DELETE FROM orders WHERE id = $1 RETURNING id', [orderId]);
    if (deleted.length > 0) {
      await tx.query(`SELECT setval(pg_get_serial_sequence('orders', 'number'), COALESCE((SELECT max(number) FROM orders), 0) + 1, false)`);
    }
    return deleted;
  });
  return rows.length > 0;
};

/** Unanswered orders older than today still show in today's list for this long, so none gets lost at midnight */
const PENDING_HOURS = 18;

/**
 * The shop app's list, newest first: one day's orders ("YYYY-MM-DD" in the shop's time zone). Today's also carries
 * the ones still waiting for an answer from the night before.
 */
export const listStaffOrders = async (day: string, isToday: boolean): Promise<StaffOrder[]> => {
  const db = await getDb();
  const rows = await db.query<OrderRow>(
    `SELECT * FROM orders
     WHERE (created_at AT TIME ZONE $2)::date = $1::date
        OR ($3 AND status = 'nuevo' AND created_at > now() - make_interval(hours => $4))
        -- A comanda sent to the shop's printer from another PC, even an older order's: the shop's PC has to see it
        OR ($3 AND print_requested_at IS NOT NULL)
     ORDER BY created_at DESC LIMIT 300`,
    [day, BUSINESS.schedule.timeZone, isToday, PENDING_HOURS],
  );
  return withClients(rows);
};

/** A driver's name in the orders, from their username: "alejandro" → "Alejandro" */
export const driverName = (username: string): string => username.charAt(0).toUpperCase() + username.slice(1);

/**
 * A driver's screen: tonight's confirmed deliveries that are theirs (whatever the case of the name loaded by hand)
 * or nobody's yet, the ones still to deliver first by time.
 */
export const listDriverOrders = async (day: string, driver: string): Promise<StaffOrder[]> => {
  const db = await getDb();
  const rows = await db.query<OrderRow>(
    `SELECT * FROM orders
     WHERE (created_at AT TIME ZONE $2)::date = $1::date
       AND status = 'confirmado' AND delivery_method = 'delivery'
       AND (driver IS NULL OR lower(driver) = lower($3))
     ORDER BY delivered_at IS NOT NULL, eta, created_at LIMIT 100`,
    [day, BUSINESS.schedule.timeZone, driver],
  );
  return withClients(rows);
};

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** A sales export covers at most this many days */
const MAX_SALES_DAYS = 400;

export type SalesResult = { ok: true; orders: StaffOrder[] } | { ok: false; error: string };

/** Confirmed orders (the sales) from `from` to `to`, both "YYYY-MM-DD" in the shop's time zone and included, oldest first */
export const listSales = async (from: string, to: string): Promise<SalesResult> => {
  if (!DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) return { ok: false, error: 'Las fechas van como AAAA-MM-DD.' };
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (Number.isNaN(days) || days < 0) return { ok: false, error: 'La fecha de inicio va antes que la de fin.' };
  if (days > MAX_SALES_DAYS) return { ok: false, error: 'Elegí un período más corto (hasta un año).' };
  const db = await getDb();
  const rows = await db.query<OrderRow>(
    `SELECT * FROM orders
     WHERE status = 'confirmado' AND (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
     ORDER BY created_at`,
    [from, to, BUSINESS.schedule.timeZone],
  );
  return { ok: true, orders: await withClients(rows) };
};

/**
 * An order for its status page: a guest's or one loaded by hand with its link (the id is a random UUID), an account's
 * only with that account's session. Null otherwise.
 */
export const getCustomerOrder = async (customerId: string | null, orderId: string): Promise<CustomerOrder | null> => {
  const db = await getDb();
  // Orders loaded by hand (customer_id null: they asked by WhatsApp) also open with the link the shop sends them
  const [row] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1 AND (guest OR customer_id IS NULL OR customer_id = $2)', [
    orderId,
    customerId,
  ]);
  if (!row) return null;
  const isDelivery = row.delivery_method === 'delivery';
  const onTheWay = isDelivery && row.status === 'confirmado' && row.out_at !== null && row.delivered_at === null;
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    eta: row.eta,
    rejectReason: row.reject_reason,
    deliveryMethod: row.delivery_method,
    total: row.total,
    // Only pickups: "it's ready, come get it"
    readyAt: !isDelivery && row.status === 'confirmado' && row.out_at ? iso(row.out_at) : null,
    outAt: isDelivery && row.status === 'confirmado' && row.out_at ? iso(row.out_at) : null,
    deliveredAt: isDelivery && row.status === 'confirmado' && row.delivered_at ? iso(row.delivered_at) : null,
    tracking: onTheWay && CUSTOMER_TRACKING ? await trackingOf(row) : null,
  };
};

/**
 * The customer's map of their delivery on /pedido/[id]: off (2026-12-29) until there's a phone app that keeps the
 * driver connected the whole trip. The drivers still share where they are, but only the shop's "Mapa" sees it.
 */
const CUSTOMER_TRACKING = false;

/** On its way: where its driver is (a fresh spot only) and its address on the map, if it was found */
const trackingOf = async (row: OrderRow): Promise<DeliveryTracking> => {
  const [position, places] = await Promise.all([
    row.driver ? positionOf(row.driver) : Promise.resolve(null),
    row.address ? placesFor([row.address]) : Promise.resolve(new Map<string, StaffPlace>()),
  ]);
  const place = row.address ? places.get(row.address) : undefined;
  return {
    driver: position ? { lat: position.lat, lng: position.lng, updatedAt: position.updatedAt } : null,
    destination: place && place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng } : null,
  };
};

/** A guest who registers from the status page keeps that order in their account (it fills their next checkout) */
export const linkGuestOrder = async (customerId: string, orderId: string): Promise<boolean> => {
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    'UPDATE orders SET customer_id = $1 WHERE id = $2 AND guest AND customer_id IS NULL RETURNING id',
    [customerId, orderId],
  );
  return rows.length > 0;
};

// ─── Shop decisions ─────────────────────────────────────────────────────────

const ETA_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Cash amounts the app loads (a drawer, a driver's change): sanity limit */
export const MAX_CASH = 10_000_000;

export type DecisionResult = { ok: true; order: StaffOrder } | { ok: false; status: number; error: string };

/** PATCH /api/local/pedidos/[id]; `staff` is who does it (kept for "Salió / Listo" and verified payments) */
export const applyStaffAction = async (orderId: string, body: unknown, staff: StaffUser): Promise<DecisionResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Acción inválida.' };
  const db = await getDb();
  let rows: OrderRow[];
  // A driver only takes deliveries and marks them delivered
  const isDriver = staff.role === 'delivery';
  if (isDriver && body.action !== 'tomar-envio' && body.action !== 'entregado' && body.action !== 'no-entregado') {
    return { ok: false, status: 403, error: 'Eso lo hace el local.' };
  }

  switch (body.action) {
    case 'confirmar': {
      const eta = text(body.eta, 5);
      if (!ETA_PATTERN.test(eta)) return { ok: false, status: 400, error: 'La hora va como HH:MM.' };
      rows = await db.query<OrderRow>(
        `UPDATE orders SET status = 'confirmado', eta = $2, reject_reason = NULL, decided_at = now()
         WHERE id = $1 RETURNING *`,
        [orderId, eta],
      );
      break;
    }
    case 'rechazar': {
      const reason = text(body.reason, 300).trim();
      if (!reason) return { ok: false, status: 400, error: 'Falta el motivo.' };
      // Rejected after it left the kitchen (it happens): its packaging goes back to the stock
      rows = await db.transaction(async (tx) => {
        await setOrderPacked(tx, orderId, null, staff.username, 'Pedido rechazado');
        return tx.query<OrderRow>(
          `UPDATE orders SET status = 'rechazado', reject_reason = $2, eta = NULL, decided_at = now(), out_at = NULL, out_by = NULL
           WHERE id = $1 RETURNING *`,
          [orderId, reason],
        );
      });
      break;
    }
    case 'impreso':
      rows = await db.query<OrderRow>(
        'UPDATE orders SET printed_at = now(), print_requested_at = NULL WHERE id = $1 RETURNING *',
        [orderId],
      );
      break;
    case 'imprimir-en-local':
      rows = await db.query<OrderRow>('UPDATE orders SET print_requested_at = now() WHERE id = $1 RETURNING *', [orderId]);
      break;
    case 'tomar-impresion': {
      // Atomic: two PCs with a printer never print the same request
      rows = await db.query<OrderRow>(
        'UPDATE orders SET print_requested_at = NULL WHERE id = $1 AND print_requested_at IS NOT NULL RETURNING *',
        [orderId],
      );
      if (rows.length === 0) return { ok: false, status: 409, error: 'Ya la imprimió otra PC.' };
      break;
    }
    case 'cobro': {
      // Mixed payments: the cash part, as settled by WhatsApp; the rest of the total was transferred
      const cashAmount = body.cashAmount;
      if (typeof cashAmount !== 'number' || !Number.isInteger(cashAmount) || cashAmount < 0) {
        return { ok: false, status: 400, error: 'El efectivo va en pesos, sin centavos.' };
      }
      const [order] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (order.payment_method !== 'mixed') return { ok: false, status: 400, error: 'Solo los pagos mixtos se reparten.' };
      if (cashAmount > order.total) return { ok: false, status: 400, error: 'El efectivo no puede pasar el total.' };
      rows = await db.query<OrderRow>('UPDATE orders SET cash_amount = $2 WHERE id = $1 RETURNING *', [orderId, cashAmount]);
      break;
    }
    case 'delivery': {
      // Who took a delivery, the change they took and what they handed in when back
      const driver = text(body.driver, 40).trim();
      const amount = (value: unknown): number | null | undefined =>
        value === null || value === undefined ? null : typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_CASH ? value : undefined;
      const driverFloat = amount(body.driverFloat);
      const driverReturned = amount(body.driverReturned);
      if (driverFloat === undefined || driverReturned === undefined) {
        return { ok: false, status: 400, error: 'Los montos van en pesos, sin centavos.' };
      }
      const [order] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (order.delivery_method !== 'delivery') return { ok: false, status: 400, error: 'Solo los envíos llevan delivery.' };
      if (order.status !== 'confirmado') return { ok: false, status: 400, error: 'Primero confirmá el pedido.' };
      if (!driver && (driverFloat !== null || driverReturned !== null)) {
        return { ok: false, status: 400, error: 'Falta quién lo lleva.' };
      }
      // The cash a driver hands in is how a delivery's cash payment gets verified (and undone with it). A mixed
      // payment keeps any verification: its transfer part was checked apart
      const hasCash = order.payment_method === 'cash' || (order.payment_method === 'mixed' && order.cash_amount !== null);
      const verify = hasCash && driverReturned !== null && order.driver_returned === null && order.payment_verified_at === null;
      const unverify = order.payment_method === 'cash' && driverReturned === null && order.driver_returned !== null;
      rows = await db.query<OrderRow>(
        `UPDATE orders SET driver = $2, driver_float = $3, driver_returned = $4,
           payment_verified_at = CASE WHEN $5 THEN now() WHEN $6 THEN NULL ELSE payment_verified_at END,
           payment_verified_by = CASE WHEN $5 THEN $7 WHEN $6 THEN NULL ELSE payment_verified_by END
         WHERE id = $1 RETURNING *`,
        [orderId, driver || null, driverFloat, driverReturned, verify, unverify, staff.username],
      );
      // Their float for the night comes out of the drawer the first time they take something that day
      if (driver) await ensureDriverFloat(getShopDate(new Date(order.created_at)), driver);
      break;
    }
    case 'pago-verificado': {
      const [order] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (order.status !== 'confirmado') return { ok: false, status: 400, error: 'Primero confirmá el pedido.' };
      if (order.payment_method === 'mixed' && order.cash_amount === null) {
        return { ok: false, status: 400, error: 'Primero cargá cuánto fue en efectivo.' };
      }
      rows = await db.query<OrderRow>(
        `UPDATE orders SET payment_verified_at = coalesce(payment_verified_at, now()),
           payment_verified_by = coalesce(payment_verified_by, $2)
         WHERE id = $1 RETURNING *`,
        [orderId, staff.username],
      );
      break;
    }
    case 'pago-sin-verificar':
      rows = await db.query<OrderRow>(
        'UPDATE orders SET payment_verified_at = NULL, payment_verified_by = NULL WHERE id = $1 RETURNING *',
        [orderId],
      );
      break;
    case 'salio': {
      // Left the kitchen (a delivery) or ready to pick up: every PC (and the customer's page) sees it, and its
      // packaging leaves the stock (as corrected, or the suggested one)
      const corrected = body.packed === undefined ? undefined : readPackaging(body.packed);
      if (corrected === null) return { ok: false, status: 400, error: 'El empaque no es válido.' };
      const [order] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (order.status !== 'confirmado') return { ok: false, status: 400, error: 'Primero confirmá el pedido.' };
      rows = await db.transaction(async (tx) => {
        if (!order.out_at) {
          const packed = corrected ?? computePackaging(order.items === null ? null : jsonColumn(order.items));
          if (packed) await setOrderPacked(tx, orderId, packed, staff.username, `Pedido #${order.number}`);
        }
        return tx.query<OrderRow>(
          'UPDATE orders SET out_at = coalesce(out_at, now()), out_by = coalesce(out_by, $2) WHERE id = $1 RETURNING *',
          [orderId, staff.username],
        );
      });
      break;
    }
    case 'tomar-envio': {
      // A driver takes it: their name goes in "Quién lo lleva" (and their float for the night comes out)
      const [order] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (order.delivery_method !== 'delivery') return { ok: false, status: 400, error: 'Solo los envíos llevan delivery.' };
      if (order.status !== 'confirmado') return { ok: false, status: 400, error: 'Primero hay que confirmar el pedido.' };
      const name = driverName(staff.username);
      if (order.driver && order.driver.toLowerCase() !== name.toLowerCase()) {
        return { ok: false, status: 409, error: `Ya lo lleva ${order.driver}.` };
      }
      rows = await db.query<OrderRow>(
        'UPDATE orders SET driver = $2 WHERE id = $1 AND (driver IS NULL OR lower(driver) = lower($2)) RETURNING *',
        [orderId, order.driver ?? name],
      );
      if (rows.length === 0) return { ok: false, status: 409, error: 'Otro delivery lo tomó recién.' };
      await ensureDriverFloat(getShopDate(new Date(order.created_at)), order.driver ?? name);
      break;
    }
    case 'entregado':
    case 'no-entregado': {
      const [order] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (order.delivery_method !== 'delivery' || order.status !== 'confirmado') {
        return { ok: false, status: 400, error: 'Solo un envío confirmado se entrega.' };
      }
      if (isDriver && (order.driver ?? '').toLowerCase() !== staff.username.toLowerCase()) {
        return { ok: false, status: 403, error: 'Primero tocá "Lo llevo yo".' };
      }
      if (body.action === 'no-entregado') {
        rows = await db.query<OrderRow>('UPDATE orders SET delivered_at = NULL WHERE id = $1 RETURNING *', [orderId]);
        break;
      }
      // Delivered means it left too: if the kitchen forgot "Salió", it's marked now (with its packaging)
      rows = await db.transaction(async (tx) => {
        if (!order.out_at) {
          const packed = computePackaging(order.items === null ? null : jsonColumn(order.items));
          if (packed) await setOrderPacked(tx, orderId, packed, staff.username, `Pedido #${order.number}`);
        }
        return tx.query<OrderRow>(
          `UPDATE orders SET delivered_at = coalesce(delivered_at, now()), out_at = coalesce(out_at, now()),
             out_by = coalesce(out_by, $2)
           WHERE id = $1 RETURNING *`,
          [orderId, staff.username],
        );
      });
      // Nothing else of theirs on the way: their spot stops being shown (the phone also stops sending it)
      if (order.driver) {
        const [left] = await db.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM orders
           WHERE lower(driver) = lower($1) AND status = 'confirmado' AND out_at IS NOT NULL AND delivered_at IS NULL`,
          [order.driver],
        );
        if ((left?.count ?? 0) === 0) await clearPosition(order.driver);
      }
      break;
    }
    case 'volver-a-cocina':
      rows = await db.transaction(async (tx) => {
        await setOrderPacked(tx, orderId, null, staff.username, 'Volvió a cocina');
        return tx.query<OrderRow>('UPDATE orders SET out_at = NULL, out_by = NULL, delivered_at = NULL WHERE id = $1 RETURNING *', [orderId]);
      });
      break;
    case 'empaque': {
      const packed = readPackaging(body.packed);
      if (!packed) return { ok: false, status: 400, error: 'El empaque no es válido.' };
      const [order] = await db.query<OrderRow>('SELECT out_at, number FROM orders WHERE id = $1', [orderId]);
      if (!order) return { ok: false, status: 404, error: 'No existe ese pedido.' };
      if (!order.out_at) return { ok: false, status: 400, error: 'El empaque se corrige cuando el pedido ya salió.' };
      rows = await db.transaction(async (tx) => {
        await setOrderPacked(tx, orderId, packed, staff.username, `Empaque corregido #${order.number}`);
        return tx.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
      });
      break;
    }
    default:
      return { ok: false, status: 400, error: 'Acción inválida.' };
  }

  const [row] = rows;
  return row ? { ok: true, order: await withClient(row) } : { ok: false, status: 404, error: 'No existe ese pedido.' };
};

/** The name and phone of the customer's last order and the address of their last delivery, to fill the checkout */
export const getLastOrderDetails = async (
  customerId: string,
): Promise<{ name: string; phone: string; address: string }> => {
  const db = await getDb();
  const [last] = await db.query<{ customer_name: string; phone: string }>(
    'SELECT customer_name, phone FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1',
    [customerId],
  );
  const [delivery] = await db.query<{ address: string }>(
    `SELECT address FROM orders
       WHERE customer_id = $1 AND delivery_method = 'delivery' AND coalesce(address, '') <> ''
       ORDER BY created_at DESC LIMIT 1`,
    [customerId],
  );
  return {
    name: last?.customer_name ?? '',
    // Stored as 549 + area code + number (wa.me); the checkout shows it the way people type it
    phone: last?.phone.replace(/^549/, '') ?? '',
    address: delivery?.address ?? '',
  };
};
