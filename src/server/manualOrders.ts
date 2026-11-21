import { BUSINESS } from '@/config/business';
import {
  BUILD_BOX_SIZES,
  BUILD_CATEGORY_ID,
  CATEGORIES,
  EXTRAS_CATEGORY_ID,
  MENU_CATEGORIES,
  getBuildItemsByGroup,
  getProductsByCategory,
} from '@/data/menu';
import { describeCombinations } from '@/lib/boxRules';
import { cartTotal, lineMenuItems } from '@/lib/cartItems';
import { formatUnits } from '@/lib/cartLine';
import { createOrder, NOTES_MAX_LENGTH, validateCheckout, type CheckoutForm } from '@/lib/checkout';
import { lookUpCode } from '@/lib/discounts';
import { normalizePhone } from '@/lib/phone';
import { getScheduleStatus } from '@/lib/schedule';
import type { DiscountCode, OrderDetails, Product } from '@/types';
import type {
  ManualOrderLine,
  OrderQuote,
  StaffBoxItem,
  StaffCatalog,
  StaffCatalogChoice,
  StaffCatalogItem,
  StaffOrder,
} from '@/types/pedidos';

import { getDb } from './db';
import { checkServerCode } from './discounts';
import { getLiveMenu } from './liveMenu';
import { insertOrder, readItems, snapshotLines, soldOutError, toStaffOrder, usedCodeOf, type OrderRow } from './orders';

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

  const groups = MENU_CATEGORIES.filter((category) => category.id !== BUILD_CATEGORY_ID).map((category) => ({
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

/** A line as it's saved to edit the order later: only the fields of its kind (the request may carry more) */
const toManualLine = (raw: unknown): ManualOrderLine | null => {
  if (!isRecord(raw) || typeof raw.quantity !== 'number') return null;
  const { quantity } = raw;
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
    case 'product':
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

interface PriceOptions {
  /** Editing an order: it doesn't count as a use of its own code */
  exceptOrderId?: string;
  /** Editing an order: what it already had can stay even if it ran out since (the kitchen counted it) */
  keepSoldOut?: readonly string[];
}

type Priced = { ok: true; order: OrderDetails; items: ManualOrderLine[] };

/** The lines and the code against the menu and today's marks, into the order `form` describes */
const priceOrder = async (body: Record<string, unknown>, form: CheckoutForm, date: Date, options: PriceOptions = {}): Promise<Priced | Failure> => {
  if (!Array.isArray(body.items)) return { ok: false, status: 400, error: 'Pedido inválido.' };
  const read = readItems(body.items);
  const items = body.items.map(toManualLine);
  if (!read || items.some((item) => item === null)) {
    return { ok: false, status: 409, error: 'Algo del pedido ya no está en el menú. Sacalo y volvé a sumarlo.' };
  }

  const live = await getLiveMenu(date);
  const soldOutIds = live.soldOut.filter((id) => !options.keepSoldOut?.includes(id));
  const soldOut = soldOutError(read.items, soldOutIds, 'pedido');
  if (soldOut) return { ok: false, status: 409, error: soldOut };

  let extraCodes: DiscountCode[] = [];
  if (form.discountCode) {
    const check = await checkServerCode(form.discountCode, null, options.exceptOrderId);
    if (check && !check.ok) return { ok: false, status: 409, error: check.error };
    if (check?.ok) extraCodes = [check.definition];
    const lookup = lookUpCode(form.discountCode, date, extraCodes);
    if (!lookup.ok) return { ok: false, status: 400, error: lookup.error };
  }

  const order = createOrder(form, read.items, date, extraCodes);
  return order
    ? { ok: true, order, items: items.filter((item): item is ManualOrderLine => item !== null) }
    : { ok: false, status: 400, error: 'Pedido inválido.' };
};

export type QuoteResult = { ok: true; quote: OrderQuote } | Failure;

/** POST /api/local/pedidos/presupuesto: what the order would cost as it's being loaded, before the customer's data is in */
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
  const priced = await priceOrder(body, form, date);
  if (!priced.ok) return priced;
  const { order } = priced;
  return {
    ok: true,
    quote: {
      subtotal: cartTotal(order.items),
      discountLabel: order.discount?.label ?? null,
      discountAmount: order.discount?.amount ?? 0,
      deliveryFee: order.deliveryFee,
      total: order.total,
    },
  };
};

export type ManualOrderResult = { ok: true; order: StaffOrder } | Failure;

/** The customer's data of a manual order, checked; or the first thing wrong */
const readManualForm = (body: Record<string, unknown>): { ok: true; form: CheckoutForm; phone: string } | Failure => {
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
  return { ok: true, form, phone };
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
    items: priced.items,
  });
  return { ok: true, order: toStaffOrder(row) };
};

/**
 * PUT /api/local/pedidos/[id]: an order loaded by hand, changed while the customer keeps answering. Only while it's
 * "nuevo" (once answered, the customer already got the total). Everything is priced again, like a new one.
 */
export const updateManualOrder = async (orderId: string, body: unknown, date: Date): Promise<ManualOrderResult> => {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'Pedido inválido.' };
  const db = await getDb();
  const [current] = await db.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!current) return { ok: false, status: 404, error: 'No existe ese pedido.' };
  const staff = toStaffOrder(current);
  if (!staff.manual) return { ok: false, status: 400, error: 'Solo se editan los pedidos cargados a mano.' };
  if (staff.status !== 'nuevo') return { ok: false, status: 409, error: 'Ese pedido ya se respondió: no se puede editar.' };
  if (!staff.items) return { ok: false, status: 409, error: 'Ese pedido se cargó antes de que se pudiera editar.' };

  const read = readManualForm(body);
  if (!read.ok) return read;

  const before = readItems(staff.items);
  const keepSoldOut = before ? before.items.flatMap(lineMenuItems).map((item) => item.id) : [];
  const priced = await priceOrder(body, read.form, date, { exceptOrderId: orderId, keepSoldOut });
  if (!priced.ok) return priced;
  const { order } = priced;

  // The printed comanda no longer matches: it's marked as not printed, to print it again
  const [row] = await db.query<OrderRow>(
    `UPDATE orders SET customer_name = $2, phone = $3, delivery_method = $4, address = $5, payment_method = $6,
       lines = $7, subtotal = $8, discount_label = $9, discount_amount = $10, delivery_fee = $11, total = $12,
       discount_code = $13, notes = $14, items = $15, cash_amount = NULL, printed_at = NULL
     WHERE id = $1 AND status = 'nuevo'
     RETURNING *`,
    [
      orderId,
      order.customer.name,
      read.phone,
      order.fulfillment.method,
      order.fulfillment.method === 'delivery' ? order.fulfillment.address : null,
      order.paymentMethod,
      JSON.stringify(snapshotLines(order)),
      cartTotal(order.items),
      order.discount?.label ?? null,
      order.discount?.amount ?? 0,
      order.deliveryFee,
      order.total,
      usedCodeOf(order, read.form.discountCode),
      order.notes || null,
      JSON.stringify(priced.items),
    ],
  );
  return row ? { ok: true, order: toStaffOrder(row) } : { ok: false, status: 409, error: 'Ese pedido ya se respondió: no se puede editar.' };
};
