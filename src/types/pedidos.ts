/**
 * What the server and the shop's desktop app (`desktop/`) exchange about orders. No imports: the desktop app
 * includes this file as is.
 */

export type OrderStatus = 'nuevo' | 'confirmado' | 'rechazado';

/** What a user of the shop's app can do: the admin also sees Ventas (and Stock); a delivery only their trips */
export type StaffRole = 'admin' | 'cocina' | 'delivery';

/** GET /api/local/sesion: who is logged in on this app */
export interface StaffSession {
  username: string;
  role: StaffRole;
}

/**
 * Parts of the menu a discount code can leave out: the menu's tabs, with Arma tu combo split into its rolls and
 * its nigiris (a box is discounted item by item).
 */
export type DiscountSection = 'combos' | 'sushiburgers' | 'rolls' | 'nigiris' | 'acompanamientos' | 'salsas';

/** In the menu's order, as the shop's app and the checkout name them */
export const DISCOUNT_SECTIONS: readonly { id: DiscountSection; label: string }[] = [
  { id: 'rolls', label: 'Rolls de Arma tu combo' },
  { id: 'nigiris', label: 'Nigiris de Arma tu combo' },
  { id: 'sushiburgers', label: 'Sushiburgers' },
  { id: 'acompanamientos', label: 'Acompañamientos' },
  { id: 'combos', label: 'Combos' },
  { id: 'salsas', label: 'Salsas & complementos' },
];

/** Where a driver is while out delivering (their phone sends it every few seconds) */
export interface DriverPosition {
  driver: string;
  lat: number;
  lng: number;
  /** Meters, as the phone reports it; null if unknown */
  accuracy: number | null;
  updatedAt: string;
}

/** POST /api/local/ubicacion */
export interface DriverPositionInput {
  lat: number;
  lng: number;
  accuracy?: number | null;
}

/** GET /api/local/mapa: the shop's spot (its address, located like any delivery) and the drivers out right now */
export interface StaffMap {
  shop: { lat: number; lng: number; address: string; status: StaffPlace['status'] } | null;
  /** The shop's address as the map has it, to fix its spot from "Mapa" (missing from servers before 2026-12-29) */
  shopPlace?: StaffPlace & { address: string };
  drivers: DriverPosition[];
}

/** A customer's delivery on its way: where the driver is (only if it's fresh) and where it goes */
export interface DeliveryTracking {
  driver: { lat: number; lng: number; updatedAt: string } | null;
  destination: { lat: number; lng: number } | null;
}

/** Packaging supplies the shop counts (boxes, bags, sauces in blisters, chopsticks) */
export type SupplyId =
  | 'caja-chica'
  | 'caja-grande'
  | 'clamshell'
  | 'caja-nachos'
  | 'guacamole'
  | 'fm8'
  | 'fm9'
  | 'palitos'
  | 'soja'
  | 'teriyaki'
  | 'buenos-aires'
  | 'wasabi';

/** In the order they're packed and listed */
export const SUPPLIES: readonly { id: SupplyId; name: string; short: string }[] = [
  { id: 'caja-grande', name: 'Caja grande (20–30 piezas)', short: 'caja grande' },
  { id: 'caja-chica', name: 'Caja chica (10–15 piezas)', short: 'caja chica' },
  { id: 'clamshell', name: 'Clamshell de hamburguesa', short: 'clamshell' },
  { id: 'caja-nachos', name: 'Caja de nachos', short: 'nachos' },
  { id: 'guacamole', name: 'Tarrito de guacamole', short: 'guacamole' },
  { id: 'soja', name: 'Salsa de soja (blister)', short: 'soja' },
  { id: 'teriyaki', name: 'Teriyaki (blister)', short: 'teriyaki' },
  { id: 'buenos-aires', name: 'Buenos Aires (blister)', short: 'Buenos Aires' },
  { id: 'wasabi', name: 'Wasabi (blister)', short: 'wasabi' },
  { id: 'palitos', name: 'Palitos (par)', short: 'palitos' },
  { id: 'fm8', name: 'Bolsa FM8', short: 'FM8' },
  { id: 'fm9', name: 'Bolsa FM9', short: 'FM9' },
];

/** How many of a supply an order takes */
export interface PackagingLine {
  supply: SupplyId;
  quantity: number;
}

