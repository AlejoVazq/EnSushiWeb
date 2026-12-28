import { BUSINESS } from '@/config/business';
import {
  BUILD_BOX_SIZES,
  BUILD_CATEGORY_ID,
  CATEGORIES,
  EXTRAS_CATEGORY_ID,
  MENU_CATEGORIES,
  getBuildItemsByGroup,
  getProductsByCategory,
  isCategoryOpen,
} from '@/data/menu';
import { describeCombinations } from '@/lib/boxRules';
import { cartTotal, lineMenuItems } from '@/lib/cartItems';
import { formatUnits } from '@/lib/cartLine';
import { createOrder, NOTES_MAX_LENGTH, validateCheckout, type CheckoutForm } from '@/lib/checkout';
import { lookUpCode } from '@/lib/discounts';
import { computePackaging } from '@/lib/packaging';
import { normalizePhone } from '@/lib/phone';
import { getScheduleStatus } from '@/lib/schedule';
import type { DiscountCode, OrderDetails, Product } from '@/types';
import type {
  ManualOrderLine,
  OrderLineSnapshot,
  OrderQuote,
  StaffBoxItem,
  StaffCatalog,
  StaffCatalogChoice,
  StaffCatalogItem,
  StaffOrder,
} from '@/types/pedidos';

import { attachOrder } from './clients';
import { getDb } from './db';
import { checkServerCode } from './discounts';
import { getLiveMenu } from './liveMenu';
import { locateLater } from './places';
import { setOrderPacked } from './stock';
import {
  insertOrder,
  MAX_CASH,
  readItems,
  snapshotLine,
  soldOutError,
  toManualLine,
  toStaffOrder,
  withClient,
  usedCodeOf,
  type OrderRow,
} from './orders';

/**
 * Orders the shop loads by hand from its app, for customers who order by WhatsApp. They have no account and skip
 * what protects the web from strangers (schedule, pause, pending limit): whoever takes the order decides. Prices,
 * discounts and the total are still computed here, the same way as on the web.
 */

