/**
 * Quantities as people type and read them. No imports: the app of the shop uses this file too
 * (`desktop/src/renderer/`), by its relative path.
 */

/** What's typed in a field: kilos or litres with decimals; grams, millilitres and units as whole numbers */
export type QuantityInput = 'kg' | 'g' | 'l' | 'ml' | 'u';

type Unit = 'g' | 'ml' | 'u';

/** "4,35" kg → 4350; "1.250" kg → 1250 (a scale's decimals); "1.250" g → 1250 (thousands). null if it isn't a quantity */
export const readQuantity = (text: string, input: QuantityInput): number | null => {
  const clean = text.trim();
  let value: number;
  if (input === 'kg' || input === 'l') {
    const match = clean.match(/^(\d{1,4})(?:[.,](\d{1,3}))?$/);
    if (!match) return null;
    value = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  } else {
    if (!/^(\d{1,3}(\.\d{3})+|\d{1,7})$/.test(clean)) return null;
    value = Number(clean.replaceAll('.', ''));
  }
  return value > 0 ? value : null;
};

/** A recipe's quantity, where half a sheet of nori is fine: "0,5" and "0.5" → 0.5; "1.200" → 1200; "12,25" → 12.25 */
export const readRecipeQuantity = (text: string): number | null => {
  const clean = text.trim();
  const isThousands = /^\d{1,3}(\.\d{3})+$/.test(clean);
  if (!isThousands && !/^\d{1,5}([.,]\d{1,2})?$/.test(clean)) return null;
  const value = Number(isThousands ? clean.replaceAll('.', '') : clean.replace(',', '.'));
  return value > 0 ? value : null;
};

/** An amount as an invoice writes it, in whole pesos: "1.234,50", "1234,5" and "1234.50" → 1235. null if it isn't one */
export const readPesos = (text: string): number | null => {
  const match = text.trim().match(/^(\d{1,3}(?:\.\d{3})+|\d{1,9})(?:[.,](\d{1,2}))?$/);
  if (!match) return null;
  const value = Math.round(Number(`${(match[1] ?? '').replaceAll('.', '')}.${match[2] ?? '0'}`));
  return value > 0 ? value : null;
};

/** 2.4 → "2,4" */
export const formatNumber = (value: number, digits = 1): string => value.toLocaleString('es-AR', { maximumFractionDigits: digits });

/** 4350 g → "4,35 kg"; 350 g → "350 g"; 1500 ml → "1,5 l"; 12 u → "12 u." */
export const formatQuantity = (quantity: number, unit: Unit): string => {
  if (unit === 'u') return `${formatNumber(quantity, 2)} u.`;
  if (quantity >= 1000) return `${formatNumber(quantity / 1000, 3)} ${unit === 'g' ? 'kg' : 'l'}`;
  return `${formatNumber(quantity, 1)} ${unit}`;
};

/** A price per g (ml, unit) as people say it, in whole pesos */
export const perBigUnit = (unitPrice: number, unit: Unit): { amount: number; per: 'el kilo' | 'el litro' | 'la unidad' } =>
  unit === 'u'
    ? { amount: Math.round(unitPrice), per: 'la unidad' }
    : { amount: Math.round(unitPrice * 1000), per: unit === 'g' ? 'el kilo' : 'el litro' };