/** GET /api/local/stock (admin): each supply, what's left and its alert */
export interface StaffSupply {
  id: SupplyId;
  name: string;
  quantity: number;
  /** Alert when the quantity is at or below this; 0 = no alert */
  minAlert: number;
  low: boolean;
}

export interface StaffStockMove {
  id: number;
  supply: SupplyId;
  /** + came in, − went out */
  delta: number;
  reason: 'pedido' | 'compra' | 'ajuste';
  orderNumber: number | null;
  staff: string | null;
  note: string | null;
  createdAt: string;
}

export interface StaffStock {
  supplies: StaffSupply[];
  /** The last moves, newest first */
  moves: StaffStockMove[];
}

/** POST /api/local/stock: a purchase that came in (+), or a fix after counting (the real quantity now) */
export type StockInput =
  // With `total` (what was paid) the purchase also counts in Costos
  | { supply: SupplyId; kind: 'compra'; quantity: number; total?: number; supplier?: string; note?: string }
  | { supply: SupplyId; kind: 'ajuste'; count: number; note: string };

/** PATCH /api/local/stock */
export interface StockAlertInput {
  supply: SupplyId;
  minAlert: number;
}

/** One ordered line as text and prices at the moment of ordering ("2× Combo Kanituna · 24 piezas") */
export interface OrderLineSnapshot {
  quantity: number;
  name: string;
  /** Box contents or units: "New York 10, Midori 5" / "6 unidades" */
  detail: string | null;
  /** Integer ARS for the whole line */
  subtotal: number;
}

/** An order as the shop's app sees it */
export interface StaffOrder {
  id: string;
  number: number;
  /** ISO date */
  createdAt: string;
  customerName: string;
  /** wa.me format: "5492478567168" */
  phone: string;
  /** null for orders loaded by hand: those customers have no account */
  email: string | null;
  /** Loaded from the shop's app (a customer who ordered by WhatsApp) instead of arriving from the web */
  manual: boolean;
  deliveryMethod: 'pickup' | 'delivery';
  address: string | null;
  paymentMethod: 'cash' | 'transfer' | 'mixed';
  /**
   * Mixed payments: how much of the total was paid in cash (the rest by transfer), loaded by the shop once it's
   * settled by WhatsApp; null until then. Cash and transfer orders don't use it.
   */
  cashAmount: number | null;
  /** The customer's notes for the kitchen ("la hamburguesa sin palta") */
  notes: string | null;
  lines: OrderLineSnapshot[];
  /**
   * The same lines as menu references (or typed by hand), in the same order as `lines`, to edit the order. null for
   * orders saved before this existed: those are edited with their lines as typed-by-hand ones.
   */
  items: ManualOrderLine[] | null;
  /** What the total was changed by hand, on top of the computed one (−2000 = $ 2.000 less); 0 = none */
  adjustment: number;
  /** The discount code the order used (normalized), null if none */
  discountCode: string | null;
  subtotal: number;
  discountLabel: string | null;
  discountAmount: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  /** "21:15", set when confirmed */
  eta: string | null;
  rejectReason: string | null;
  /** ISO date, null if never printed */
  printedAt: string | null;
  /**
   * ISO date: another PC (away from the shop) sent the comanda to be printed, and the shop's PC, the one with the
   * ticket printer, hasn't taken it yet. null = nothing waiting.
   */
  printRequestedAt: string | null;
  /** Deliveries: who took it (null until someone is set) */
  driver: string | null;
  /** Deliveries, before the float for the night (old orders only): change the driver took for this one; null = none */
  driverFloat: number | null;
  /** Deliveries: what the driver handed in when back (change + what they collected); null = not back yet */
  driverReturned: number | null;
  /** ISO date: it left the kitchen (a delivery) or is ready to pick up ("Salió" / "Listo"); null = still cooking */
  outAt: string | null;
  /** The app user who marked it */
  outBy: string | null;
  /** ISO date: someone checked the payment came in (the transfer, the cash at the counter or from the driver) */
  paymentVerifiedAt: string | null;
  /** The app user who checked it */
  paymentVerifiedBy: string | null;
  /** What it should be packed in (from its menu lines); null for orders saved without them */
  packaging: PackagingLine[] | null;
  /** What was taken from the stock when it left the kitchen; null = nothing yet */
  packed: PackagingLine[] | null;
  /** Deliveries: ISO date when the driver delivered it; null until then */
  deliveredAt: string | null;
  /** Deliveries: where the address is on the map (null for pickups) */
  place: StaffPlace | null;
  /** The saved client this order belongs to (found by its phone), null if none */
  clientId: string | null;
  clientName: string | null;
}