type Failure = { ok: false; status: number; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

const productChoices = (product: Product): StaffCatalogChoice[] => {
  if (product.type === 'sized') {
    return product.variants.map((variant) => ({
      label: `${variant.pieces} piezas`,
      price: variant.price,
      line: { kind: 'product', productId: product.id, pieces: variant.pieces },
    }));
  }
  if (product.option) {
    return product.option.values.map((value) => ({
      label: value.label,
      price: product.price,
      line: { kind: 'product', productId: product.id, optionId: value.id },
    }));
  }
  return [{ label: null, price: product.price, line: { kind: 'product', productId: product.id } }];
};

/** GET /api/local/catalogo */
export const getStaffCatalog = async (date: Date): Promise<StaffCatalog> => {
  const live = await getLiveMenu(date);
  const isSoldOut = (id: string) => live.soldOut.includes(id);

  const groups = MENU_CATEGORIES.filter((category) => category.id !== BUILD_CATEGORY_ID && isCategoryOpen(category.id)).map((category) => ({
    name: category.name,
    items:
      category.id === EXTRAS_CATEGORY_ID
        ? getBuildItemsByGroup('acompanamientos')
            .filter((item) => item.available)
            .map(
              (item): StaffCatalogItem => ({
                id: item.id,
                name: item.name,
                soldOut: isSoldOut(item.id),
                choices: [{ label: formatUnits(item.step, item.unitLabel), price: item.price, line: { kind: 'extra', itemId: item.id } }],
              }),
            )
        : getProductsByCategory(category.id, date).map(
            (product): StaffCatalogItem => ({
              id: product.id,
              name: product.name,
              soldOut: isSoldOut(product.id),
              choices: productChoices(product),
            }),
          ),
  }));

  const boxItems = (group: StaffBoxItem['group']): StaffBoxItem[] =>
    getBuildItemsByGroup(group)
      .filter((item) => item.available)
      .map((item) => ({ id: item.id, name: item.name, group, step: item.step, price: item.price, soldOut: isSoldOut(item.id) }));

  return {
    groups,
    box: {
      name: CATEGORIES.find((category) => category.id === BUILD_CATEGORY_ID)?.name ?? 'Arma tu combo',
      sizes: BUILD_BOX_SIZES.map((size) => ({
        id: size.id,
        name: size.name,
        combinations: size.combinations.map((combination) => ({ rollPieces: combination.rollPieces, nigiris: { ...combination.nigiris } })),
        fits: describeCombinations(size),
      })),
      items: [...boxItems('rolls'), ...boxItems('nigiris')],
    },
    cutoffPassed: getScheduleStatus(date).isPastPreorderCutoff ? BUSINESS.schedule.preorderCutoff : null,
  };
};

interface PriceOptions {
  /** Editing an order: it doesn't count as a use of its own code */
  exceptOrderId?: string;
  /** Editing an order: what it already had can stay even if it ran out since (the kitchen counted it) */
  keepSoldOut?: readonly string[];
}

interface Priced {
  ok: true;
  /** The menu lines priced, discount and delivery: what the web would compute */
  order: OrderDetails;
  /** Every line as it's saved to edit it later, in the order they came */
  items: ManualOrderLine[];
  /** Every line as text, in the same order */
  lines: OrderLineSnapshot[];
  subtotal: number;
  /** Before a total typed by hand */
  total: number;
}

/** The lines (menu and typed by hand) and the code against the menu and today's marks, into the order `form` describes */
const priceOrder = async (body: Record<string, unknown>, form: CheckoutForm, date: Date, options: PriceOptions = {}): Promise<Priced | Failure> => {
  if (!Array.isArray(body.items) || body.items.length === 0) return { ok: false, status: 400, error: 'El pedido no tiene nada.' };
  const items = body.items.map((raw) => toManualLine(raw, true));
  if (items.some((item) => item === null)) {
    return { ok: false, status: 409, error: 'Algo del pedido ya no está en el menú, o lo cargado a mano está incompleto.' };
  }
  const lines = items.filter((item): item is ManualOrderLine => item !== null);
  const menuLines = lines.filter((line) => line.kind !== 'custom');
  const read = menuLines.length > 0 ? readItems(menuLines) : { items: [] };
  if (!read) return { ok: false, status: 409, error: 'Algo del pedido ya no está en el menú. Sacalo y volvé a sumarlo.' };

  const live = await getLiveMenu(date);
  const soldOutIds = live.soldOut.filter((id) => !options.keepSoldOut?.includes(id));
  const soldOut = soldOutError(read.items, soldOutIds, 'pedido');
  if (soldOut) return { ok: false, status: 409, error: soldOut };

  let extraCodes: DiscountCode[] = [];
  if (form.discountCode) {
    const check = await checkServerCode(form.discountCode, { customerId: null }, options.exceptOrderId);
    if (check && !check.ok) return { ok: false, status: 409, error: check.error };
    if (check?.ok) extraCodes = [check.definition];
    const lookup = lookUpCode(form.discountCode, date, extraCodes);
    if (!lookup.ok) return { ok: false, status: 400, error: lookup.error };
  }

  // Discounts apply to the menu lines only; what's typed by hand is added as typed
  const order = createOrder(form, read.items, date, extraCodes);
  if (!order) return { ok: false, status: 400, error: 'Pedido inválido.' };
  const menuSnapshots = order.items.map(snapshotLine);
  const snapshots: OrderLineSnapshot[] = [];
  let menuIndex = 0;
  for (const line of lines) {
    if (line.kind === 'custom') {
      snapshots.push({ quantity: line.quantity, name: line.name, detail: line.detail, subtotal: line.price * line.quantity });
    } else {
      const snapshot = menuSnapshots[menuIndex++];
      if (!snapshot) return { ok: false, status: 400, error: 'Pedido inválido.' };
      snapshots.push(snapshot);
    }
  }
  const customTotal = lines.reduce((sum, line) => (line.kind === 'custom' ? sum + line.price * line.quantity : sum), 0);
  return {
    ok: true,
    order,
    items: lines,
    lines: snapshots,
    subtotal: cartTotal(order.items) + customTotal,
    total: order.total + customTotal,
  };
};

/** Editing an order: its code doesn't count as a use, what it had can stay even if it ran out, and it's priced on its own day */
const editContext = async (orderId: string): Promise<{ current: OrderRow; options: PriceOptions; date: Date } | null> => {
  const db = await getDb();
  const [current] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!current) return null;
  const staff = toStaffOrder(current);
  const menuLines = (staff.items ?? []).filter((line) => line.kind !== 'custom');
  const before = menuLines.length > 0 ? readItems(menuLines) : null;
  return {
    current,
    options: { exceptOrderId: orderId, keepSoldOut: before ? before.items.flatMap(lineMenuItems).map((item) => item.id) : [] },
    date: new Date(current.created_at),
  };
};

