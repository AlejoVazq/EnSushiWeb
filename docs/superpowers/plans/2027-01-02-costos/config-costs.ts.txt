/**
 * Costos: what to start from until the owner loads their own numbers. No prices and no recipe quantities here: the
 * repo is public, and those live in the database.
 */

/** Ingredients and packaging up to this % of the price (sushi places aim for 30–35 %); the owner changes it in the app */
export const DEFAULT_COST_GOAL = 35;

/** What sold in the last 4 weeks tells how much of each ingredient is used */
export const COST_DAYS = 28;

export interface CostItemDefaults {
  /** The usual ways of buying it */
  forms?: readonly string[];
  /** What to weigh, in order. Only for what loses weight before it's used */
  steps?: readonly string[];
  /** Share that ends up used, from published tables, until there are own weighings. By form; 1 = nothing to weigh */
  references?: Readonly<Record<string, number>>;
}

/**
 * By `cost_items.id`. Shares from chefs-resources.com/seafood/seafood-yields: whole gutted salmon gives 64 % of skinless
 * and 70 % of skin-on fillet (so a skin-on fillet keeps 91 %), a bluefin loin 79–83 %. A can goes by its drained weight.
 */
export const COST_ITEM_DEFAULTS: Readonly<Record<string, CostItemDefaults>> = {
  salmon: {
    forms: ['Filet con piel', 'Filet limpio', 'Entero'],
    steps: ['Como vino', 'Limpio', 'Porcionado'],
    references: { Entero: 0.64, 'Filet con piel': 0.91, 'Filet limpio': 1 },
  },
  langostino: { forms: ['Pelado y desvenado', 'Entero'], steps: ['Congelado', 'Descongelado', 'Frito', 'Usado en la noche'] },
  atun: { forms: ['Lata (escurrido)', 'Lomo'], steps: ['Como vino', 'Limpio'], references: { 'Lata (escurrido)': 1, Lomo: 0.8 } },
  palta: { forms: ['Suelta', 'Cajón mediano', 'Cajón grande'] },
};

export const DEFAULT_STEPS: readonly string[] = ['Como vino', 'Listo para usar'];

/** Every whole roll starts with these */
export const ROLL_BASE: readonly string[] = ['prep:arroz', 'item:nori', 'item:sesamo', 'item:philly'];

/** Rice and filling wrapped in nori, breaded whole and fried; nachos and guacamole go with it */
const burger = (...filling: string[]): readonly string[] => [
  'prep:arroz',
  'item:nori',
  ...filling,
  'item:philly',
  'item:huevo',
  'item:panko',
  'item:aceite',
  'prep:guacamole',
  'item:nachos',
];

/** What goes in each recipe, by recipe id; only the quantities are left to load */
export const RECIPE_SUGGESTIONS: Readonly<Record<string, readonly string[]>> = {
  'prep:arroz': ['item:arroz', 'item:vinagre', 'item:azucar', 'item:sal'],
  'prep:guacamole': ['item:palta', 'item:sal'],
  'sb-atun-ciboulette': burger('item:atun', 'item:ciboulette'),
  'sb-salmon#crudo': burger('item:salmon', 'item:palta'),
  'sb-salmon#cocido': burger('item:salmon', 'item:palta'),
  'sb-langostinos': burger('item:langostino', 'item:palta'),
  'roll:kanikama': [...ROLL_BASE, 'item:kanikama', 'item:palta'],
  'roll:atún': [...ROLL_BASE, 'item:atun'],
  'roll:mango': [...ROLL_BASE, 'item:mango', 'item:palta'],
  'roll:ciboulette': [...ROLL_BASE, 'item:ciboulette', 'item:palta'],
  'roll:salmón': [...ROLL_BASE, 'item:salmon', 'item:palta'],
  'roll:veggie': [...ROLL_BASE, 'item:palta', 'item:ciboulette'],
  'roll:langostino': [...ROLL_BASE, 'item:langostino'],
  'roll:new york': [...ROLL_BASE, 'item:salmon', 'item:palta', 'item:pepino'],
  'roll:sake': [...ROLL_BASE, 'item:salmon', 'item:verdeo'],
  'roll:midori': [...ROLL_BASE, 'item:palta', 'item:pepino', 'item:zanahoria'],
  'roll:hikaru': [...ROLL_BASE, 'item:salmon', 'item:panko', 'item:aceite'],
  'roll:sakana maki': [...ROLL_BASE, 'item:salmon', 'item:verdeo'],
  'roll:tunaspicy': [...ROLL_BASE, 'item:atun', 'item:ciboulette'],
  'nigiri-salmon': ['prep:arroz', 'item:salmon'],
  'nigiri-langostino': ['prep:arroz', 'item:langostino'],
};