/**
 * Where a delivery address is: 'aproximada' (OpenStreetMap found it, maybe only the block), 'confirmada' (the shop
 * pasted the exact spot from Google Maps), 'no-encontrada', or 'sin-buscar' (not searched yet)
 */
export interface StaffPlace {
  status: 'aproximada' | 'confirmada' | 'no-encontrada' | 'sin-buscar';
  lat: number | null;
  lng: number | null;
  /** Who confirmed it, when confirmed */
  confirmedBy: string | null;
  /** Google Maps on the point, or searching the address when there's none */
  mapsUrl: string;
}

/** POST /api/local/lugares: search an address again, or confirm it with what was pasted from Google Maps */
export type PlaceAction = { address: string; action: 'buscar' } | { address: string; action: 'confirmar'; input: string };

/** A customer saved by the shop: name and phone; the email is their site account's, if they have one */
export interface ClientSummary {
  id: string;
  name: string;
  /** wa.me format: "5492478567168" */
  phone: string;
  email: string | null;
  /** Confirmed orders */
  orders: number;
  /** Total of the confirmed orders, integer ARS */
  spent: number;
  /** ISO date of the last confirmed order, null if none */
  lastOrderAt: string | null;
  createdAt: string;
  /** The address they ask the most (or the first loaded by hand) and where it is on the map; only in the Clientes list */
  address?: { address: string; status: StaffPlace['status'] } | null;
}

export interface ClientProduct {
  /** As on the order: "SushiBurger Salmón · Crudo" */
  name: string;
  quantity: number;
}

export interface ClientAddress {
  address: string;
  /** Deliveries to it */
  count: number;
  /** ISO date of the last one (of when it was loaded, for one without deliveries) */
  lastAt: string;
  place: StaffPlace | null;
  /** Loaded by hand on the client: it can be taken away if no delivery went there */
  saved?: boolean;
}

/** GET /api/local/direcciones: the delivery addresses of saved clients, to place them on the map one by one */
export interface AddressToLocate {
  address: string;
  /** Deliveries to it (not rejected), any client */
  count: number;
  /** The saved clients who ask for it */
  clients: { id: string; name: string }[];
  place: StaffPlace;
}

export interface AddressesToLocate {
  /** Not confirmed yet, the most asked first */
  pending: AddressToLocate[];
  /** How many are already confirmed */
  confirmed: number;
}

/**
 * POST /api/local/direcciones { from, to, clientId? }: fixes how an address is written in the orders (all of them, or
 * that client's); answers the new one's place
 */
export interface AddressRename {
  from: string;
  to: string;
  clientId?: string;
}

export interface ClientDetail extends ClientSummary {
  /** Up to 5, most ordered first (confirmed orders) */
  topProducts: ClientProduct[];
  /** What they spend on each part of the menu (confirmed orders saved with their menu lines), integer ARS */
  sectionSpend: Partial<Record<DiscountSection, number>>;
  /** The part of the menu they spend the most on; null if nothing can be told */
  favorite: DiscountSection | null;
  /** The address they ask deliveries to the most, as typed; null if they never asked for one */
  usualAddress: string | null;
  /** Every address of their deliveries (not rejected), the most asked first, with where each one is on the map */
  addresses: ClientAddress[];
  /** ISO date of the last loyalty message sent to them, null if never */
  lastContactAt: string | null;
  /** Up to 20, newest first, any status */
  recentOrders: { id: string; number: number; createdAt: string; total: number; status: OrderStatus }[];
}

/** GET /api/local/clientes/recuperar: a regular (3+ confirmed orders) who hasn't ordered in more than 2 weeks */
export interface RecoverClient extends ClientSummary {
  favorite: DiscountSection | null;
  lastContactAt: string | null;
}

/** POST /api/local/clientes/[id]/fidelidad: a code for that client only, off what they order the most */
export interface LoyaltyInput {
  /** 1 to 50 */
  percent: number;
  /** How many days it lasts, today included (1 to 60) */
  days: number;
  section: DiscountSection;
}

export interface LoyaltyResult {
  code: string;
  /** "YYYY-MM-DD", last day it can be used */
  validUntil: string;
}

