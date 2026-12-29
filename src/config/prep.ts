/**
 * "Adelantar": the starting point until the owner loads the real recipes from the app (saved in the database by
 * `src/server/prep.ts`).
 */

/** The rolls in each combo (from its description in the menu): until the owner loads the real ones, its pieces are split evenly */
export const COMBO_ROLLS: Readonly<Record<string, readonly string[]>> = {
  'combo-kanituna': ['Kanikama', 'Atún'],
  'combo-green': ['Mango', 'Ciboulette'],
  'combo-ensushi': ['Salmón', 'Veggie', 'Kanikama'],
  'combo-tunasalm': ['Salmón', 'Atún'],
  'combo-salmon': ['Salmón'],
  'combo-ocean-duo': ['Salmón', 'Langostino'],
};

/** Pieces a whole roll is cut into (owner, 2026-12-29) */
export const DEFAULT_PIECES_PER_ROLL = 10;