export type QuoteResult = { ok: true; quote: OrderQuote } | Failure;

/**
 * POST /api/local/pedidos/presupuesto: what the order would cost as it's being loaded, before the customer's data is
 * in. With `orderId`, as an edit of that order.
 */
export const quoteManualOrder = async (body: unknown, date: Date): Promise<QuoteResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Pedido inválido.' };
  const form: CheckoutForm = {
    name: '',
    deliveryMethod: body.deliveryMethod === 'delivery' ? 'delivery' : 'pickup',
    address: '',
    paymentMethod: 'cash',
    notes: '',
    discountCode: text(body.discountCode, 40),
  };
  const edit = typeof body.orderId === 'string' && UUID_PATTERN.test(body.orderId) ? await editContext(body.orderId) : null;
  const priced = await priceOrder(body, form, edit?.date ?? date, edit?.options);
  if (!priced.ok) return priced;
  const { order } = priced;
  return {
    ok: true,
    quote: {
      subtotal: priced.subtotal,
      discountLabel: order.discount?.label ?? null,
      discountAmount: order.discount?.amount ?? 0,
      deliveryFee: order.deliveryFee,
      total: priced.total,
    },
  };
};

export type ManualOrderResult = { ok: true; order: StaffOrder } | Failure;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ETA_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The customer's data of a manual order, checked; or the first thing wrong */
const readManualForm = (body: Record<string, unknown>): { ok: true; form: CheckoutForm; phone: string; totalOverride: number | null } | Failure => {
  const form: CheckoutForm = {
    name: text(body.name, 60),
    deliveryMethod: body.deliveryMethod === 'pickup' || body.deliveryMethod === 'delivery' ? body.deliveryMethod : null,
    address: text(body.address, 160),
    paymentMethod:
      body.paymentMethod === 'cash' || body.paymentMethod === 'transfer' || body.paymentMethod === 'mixed' ? body.paymentMethod : null,
    notes: text(body.notes, NOTES_MAX_LENGTH),
    discountCode: text(body.discountCode, 40),
  };
  const firstError = Object.values(validateCheckout(form))[0];
  if (firstError) return { ok: false, status: 400, error: firstError };

  const phone = normalizePhone(text(body.phone, 40));
  if (!phone) return { ok: false, status: 400, error: 'Revisá el celular: código de área y número.' };

  const override = body.totalOverride;
  if (override !== null && override !== undefined && (typeof override !== 'number' || !Number.isInteger(override) || override < 0 || override > MAX_CASH)) {
    return { ok: false, status: 400, error: 'El total va en pesos, sin centavos.' };
  }
  return { ok: true, form, phone, totalOverride: typeof override === 'number' ? override : null };
};

/** POST /api/local/pedidos */
export const createManualOrder = async (body: unknown, date: Date): Promise<ManualOrderResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Pedido inválido.' };
  const read = readManualForm(body);
  if (!read.ok) return read;

  const priced = await priceOrder(body, read.form, date);
  if (!priced.ok) return priced;

  const row = await insertOrder(priced.order, {
    customerId: null,
    phone: read.phone,
    email: null,
    usedCode: usedCodeOf(priced.order, read.form.discountCode),
  });
  // Lines typed by hand and a total typed by hand: the same save as an edit, right after
  const saved = await saveEdit(row.id, read, priced, null, row.phone);
  return saved ? { ok: true, order: await withClient(saved) } : { ok: false, status: 500, error: 'El pedido no se guardó.' };
};