/** What the customer sees on their order's page */
export interface CustomerOrder {
  id: string;
  number: number;
  status: OrderStatus;
  eta: string | null;
  rejectReason: string | null;
  deliveryMethod: 'pickup' | 'delivery';
  total: number;
  /** Pickups: ISO date when it was ready to pick up; null until then (and for deliveries) */
  readyAt: string | null;
  /** Deliveries: ISO date when it left the kitchen; null until then */
  outAt: string | null;
  /** Deliveries: ISO date when the driver delivered it */
  deliveredAt: string | null;
  /** Deliveries out and not delivered yet: the map (null otherwise) */
  tracking: DeliveryTracking | null;
}

/** PATCH /api/local/pedidos/[id] */
export type StaffOrderAction =
  | { action: 'confirmar'; eta: string }
  | { action: 'rechazar'; reason: string }
  | { action: 'impreso' }
  /** From a PC without the ticket printer: the shop's PC prints it on its next poll */
  | { action: 'imprimir-en-local' }
  /** The shop's PC takes a waiting print (only one PC gets it: 409 if another already did) */
  | { action: 'tomar-impresion' }
  | { action: 'cobro'; cashAmount: number }
  /** Out of the kitchen: "Salió" (deliveries) / "Listo" (pickups); undone with 'volver-a-cocina'. It takes the
   * packaging from the stock: `packed` when it was corrected, the suggested one otherwise */
  | { action: 'salio'; packed?: PackagingLine[] }
  /** Corrects what an order that already left took from the stock */
  | { action: 'empaque'; packed: PackagingLine[] }
  /** A driver takes a delivery for themselves (free or already theirs) */
  | { action: 'tomar-envio' }
  /** A driver delivered it (undone with 'no-entregado') */
  | { action: 'entregado' }
  | { action: 'no-entregado' }
  | { action: 'volver-a-cocina' }
  /** Someone checked the payment came in (cash deliveries also get it when the driver hands in the money) */
  | { action: 'pago-verificado' }
  | { action: 'pago-sin-verificar' }
  /** Deliveries: driver '' clears the three */
  | { action: 'delivery'; driver: string; driverFloat: number | null; driverReturned: number | null };

/** GET /api/local/caja: the day's cash drawer */
export interface StaffCashDay {
  /** "YYYY-MM-DD" in the shop's time zone */
  day: string;
  /** What the drawer started the day with (mostly change in small bills); null = not loaded yet */
  openingAmount: number | null;
  /** The day's confirmed orders, oldest first */
  orders: StaffOrder[];
  /** Drivers used lately, most recent first, to pick from */
  drivers: string[];
  /** Tonight's float of each driver (out of the drawer, back at closing), in the order they first went out */
  floats: DriverFloat[];
}

/** A driver's change for the whole night: they keep it until their last trip and give it back at closing */
export interface DriverFloat {
  driver: string;
  amount: number;
  returned: boolean;
}

/** PATCH /api/local/caja: a driver's float tonight */
export interface DriverFloatInput {
  driver: string;
  floatAmount: number;
  floatReturned: boolean;
}

/** PATCH /api/local/caja (only today) */
export interface StaffCashInput {
  openingAmount: number;
}

/** What the app can add to an order loaded by hand, as menu references: the server puts the prices */
export type ManualLineRef =
  | { kind: 'product'; productId: string; pieces?: number; optionId?: string }
  | { kind: 'extra'; itemId: string }
  | { kind: 'box'; size: string; steps: Record<string, number> }
  /** Anything typed by hand in the shop's app (not on the menu): its name, a detail and the unit price as typed */
  | { kind: 'custom'; name: string; detail: string | null; price: number };

export type ManualOrderLine = ManualLineRef & { quantity: number };

/** POST /api/local/pedidos, and PUT /api/local/pedidos/[id] to edit one that's still "nuevo" */
export interface ManualOrderInput {
  name: string;
  /** However it was typed; the server normalizes it */
  phone: string;
  deliveryMethod: StaffOrder['deliveryMethod'] | null;
  address: string;
  paymentMethod: StaffOrder['paymentMethod'] | null;
  notes: string;
  discountCode: string;
  items: ManualOrderLine[];
  /** The total typed by hand instead of the computed one (a deal, a fix); null = the computed one */
  totalOverride: number | null;
  /** Editing a confirmed order: its time can change too ("HH:MM") */
  eta?: string;
}

/** POST /api/local/pedidos/presupuesto: an order's amounts as the server would save them */
export interface OrderQuote {
  subtotal: number;
  discountLabel: string | null;
  discountAmount: number;
  deliveryFee: number;
  total: number;
}

