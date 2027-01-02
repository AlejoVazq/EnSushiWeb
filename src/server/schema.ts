/**
 * Database migrations, applied in order on start (`schema_version` keeps track). Never edit one that already
 * ran on the server: add a new one at the end.
 */
export const MIGRATIONS: readonly string[] = [
  // 1 — customers, login codes, staff, sessions and orders
  `
  CREATE TABLE customers (
    id text PRIMARY KEY,
    email text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- One pending code per email; only its hash is stored
  CREATE TABLE login_codes (
    email text PRIMARY KEY,
    code_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    sent_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE staff (
    id text PRIMARY KEY,
    username text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- Customer cookies and the shop app's tokens; only their hash is stored
  CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('customer', 'staff')),
    subject_id text NOT NULL,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE orders (
    id text PRIMARY KEY,
    number serial UNIQUE,
    customer_id text NOT NULL REFERENCES customers (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    customer_name text NOT NULL,
    phone text NOT NULL,
    email text NOT NULL,
    delivery_method text NOT NULL CHECK (delivery_method IN ('pickup', 'delivery')),
    address text,
    payment_method text NOT NULL CHECK (payment_method IN ('cash', 'transfer')),
    -- What was ordered, as text and prices at that moment (the menu can change later)
    lines jsonb NOT NULL,
    subtotal integer NOT NULL,
    discount_label text,
    discount_amount integer NOT NULL DEFAULT 0,
    delivery_fee integer NOT NULL,
    total integer NOT NULL,
    status text NOT NULL DEFAULT 'nuevo' CHECK (status IN ('nuevo', 'confirmado', 'rechazado')),
    -- Approximate time set by the shop ("21:15"), only when confirmed
    eta text,
    reject_reason text,
    decided_at timestamptz,
    printed_at timestamptz
  );

  CREATE INDEX orders_created_at ON orders (created_at DESC);
  CREATE INDEX orders_customer ON orders (customer_id, created_at DESC);
  `,

  // 2 — discount codes managed from the shop's app; each order keeps the code it used
  `
  CREATE TABLE discount_codes (
    -- Upper case, as customers type it
    code text PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('percent', 'amount')),
    value integer NOT NULL CHECK (value > 0),
    -- "YYYY-MM-DD" in the shop's time zone, both included
    valid_from text,
    valid_until text,
    max_uses integer CHECK (max_uses > 0),
    once_per_customer boolean NOT NULL DEFAULT false,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  ALTER TABLE orders ADD COLUMN discount_code text;
  CREATE INDEX orders_discount_code ON orders (discount_code, customer_id) WHERE discount_code IS NOT NULL;
  `,

  // 3 — what the shop changes from its app for one day only: sold-out items and pausing orders
  `
  -- "day" is "YYYY-MM-DD" in the shop's time zone: the mark is gone the next day, nobody has to undo it
  CREATE TABLE sold_out (
    item_id text NOT NULL,
    day text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, day)
  );

  CREATE TABLE orders_paused (
    day text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  `,

  // 4 — the customer's notes, and mixed payments (cash + transfer) with the cash part loaded by the shop
  `
  ALTER TABLE orders DROP CONSTRAINT orders_payment_method_check;
  ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cash', 'transfer', 'mixed'));
  ALTER TABLE orders ADD COLUMN notes text;
  ALTER TABLE orders ADD COLUMN cash_amount integer CHECK (cash_amount >= 0);
  `,

  // 5 — orders loaded by hand from the shop's app: no customer account behind them (customer_id is null)
  `
  ALTER TABLE orders ALTER COLUMN customer_id DROP NOT NULL;
  ALTER TABLE orders ALTER COLUMN email DROP NOT NULL;
  `,

  // 6 — parts of the menu a discount code leaves out (DiscountSection ids); empty = the whole order
  `
  ALTER TABLE discount_codes ADD COLUMN excludes text[] NOT NULL DEFAULT '{}';
  `,

  // 7 — the cash drawer: what it starts each day with; and, per delivery, who took it, the change they took and
  // what they handed in when back
  `
  CREATE TABLE cash_days (
    -- "YYYY-MM-DD" in the shop's time zone
    day text PRIMARY KEY,
    opening_amount integer NOT NULL CHECK (opening_amount >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  ALTER TABLE orders ADD COLUMN driver text;
  ALTER TABLE orders ADD COLUMN driver_float integer CHECK (driver_float >= 0);
  ALTER TABLE orders ADD COLUMN driver_returned integer CHECK (driver_returned >= 0);
  `,

  // 8 — orders sent from the site without an account (guest): no customer_id, unlike the ones loaded by hand
  `
  ALTER TABLE orders ADD COLUMN guest boolean NOT NULL DEFAULT false;
  `,

  // 9 — settings of the shop that live on the server: today only the PIN of the app's Ventas screen (scrypt hash)
  `
  CREATE TABLE shop_settings (
    key text PRIMARY KEY,
    value text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  `,

  // 10 — orders loaded by hand keep their lines as menu references (ManualOrderLine[]), so the app can edit them
  // while the customer keeps answering; null for the site's orders and for the ones loaded before
  `
  ALTER TABLE orders ADD COLUMN items jsonb;
  `,

  // 11 — any order can be edited from the app, also with lines typed by hand and a total typed by hand: what that
  // total differs from the computed one (subtotal − discount + delivery)
  `
  ALTER TABLE orders ADD COLUMN adjustment integer NOT NULL DEFAULT 0;
  `,

  // 12 — the shop's saved customers (name and phone; their site account, if any) and whose each order is. The phone
  // only finds the client when an order is made or a client is saved: after that the order keeps the reference
  `
  CREATE TABLE clients (
    id text PRIMARY KEY,
    name text NOT NULL,
    phone text NOT NULL UNIQUE,
    customer_id text UNIQUE REFERENCES customers (id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE orders ADD COLUMN client_id text REFERENCES clients (id);
  CREATE INDEX orders_client_id ON orders (client_id);
  `,

  // 13 — a comanda sent to the shop's printer from another PC (someone handling orders away from the shop): the
  // shop's PC prints it on its next poll and clears it
  `
  ALTER TABLE orders ADD COLUMN print_requested_at timestamptz;
  `,

  // 14 — codes anybody can use, also guests; the rest are for customers with an account
  `
  ALTER TABLE discount_codes ADD COLUMN open_to_guests boolean NOT NULL DEFAULT false;
  `,

  // 15 — roles of the app's users (only the admin sees Ventas); when an order left the kitchen (or is ready to pick
  // up) and who marked it; who verified each payment; and each driver's float for the night (out of the drawer,
  // back at closing)
  `
  ALTER TABLE staff ADD COLUMN role text NOT NULL DEFAULT 'cocina' CHECK (role IN ('admin', 'cocina', 'delivery'));
  ALTER TABLE orders ADD COLUMN out_at timestamptz;
  ALTER TABLE orders ADD COLUMN out_by text;
  ALTER TABLE orders ADD COLUMN payment_verified_at timestamptz;
  ALTER TABLE orders ADD COLUMN payment_verified_by text;
  CREATE TABLE driver_floats (
    -- "YYYY-MM-DD" in the shop's time zone
    day text NOT NULL,
    driver text NOT NULL,
    amount integer NOT NULL CHECK (amount >= 0),
    returned boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (day, driver)
  );
  `,

  // 16 — loyalty codes for one client and who was contacted; where each delivery address is on the map; packaging
  // supplies and their moves (what each order took when it left the kitchen); when a driver delivered an order
  `
  ALTER TABLE discount_codes ADD COLUMN client_id text REFERENCES clients (id);
  CREATE TABLE client_contacts (
    id text PRIMARY KEY,
    client_id text NOT NULL REFERENCES clients (id),
    staff text NOT NULL,
    code text,
    percent integer,
    section text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX client_contacts_client ON client_contacts (client_id, created_at DESC);

  -- One row per address as typed (normalized key), shared by every order and client with it
  CREATE TABLE places (
    key text PRIMARY KEY,
    address text NOT NULL,
    lat double precision,
    lng double precision,
    status text NOT NULL CHECK (status IN ('aproximada', 'confirmada', 'no-encontrada')),
    confirmed_by text,
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  -- Names live in the code (src/config/supplies.ts); a missing row is 0 with no alert
  CREATE TABLE supplies (
    id text PRIMARY KEY,
    quantity integer NOT NULL DEFAULT 0,
    min_alert integer NOT NULL DEFAULT 0 CHECK (min_alert >= 0)
  );
  CREATE TABLE stock_moves (
    id serial PRIMARY KEY,
    supply_id text NOT NULL,
    delta integer NOT NULL,
    reason text NOT NULL CHECK (reason IN ('pedido', 'compra', 'ajuste')),
    order_id text,
    staff text,
    note text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX stock_moves_created ON stock_moves (created_at DESC);

  -- What was taken from the stock when the order left the kitchen (PackagingLine[]); null = nothing taken
  ALTER TABLE orders ADD COLUMN packed jsonb;
  ALTER TABLE orders ADD COLUMN delivered_at timestamptz;
  `,
  // 17: where each driver is while out delivering (their phone sends it; the customer's page and the shop's map show
  // it), and no more Ventas PIN (only the admin gets in)
  `
  CREATE TABLE driver_positions (
    driver text PRIMARY KEY,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    accuracy integer,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  DELETE FROM shop_settings WHERE key = 'sales_pin';
  `,
  // 18: addresses loaded by hand on a client (one who never ordered a delivery, or a new one); the ones of their
  // orders still come from the orders
  `
  CREATE TABLE client_addresses (
    client_id text NOT NULL REFERENCES clients (id),
    key text NOT NULL,
    address text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (client_id, key)
  );
  `,
  // 19: "Adelantar" (only the admin): what the app suggested making ahead for each night, the owner's correction for
  // it, whether the night counts for the calculation, and the closing (what was made ahead and what was left over)
  `
  CREATE TABLE prep_nights (
    day date PRIMARY KEY,
    forecast jsonb,
    frozen_at timestamptz,
    adjustment integer NOT NULL DEFAULT 0,
    excluded boolean NOT NULL DEFAULT false,
    note text NOT NULL DEFAULT '',
    made jsonb,
    leftover jsonb,
    closed_at timestamptz,
    closed_by text,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  `,
  // 20: "Costos" (only the admin): ingredients with what was paid for them and their weighings, and the recipes of what's
  // sold. Packaging supplies use the same cost_prices, by their supply id
  `
  CREATE TABLE cost_items (
    id text PRIMARY KEY,
    name text NOT NULL,
    unit text NOT NULL CHECK (unit IN ('g', 'ml', 'u')),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX cost_items_name ON cost_items (lower(name));

  CREATE TABLE cost_prices (
    id text PRIMARY KEY,
    -- A cost_items id, or a packaging supply's (SUPPLIES in src/types/pedidos.ts)
    item_id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('compra', 'precio')),
    form text NOT NULL DEFAULT '',
    -- "YYYY-MM-DD" in the shop's time zone
    day text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    total integer NOT NULL CHECK (total > 0),
    supplier text NOT NULL DEFAULT '',
    note text NOT NULL DEFAULT '',
    staff text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX cost_prices_item ON cost_prices (item_id, day DESC, created_at DESC);

  CREATE TABLE cost_weighings (
    id text PRIMARY KEY,
    item_id text NOT NULL REFERENCES cost_items (id),
    form text NOT NULL DEFAULT '',
    day text NOT NULL,
    -- CostStep[]: the first is how it came, the last what was really used
    steps jsonb NOT NULL,
    note text NOT NULL DEFAULT '',
    staff text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX cost_weighings_item ON cost_weighings (item_id, day DESC, created_at DESC);

  -- Recipes of the menu (id = what it makes: "sb-salmon#crudo", "roll:salmón") and preparations ("prep:…", the only
  -- ones with a batch: unit and makes). The name is kept for when it's no longer on the menu
  CREATE TABLE cost_recipes (
    id text PRIMARY KEY,
    name text NOT NULL,
    unit text CHECK (unit IN ('g', 'ml', 'u')),
    makes integer CHECK (makes > 0),
    lines jsonb NOT NULL DEFAULT '[]',
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text NOT NULL
  );

  -- What the kitchen counts goes by unit ("half an avocado"); the rest, by weight
  INSERT INTO cost_items (id, name, unit) VALUES
    ('salmon', 'Salmón', 'g'), ('atun', 'Atún', 'g'), ('langostino', 'Langostinos', 'g'), ('kanikama', 'Kanikama', 'g'),
    ('palta', 'Palta', 'u'), ('mango', 'Mango', 'u'), ('philly', 'Queso philly', 'g'), ('ciboulette', 'Ciboulette (atado)', 'u'),
    ('verdeo', 'Verdeo (atado)', 'u'), ('pepino', 'Pepino', 'u'), ('zanahoria', 'Zanahoria', 'u'),
    ('arroz', 'Arroz para sushi', 'g'), ('vinagre', 'Vinagre de arroz', 'ml'), ('azucar', 'Azúcar', 'g'), ('sal', 'Sal', 'g'),
    ('nori', 'Alga nori (hoja)', 'u'), ('sesamo', 'Sésamo', 'g'), ('panko', 'Panko', 'g'), ('huevo', 'Huevo', 'u'),
    ('aceite', 'Aceite para freír', 'ml'), ('nachos', 'Nachos', 'g');
  INSERT INTO cost_recipes (id, name, unit, updated_by) VALUES
    ('prep:arroz', 'Arroz de sushi', 'g', 'inicio'), ('prep:guacamole', 'Guacamole', 'g', 'inicio');
  `,
];
