import { Fragment, useState } from 'react';

import { perBigUnit } from '../../../src/lib/costs/quantity';
import type { CostMissing, CostUnit } from '../../../src/types/pedidos';
import { formatPrice } from '../shared/textos';

import type { CostsProps } from './Costs';

/** What more than one tab of "Costos" uses */

export const UNITS: readonly { id: CostUnit; label: string }[] = [
  { id: 'g', label: 'Se pesa' },
  { id: 'ml', label: 'Es líquido' },
  { id: 'u', label: 'Se cuenta' },
];

export const unitPriceText = (unitPrice: number, unit: CostUnit): string => {
  const { amount, per } = perBigUnit(unitPrice, unit);
  // The sign never ends a line without its number
  return `${formatPrice(amount).replace(' ', '\u00a0')} ${per}`;
};

/** A name in a list that opens its page */
export function RowName({ name, onClick }: { name: string; onClick: () => void }) {
  const lastWord = name.lastIndexOf(' ') + 1;
  return (
    <button className="row-link name" onClick={onClick}>
      {name.slice(0, lastWord)}
      {/* The chevron never goes alone to the next line */}
      <span className="tail">
        {name.slice(lastWord)} <span aria-hidden="true" className="chevron">›</span>
      </span>
    </button>
  );
}

/** How many missing things are listed before "y N más" */
const MISSING_SHOWN = 3;

/** "Falta: precio de Mango · receta de Guacamole", each one a link to where it's loaded */
export function MissingLinks({ missing, goTo }: { missing: readonly CostMissing[]; goTo: CostsProps['goTo'] }) {
  return (
    <>
      Falta:{' '}
      {missing.slice(0, MISSING_SHOWN).map((entry, index) => (
        <Fragment key={`${entry.kind}-${entry.ref}`}>
          {/* The separator stays with the link before it, not at the start of a line */}
          <span className="item">
            <button type="button" className="row-link" onClick={() => goTo(entry)}>
              {entry.kind === 'precio' ? 'precio' : 'receta'} de {entry.name}
            </button>
            {(index < MISSING_SHOWN - 1 ? index < missing.length - 1 : missing.length > MISSING_SHOWN) && ' ·'}
          </span>{' '}
        </Fragment>
      ))}
      {missing.length > MISSING_SHOWN && <span className="item">y {missing.length - MISSING_SHOWN} más</span>}
    </>
  );
}

interface ConfirmProps {
  question: string;
  detail?: string;
  /** Resolves to the error to show, or null */
  onYes: () => Promise<string | null>;
  onNo: () => void;
}

/** Deleting, confirmed in place */
export function Confirm({ question, detail, onYes, onNo }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const yes = async () => {
    setBusy(true);
    setError(null);
    const failed = await onYes();
    setBusy(false);
    if (failed) setError(failed);
  };

  return (
    <div className="cost-confirm">
      <p>
        <strong>{question}</strong> {detail}
      </p>
      <div className="inline">
        <button className="btn sm danger" disabled={busy} onClick={() => void yes()}>
          {busy ? 'Borrando…' : 'Sí, borrar'}
        </button>
        <button className="btn sm" onClick={onNo}>
          No
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** Saving state of a form: what was typed stays if it fails */
export const useSave = () => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (send: () => Promise<string | null>, done: () => void) => {
    setSaving(true);
    setError(null);
    const failed = await send();
    setSaving(false);
    if (failed) setError(failed);
    else done();
  };
  return { saving, error, save };
};