/** One way to order a catalog item: a combo's size, a sushiburger's option, or the item itself (`label` null) */
export interface StaffCatalogChoice {
  label: string | null;
  /** Integer ARS, before any discount */
  price: number;
  line: ManualLineRef;
}

export interface StaffCatalogItem {
  id: string;
  name: string;
  soldOut: boolean;
  choices: StaffCatalogChoice[];
}

/** A roll or nigiri for a box; `price` is per step */
export interface StaffBoxItem {
  id: string;
  name: string;
  group: 'rolls' | 'nigiris';
  /** Units per step: 5 pieces of a roll, 1 nigiri */
  step: number;
  price: number;
  soldOut: boolean;
}

export interface StaffBoxSize {
  id: string;
  name: string;
  combinations: { rollPieces: number; nigiris: { min: number; max: number } }[];
  /** The same combinations as text: "20 piezas + hasta 6 nigiris" */
  fits: string[];
}

/** GET /api/local/catalogo: the menu as the app needs it to load an order by hand */
export interface StaffCatalog {
  /** The menu's tabs, without Arma tu combo */
  groups: { name: string; items: StaffCatalogItem[] }[];
  box: { name: string; sizes: StaffBoxSize[]; items: StaffBoxItem[] };
  /** The time rolls and nigiris stop on the web, once it has passed ("19:30"); null before that */
  cutoffPassed: string | null;
}

/** A discount code as the shop's app manages it (they live in the database, not in the site's code) */
export interface StaffDiscountCode {
  /** As customers type it, in upper case: "VERANO10" */
  code: string;
  /** percent: `value` is a whole percent. amount: integer ARS off */
  kind: 'percent' | 'amount';
  value: number;
  /** First and last day it works, "YYYY-MM-DD" in the shop's time zone (both included); null = no limit */
  validFrom: string | null;
  validUntil: string | null;
  /** How many orders can use it in total; null = no limit */
  maxUses: number | null;
  /** Each customer can use it once: by account, and also by phone if it's open to guests */
  oncePerCustomer: boolean;
  /** Anybody can use it, without registering; otherwise it's for customers with an account */
  openToGuests: boolean;
  /** Parts of the menu it doesn't discount; [] = the whole order */
  excludes: DiscountSection[];
  /** Paused codes are kept (with their uses) but don't work */
  active: boolean;
  /** Orders that used it; rejected ones don't count */
  uses: number;
  /** ISO date */
  createdAt: string;
}

/** POST /api/local/codigos (all fields) and PATCH /api/local/codigos/[code] (any of them but the code) */
export type StaffDiscountCodeInput = Omit<StaffDiscountCode, 'uses' | 'createdAt'>;

/** GET /api/menu: what the shop changed today from its app, for the web to show it live */
export interface LiveMenu {
  /** Product and build-item ids sold out today */
  soldOut: string[];
  /** The shop stopped taking orders for today (busy kitchen) */
  ordersPaused: boolean;
}

/** One item the shop can mark as sold out */
export interface StaffMenuItem {
  /** Product or build-item id */
  id: string;
  name: string;
  soldOut: boolean;
  /** Sold out in the site's code (`available: false`): the app can't turn it back on */
  locked: boolean;
}

/** GET /api/local/menu: today's state, with the items grouped as the menu's tabs */
export interface StaffMenu {
  /** "YYYY-MM-DD" in the shop's time zone: marks only last for this day */
  day: string;
  ordersPaused: boolean;
  groups: { name: string; items: StaffMenuItem[] }[];
}

/** PATCH /api/local/menu */
export type StaffMenuAction = { itemId: string; soldOut: boolean } | { ordersPaused: boolean };

/** GET /api/cuenta: who is logged in, and what their last order used, to fill the checkout (all of it editable) */
export interface CustomerAccount {
  email: string;
  /** From the last order; '' when there's none yet */
  name: string;
  /** Area code + number, as the customer types it ("2478567168"); '' when there's none yet */
  phone: string;
  /** From the last delivery order; '' when there's none yet */
  address: string;
}

// ─── Adelantar (solo el admin) ──────────────────────────────────────────────

/** How much risk to take making things ahead: leftovers are worse than making it as it's ordered */
export type PrepLevel = 'prudente' | 'medio' | 'jugado';

