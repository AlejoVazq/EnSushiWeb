/**
 * What ends up used of what was weighed. No imports: the app of the shop uses this file too
 * (`desktop/src/renderer/`), by its relative path.
 */

interface Step {
  label: string;
  quantity: number;
}

/** Weighings that count: the last ones (the supplier and who cuts it change) */
const LAST_WEIGHINGS = 5;

/** From this step on it also weighs its breading and oil, so it's only compared with itself */
export const isFried = (label: string): boolean => /^frit[oa]s?$/i.test(label.trim());

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** What was left of these weights together; a single weight says nothing */
const keptOf = (stretches: readonly (readonly Step[])[]): number | null => {
  const weighed = stretches.filter((steps) => steps.length >= 2);
  const first = sum(weighed.map((steps) => steps[0]?.quantity ?? 0));
  const last = sum(weighed.map((steps) => steps.at(-1)?.quantity ?? 0));
  return first > 0 && last > 0 ? last / first : null;
};

/**
 * Share of what came that ends up used, over the last weighings together (latest first); null if there's no telling.
 * It's in raw weight, like the recipes: what it gains between the last raw step and the fryer doesn't count
 */
export const shareOf = (weighings: readonly { steps: readonly Step[] }[]): number | null => {
  const counted = weighings.slice(0, LAST_WEIGHINGS).map(({ steps }) => {
    const at = steps.findIndex((step) => isFried(step.label));
    return at > 0 ? { raw: steps.slice(0, at), fried: steps.slice(at) } : { raw: steps, fried: [] };
  });
  const raw = keptOf(counted.map((weighing) => weighing.raw));
  return raw === null ? null : raw * (keptOf(counted.map((weighing) => weighing.fried)) ?? 1);
};