/** Writes an order's data, lines and amounts; null if it was rejected meanwhile */
const saveEdit = async (
  orderId: string,
  read: { form: CheckoutForm; phone: string; totalOverride: number | null },
  priced: Priced,
  eta: string | null,
  /** The phone the order had: only a new phone looks for its client again (a linked order stays its client's) */
  previousPhone: string,
): Promise<OrderRow | null> => {
  const { order } = priced;
  const total = read.totalOverride ?? priced.total;
  const db = await getDb();
  const [row] = await db.query<OrderRow>(
    `UPDATE orders SET customer_name = $2, phone = $3, delivery_method = $4, address = $5, payment_method = $6,
       lines = $7, subtotal = $8, discount_label = $9, discount_amount = $10, delivery_fee = $11, total = $12,
       discount_code = $13, notes = $14, items = $15, adjustment = $16,
       cash_amount = CASE WHEN total = $12 THEN cash_amount ELSE NULL END,
       eta = COALESCE($17, eta)
     WHERE id = $1 AND status <> 'rechazado'
     RETURNING *`,
    [
      orderId,
      order.customer.name,
      read.phone,
      order.fulfillment.method,
      order.fulfillment.method === 'delivery' ? order.fulfillment.address : null,
      order.paymentMethod,
      JSON.stringify(priced.lines),
      priced.subtotal,
      order.discount?.label ?? null,
      order.discount?.amount ?? 0,
      order.deliveryFee,
      total,
      usedCodeOf(order, read.form.discountCode),
      order.notes || null,
      JSON.stringify(priced.items),
      total - priced.total,
      eta,
    ],
  );
  if (row?.delivery_method === 'delivery') locateLater(row.address);
  // Already out of the kitchen: the stock follows the new packaging (what it took goes back, the new one leaves)
  if (row && row.packed !== null) {
    const packaging = computePackaging(priced.items) ?? [];
    await db.transaction((tx) => setOrderPacked(tx, row.id, packaging, null, `Pedido #${row.number} editado`));
  }
  if (!row || row.phone === previousPhone) return row ?? null;
  return { ...row, client_id: await attachOrder(row.id, row.phone, row.customer_id, row.customer_name) };
};

/**
 * PUT /api/local/pedidos/[id]: any order (from the web or loaded by hand), changed while the customer keeps
 * answering, before or after confirming it; not once rejected. Everything is priced again, on the order's own day.
 * The printed comanda no longer matches: it's marked as not printed.
 */
export const updateManualOrder = async (orderId: string, body: unknown): Promise<ManualOrderResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Pedido inválido.' };
  if (!UUID_PATTERN.test(orderId)) return { ok: false, status: 404, error: 'No existe ese pedido.' };
  const edit = await editContext(orderId);
  if (!edit) return { ok: false, status: 404, error: 'No existe ese pedido.' };
  if (edit.current.status === 'rechazado') return { ok: false, status: 409, error: 'Ese pedido se rechazó: no se puede editar.' };

  const read = readManualForm(body);
  if (!read.ok) return read;
  let eta: string | null = null;
  if (edit.current.status === 'confirmado' && body.eta !== undefined) {
    eta = text(body.eta, 5);
    if (!ETA_PATTERN.test(eta)) return { ok: false, status: 400, error: 'La hora va como HH:MM.' };
  }

  const priced = await priceOrder(body, read.form, edit.date, edit.options);
  if (!priced.ok) return priced;

  const row = await saveEdit(orderId, read, priced, eta, edit.current.phone);
  if (!row) return { ok: false, status: 409, error: 'Ese pedido se rechazó: no se puede editar.' };
  const db = await getDb();
  const [printed] = await db.query<OrderRow>('UPDATE orders SET printed_at = NULL WHERE id = $1 RETURNING *', [orderId]);
  return { ok: true, order: await withClient(printed ?? row) };
};