/**
 * `share`: a unit is made ahead only if, on nights like that one, at least that share of it sells (a burger: it sells
 * that often; a whole roll: that share of its pieces, on average)
 */
export const PREP_LEVELS: readonly { id: PrepLevel; label: string; share: number; promise: string }[] = [
  { id: 'prudente', label: 'Prudente', share: 0.8, promise: '4 de cada 5 noches' },
  { id: 'medio', label: 'Medio', share: 2 / 3, promise: '2 de cada 3 noches' },
  { id: 'jugado', label: 'Jugado', share: 0.5, promise: '1 de cada 2 noches' },
];

/** Buns keep for the next night, so they're made for almost every night: only a quarter of the last one has to sell */
export const PREP_BUNS_SHARE = 0.25;

/** "Esta noche espero": the owner's correction for a night, in percent */
export const PREP_ADJUSTMENTS = [-30, -20, -10, 0, 10, 20, 30] as const;

export type PrepGroup = 'burgers' | 'rolls';

/** A sushiburger (by variety and choice) or a kind of roll */
export interface PrepItem {
  /** "sb-salmon#crudo", or "roll:salmón" */
  id: string;
  name: string;
  group: PrepGroup;
  /** Whole units to make ahead per level: burgers, or whole rolls. 0 = make it as it's ordered */
  make: Record<PrepLevel, number>;
  /** What a night like that one sells: burgers, or pieces. One decimal */
  mean: number;
  /** Usual range (2 of every 3 nights fall in it), same unit as `mean` */
  low: number;
  high: number;
  /** Already ordered for that night: burgers or pieces */
  ordered: number;
  /** Marked as sold out that night, or no longer on sale */
  soldOut: boolean;
}

export interface PrepBuns {
  /** Buns (one per burger) to have ready, with what's left from last night already taken off */
  make: number;
  /** Before taking off what's left from last night */
  needed: number;
  /** Left over the night before (when that was yesterday and it was written down); null = nothing to take off */
  fromYesterday: number | null;
  mean: number;
  low: number;
  high: number;
  ordered: number;
}

/** How a level did (or would have done) over some nights, for one group */
export interface PrepScore {
  nights: number;
  /** 0–100: of what sold, how much was already made */
  covered: number;
  /** 0–100: of what was made ahead, how much was left over */
  waste: number;
  /** Units left over per night (burgers or whole rolls), one decimal */
  leftover: number;
  /** 0–100: of the things made ahead, how often all of it sold (the level promises its `share`) */
  soldAll: number;
}

/** One night written down at closing, with what sold */
export interface PrepNightResult {
  day: string;
  levels: Record<PrepGroup, PrepLevel> | null;
  burgers: PrepScore;
  rolls: PrepScore;
}

/** A line of a night's closing: suggested, made, sold and left over, in burgers or whole rolls (sold: pieces ÷ pieces per roll) */
export interface PrepCloseLine {
  id: string;
  name: string;
  group: PrepGroup | 'panes';
  /** What the app suggested for that night at the level chosen; null = no suggestion was saved */
  suggested: number | null;
  /** Burgers or buns sold; for rolls, pieces sold */
  sold: number;
  made: number | null;
  leftover: number | null;
}

export interface PrepCloseNight {
  day: string;
  orders: number;
  closed: boolean;
  closedBy: string | null;
  excluded: boolean;
  note: string;
  lines: PrepCloseLine[];
}

/** GET /api/local/adelantar?dia=AAAA-MM-DD (admin) */
export interface StaffPrep {
  /** The night it's for, "YYYY-MM-DD" in the shop's time zone */
  day: string;
  /** The next opening days, to pick another one */
  days: string[];
  /** Version of the calculation that made it */
  algo: string;
  levels: Record<PrepGroup, PrepLevel>;
  /** The owner's correction for that night (`PREP_ADJUSTMENTS`) */
  adjustment: number;
  /** The nights it comes from; null = not enough nights yet */
  basis: {
    /** `weekday`: that weekday's own nights; `pooled`: every regular night, scaled to that weekday; `feriado`: holidays */
    kind: 'weekday' | 'pooled' | 'feriado';
    weekday: number;
    nights: number;
  } | null;
  /** A date with a discount (more orders than usual, the calculation doesn't know how many) */
  special: string | null;
  /** When the suggestion was frozen (opening time): after that it doesn't change; null = it still follows the orders */
  frozenAt: string | null;
  burgers: PrepItem[];
  rolls: PrepItem[];
  buns: PrepBuns;
  /** Tonight only, once a quarter of a usual night has come in: orders so far against a usual night by this time */
  pace: { orders: number; expected: number } | null;
  /** When orders leave (their confirmed time), per half hour, on nights like that one */
  rush: { from: string; to: string; slots: { time: string; orders: number }[] } | null;
  /** Each level over the last nights, worked out only with the ones before each; null while there are too few */
  check: { nights: number; burgers: Record<PrepLevel, PrepScore>; rolls: Record<PrepLevel, PrepScore> } | null;
  /** The last nights written down at closing, latest first */
  results: PrepNightResult[];
  /** Over the nights written down: the same scores, for the levels used */
  totals: { burgers: PrepScore; rolls: PrepScore } | null;
  /** Things worth changing, from what was written down */
  advice: string[];
  /** Nights to close (tonight included once it opened, and the last ones), latest first */
  nights: PrepCloseNight[];
  piecesPerRoll: number;
  combos: PrepCombo[];
  /** false until the admin has saved what every combo brings (the ones missing are split evenly) */
  combosSaved: boolean;
}

/** The rolls of a combo and how many pieces of each go in every size: { "15": 10, "24": 14, "40": 20 } */
export interface PrepRoll {
  name: string;
  counts: Record<string, number>;
}

export interface PrepCombo {
  id: string;
  name: string;
  /** Pieces of each size on the menu */
  sizes: number[];
  rolls: PrepRoll[];
}

/** PUT /api/local/adelantar (admin): what's left out stays as it was */
export interface PrepSettingsInput {
  piecesPerRoll?: number;
  combos?: { id: string; rolls: PrepRoll[] }[];
  levels?: Record<PrepGroup, PrepLevel>;
}

/** PATCH /api/local/adelantar/noche (admin): a night's correction, whether it counts, and its closing */
export interface PrepNightInput {
  day: string;
  adjustment?: number;
  excluded?: boolean;
  note?: string;
  /** id → whole units (burgers, whole rolls, buns under "panes") */
  close?: { made: Record<string, number>; leftover: Record<string, number> };
}

// ─── Costos (admin only) ────────────────────────────────────────────────────

/** Everything is kept in grams, millilitres or units; the app shows kilos and litres. Units may be halves in a recipe (½ avocado) */
export type CostUnit = 'g' | 'ml' | 'u';

/** `compra`: what was paid (the costs use the last one). `precio`: only asked for, to compare */
export type CostPriceKind = 'compra' | 'precio';

export interface CostPrice {
  id: string;
  kind: CostPriceKind;
  /** How it comes ("Entero", "Filet con piel"); '' when there's only one way */
  form: string;
  /** "YYYY-MM-DD" */
  day: string;
  /** g, ml or units bought for `total` */
  quantity: number;
  total: number;
  supplier: string;
  note: string;
  staff: string;
}

export interface CostStep {
  label: string;
  quantity: number;
}

/** From how it came (first step) to what was really used (last step). Only for what goes by weight: units aren't weighed */
export interface CostWeighing {
  id: string;
  form: string;
  day: string;
  steps: CostStep[];
  note: string;
  staff: string;
}

/** One way of buying an ingredient, to compare them by what a usable kilo costs */
export interface CostForm {
  form: string;
  /** The last purchase, or the last price asked for if it was never bought */
  price: CostPrice | null;
  /** Pesos per g / ml / unit, as bought */
  unitPrice: number | null;
  /** Of what's bought, how much ends up used (0.64) */
  share: number;
  /** Own weighings, a published table, or nothing (counts whole) */
  shareFrom: 'pesadas' | 'referencia' | 'nada';
  /** How many own weighings */
  weighings: number;
  /** Pesos per usable g / ml / unit */
  usableCost: number | null;
  /** Price per g / ml / unit under which this form beats the best of the others */
  worthBelow: number | null;
  /** Days `price.quantity` lasts at the pace of the last weeks */
  lastsDays: number | null;
}

export interface CostItem {
  /** `cost_items.id`, or a packaging supply's (`SupplyId`) */
  id: string;
  name: string;
  unit: CostUnit;
  /** A packaging supply: buying it also adds to the stock, and it has neither forms (`forms` is empty) nor weighings */
  supply: boolean;
  /** Cheapest usable first */
  forms: CostForm[];
  /** The price the costs use, and what a usable g / ml / unit comes to */
  current: CostPrice | null;
  usableCost: number | null;
  /** % its price per unit changed from the purchase before, same form */
  change: number | null;
  /** It loses weight before it's used and nobody here weighed the form in use yet (`needsWeighing`) */
  toWeigh: boolean;
  /** Usable g / ml / units a week, from the recipes and what sold; null if nothing uses it */
  weeklyUse: number | null;
  /** Latest first */
  prices: CostPrice[];
  weighings: CostWeighing[];
  /** To pick from when loading: '' if it was used or there's no other, the usual forms, and the others already used */
  formOptions: string[];
  /** Names of the steps of a new weighing; empty for units and packaging */
  stepLabels: string[];
}

/** `ref`: "item:salmon" or "prep:guacamole". `quantity`: as measured in the last step of a weighing */
export interface CostRecipeLine {
  ref: string;
  quantity: number;
}

/** What a cost needs and isn't loaded: a price (`ref` "item:…") or a recipe (`ref` = its id) */
export interface CostMissing {
  kind: 'precio' | 'receta';
  ref: string;
  name: string;
}

/** `retiradas`: saved for something no longer on the menu (a renamed roll), only to copy from */
export type CostRecipeGroup = 'preparaciones' | 'sushiburgers' | 'rolls' | 'nigiris' | 'salsas' | 'retiradas';

export interface CostRecipe {
  id: string;
  name: string;
  group: CostRecipeGroup;
  /** What a batch makes, in `unit` (preparations); 1 for the rest; null = not loaded yet */
  makes: number | null;
  unit: CostUnit;
  /** What the quantities are for: "1 sushiburger"; '' for preparations */
  makesLabel: string;
  lines: CostRecipeLine[];
  /** Ingredients its description names, to fill in (only the ones that still exist) */
  suggested: string[];
  cost: number | null;
  missing: CostMissing[];
  /** Names of the recipes that use it, without the `retiradas` (preparations) */
  usedIn: string[];
  /** Something on sale takes it: until then, a recipe not loaded isn't missing */
  onSale: boolean;
}

/** One line of a product's breakdown */
export interface CostPart {
  name: string;
  detail: string;
  cost: number | null;
}

export interface CostProduct {
  /** `getLineId`: "sb-salmon#crudo", "combo-salmon@24" */
  id: string;
  name: string;
  section: DiscountSection;
  price: number;
  onSale: boolean;
  food: number | null;
  packaging: number | null;
  cost: number | null;
  /** price − cost: what's left before salaries, rent and bills */
  margin: number | null;
  /** cost as a whole % of the price */
  share: number | null;
  /** Price that would bring the cost down to the goal; null when it's already there */
  goalPrice: number | null;
  parts: CostPart[];
  missing: CostMissing[];
  /** Ingredients that lose weight and nobody here weighed yet: this cost is an estimate */
  unweighed: string[];
  /** Units sold in the last `StaffCosts.days` */
  sold: number;
}

/** GET /api/local/costos (admin), and the answer to every `CostAction` */
export interface StaffCosts {
  /** Ingredients and packaging up to this % of the price */
  goal: number;
  days: number;
  products: CostProduct[];
  items: CostItem[];
  recipes: CostRecipe[];
  /** Sold units that don't match the menu (typed by hand, old sizes) */
  unmatched: number;
  /** False until the owner loads what each combo brings (Adelantar → Combos) */
  combosSaved: boolean;
  piecesPerRoll: number;
}

/** POST /api/local/costos (admin) */
export type CostAction =
  | { action: 'insumo'; id: string | null; name: string; unit: CostUnit }
  | { action: 'borrar-insumo'; id: string }
  | {
      action: 'precio';
      itemId: string;
      kind: CostPriceKind;
      form: string;
      day: string;
      quantity: number;
      total: number;
      supplier: string;
      note: string;
      /** Packaging bought goes into the stock too, unless it was already counted there (false) */
      addToStock?: boolean;
    }
  | { action: 'borrar-precio'; id: string }
  | { action: 'pesada'; itemId: string; form: string; day: string; steps: CostStep[]; note: string }
  | { action: 'borrar-pesada'; id: string }
  | { action: 'receta'; id: string; lines: CostRecipeLine[] }
  | { action: 'preparacion'; id: string | null; name: string; unit: CostUnit; makes: number; lines: CostRecipeLine[] }
  | { action: 'borrar-preparacion'; id: string }
  | { action: 'meta'; goal: number };
