import { Fragment, useState, type FormEvent } from 'react';

import { formatQuantity, perBigUnit, readPesos, readQuantity, type QuantityInput } from '../../../src/lib/costs/quantity';
import type { CostForm, CostItem, CostPrice, CostPriceKind, CostUnit, CostWeighing } from '../../../src/types/pedidos';
import { formatPrice } from '../shared/textos';
import { formatDay, today } from '../shared/ventas';

import type { CostsProps, CostTabProps } from './Costs';

/** "Insumos": what each ingredient and supply costs, and loading what was bought, asked for or weighed */

const USUAL = 'Lo de siempre';
const MAX_STEPS = 6;
/** A new price this many times higher or lower than the last one is probably a typo */
const ODD_RATIO = 5;

const UNITS: readonly { id: CostUnit; label: string }[] = [
  { id: 'g', label: 'Se pesa' },
  { id: 'ml', label: 'Es líquido' },
  { id: 'u', label: 'Se cuenta' },
];

const formName = (form: string): string => form || USUAL;
const percent = (share: number): string => `${Math.round(share * 100)} %`;
const shortDay = (day: string): string => formatDay(day).slice(0, 5);

const unitPriceText = (unitPrice: number, unit: CostUnit): string => {
  const { amount, per } = perBigUnit(unitPrice, unit);
  // The sign never ends a line without its number
  return `${formatPrice(amount).replace(' ', '\u00a0')} ${per}`;
};

const priceText = (price: CostPrice, unit: CostUnit): string => unitPriceText(price.total / price.quantity, unit);

/** "30/12 · Proveedor A · subió 11 %"; `consultado` when it was never bought */
const priceNote = (price: CostPrice, change: number | null): string =>
  [
    shortDay(price.day),
    price.supplier,
    price.kind === 'precio' ? 'consultado' : change ? `${change > 0 ? 'subió' : 'bajó'} ${Math.abs(change)} %` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** "89 % · 1 pesada" */
const shareText = (form: Pick<CostForm, 'share' | 'shareFrom' | 'weighings'>): string | null => {
  // Used whole by definition (a can, by its drained weight): nothing to tell
  if (form.shareFrom === 'nada' || (form.shareFrom === 'referencia' && form.share === 1)) return null;
  if (form.shareFrom === 'referencia') return `${percent(form.share)} · publicado`;
  return `${percent(form.share)} · ${form.weighings} ${form.weighings === 1 ? 'pesada' : 'pesadas'}`;
};

const weeklyText = (use: number, unit: CostUnit): string => {
  if (unit === 'u') return formatQuantity(use >= 10 ? Math.round(use) : use, unit);
  return formatQuantity(use >= 1000 ? Math.round(use / 100) * 100 : Math.round(use), unit);
};

// ─── Small pieces ───────────────────────────────────────────────────────────

interface ConfirmProps {
  question: string;
  detail?: string;
  /** Resolves to the error to show, or null */
  onYes: () => Promise<string | null>;
  onNo: () => void;
}

/** Deleting, confirmed in place */
function Confirm({ question, detail, onYes, onNo }: ConfirmProps) {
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
const useSave = () => {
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

interface UnitPickerProps {
  unit: CostUnit;
  big: boolean;
  onChange: (big: boolean) => void;
}

function UnitPicker({ unit, big, onChange }: UnitPickerProps) {
  const options = unit === 'g' ? (['kg', 'g'] as const) : (['l', 'ml'] as const);
  return (
    <div className="seg" role="group" aria-label="Unidad">
      {options.map((option, index) => (
        <button key={option} type="button" aria-pressed={big === (index === 0)} onClick={() => onChange(index === 0)}>
          {option}
        </button>
      ))}
    </div>
  );
}

const inputUnit = (unit: CostUnit, big: boolean): QuantityInput => (unit === 'u' ? 'u' : big ? (unit === 'g' ? 'kg' : 'l') : unit);

/** "Cómo viene": one of the usual ways, or another one typed here */
const useFormChoice = (item: CostItem) => {
  const inUse = item.current?.form;
  // null = "Otra…"
  const [choice, setChoice] = useState<string | null>(
    inUse !== undefined && item.formOptions.includes(inUse) ? inUse : (item.formOptions[0] ?? null),
  );
  const [other, setOther] = useState('');
  const form = choice ?? other.trim();
  const ready = choice !== null || form !== '';
  const picker = (
    <div className="field">
      <span className="label">Cómo viene</span>
      <div className="choices" role="group" aria-label="Cómo viene">
        {item.formOptions.map((option) => (
          <button key={option} type="button" className="choice" aria-pressed={choice === option} onClick={() => setChoice(option)}>
            {formName(option)}
          </button>
        ))}
        <button type="button" className="choice" aria-pressed={choice === null} onClick={() => setChoice(null)}>
          Otra…
        </button>
      </div>
      {choice === null && (
        <input
          aria-label="Otra forma"
          className="cost-other"
          maxLength={40}
          required
          autoFocus
          value={other}
          onChange={(e) => setOther(e.target.value)}
        />
      )}
    </div>
  );
  return { form, ready, picker };
};

// ─── Forms ──────────────────────────────────────────────────────────────────

interface ItemFormProps {
  item: CostItem;
  act: CostsProps['act'];
  onClose: () => void;
}

/** A purchase, or a price only asked for */
function PriceForm({ item, kind, act, onClose }: ItemFormProps & { kind: CostPriceKind }) {
  const chosen = useFormChoice(item);
  const [amount, setAmount] = useState('');
  const [big, setBig] = useState(true);
  const [total, setTotal] = useState('');
  const [day, setDay] = useState(today);
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [addToStock, setAddToStock] = useState(true);
  const { saving, error, save } = useSave();

  const stocks = item.supply && kind === 'compra';
  const form = item.supply ? '' : chosen.form;
  const quantity = readQuantity(amount, inputUnit(item.unit, big));
  const paid = readPesos(total);
  const unitPrice = quantity && paid ? paid / quantity : null;
  const last = item.supply ? item.current : item.forms.find((candidate) => candidate.form === form)?.price;
  const before = last ? last.total / last.quantity : null;
  const ratio = unitPrice && before ? unitPrice / before : 1;
  const odd = ratio >= ODD_RATIO || ratio <= 1 / ODD_RATIO;
  const ready = unitPrice !== null && day !== '' && (item.supply || chosen.ready);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || saving || !quantity || !paid) return;
    const skipStock = stocks && !addToStock ? { addToStock: false } : {};
    void save(
      () => act({ action: 'precio', itemId: item.id, kind, form, day, quantity, total: paid, supplier, note, ...skipStock }),
      onClose,
    );
  };

  return (
    <form className="block cost-form" onSubmit={submit}>
      <h3>{kind === 'compra' ? 'Anotar compra' : 'Anotar precio'}</h3>
      {!item.supply && chosen.picker}
      <div className="cost-fields">
        <div className="field">
          <label htmlFor="cost-amount">Cantidad</label>
          <div className="inline nowrap">
            <input
              id="cost-amount"
              inputMode={item.unit !== 'u' && big ? 'decimal' : 'numeric'}
              className="num w-sm"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, '').slice(0, 10))}
            />
            {item.unit !== 'u' && <UnitPicker unit={item.unit} big={big} onChange={setBig} />}
          </div>
          {item.unit === 'u' && !item.supply && <span className="hint">Contá solo lo que se pueda usar.</span>}
        </div>
        <div className="field">
          <label htmlFor="cost-total">{kind === 'compra' ? 'Cuánto costó en total' : 'Precio por esa cantidad'}</label>
          <input
            id="cost-total"
            inputMode="decimal"
            className="num w-md"
            value={total}
            onChange={(e) => setTotal(e.target.value.replace(/[^\d.,]/g, '').slice(0, 14))}
          />
        </div>
      </div>
      {amount !== '' && quantity === null && <p className="flag">Revisá la cantidad.</p>}
      {total !== '' && paid === null && <p className="flag">Revisá el precio.</p>}
      {unitPrice !== null && <p className="num">Sale {unitPriceText(unitPrice, item.unit)}.</p>}
      {odd && before !== null && (
        <p className="flag num">
          Ojo: es {Math.round(ratio > 1 ? ratio : 1 / ratio)} veces {ratio > 1 ? 'más' : 'menos'} que la última vez (
          {unitPriceText(before, item.unit)}). ¿Está bien la cantidad?
        </p>
      )}
      <div className="cost-fields">
        <div className="field">
          <label htmlFor="cost-day">Fecha</label>
          <input id="cost-day" type="date" className="w-md" max={today()} value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cost-supplier">Proveedor (opcional)</label>
          <input id="cost-supplier" className="w-md" maxLength={60} value={supplier} onChange={(e) => setSupplier(e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="cost-note">Nota (opcional)</label>
          <input id="cost-note" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      {stocks && (
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={addToStock} onChange={(e) => setAddToStock(e.target.checked)} />
            Sumar al stock
          </label>
          <span className="hint">Sacale la marca si ya lo contaste en Stock.</span>
        </div>
      )}
      <div className="inline">
        <button type="submit" className="btn primary" disabled={!ready || saving}>
          {saving ? 'Guardando…' : kind === 'compra' ? 'Guardar compra' : 'Guardar precio'}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

/** What came and what was left of it, step by step */
function WeighingForm({ item, act, onClose }: ItemFormProps) {
  const chosen = useFormChoice(item);
  const [big, setBig] = useState(false);
  const [values, setValues] = useState<string[]>(() => item.stepLabels.map(() => ''));
  const [extra, setExtra] = useState<{ label: string; value: string }[]>([]);
  const { saving, error, save } = useSave();

  const input = inputUnit(item.unit, big);
  const typed = [...item.stepLabels.map((label, index) => ({ label, value: values[index] ?? '' })), ...extra]
    .filter((step) => step.value !== '')
    .map((step) => ({ label: step.label.trim(), quantity: readQuantity(step.value, input) }));
  const steps = typed.flatMap(({ label, quantity }) => (quantity !== null && label ? [{ label, quantity }] : []));
  const unreadable = typed.some((step) => step.quantity === null);
  const first = values[0] ? steps[0]?.quantity : undefined;
  const last = steps.at(-1)?.quantity;
  const share = first && last && steps.length >= 2 ? last / first : null;
  const ready = share !== null && steps.length === typed.length && chosen.ready;

  const clean = (value: string) => value.replace(/[^\d.,]/g, '').slice(0, 10);
  const mode = big ? 'decimal' : 'numeric';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || saving) return;
    void save(() => act({ action: 'pesada', itemId: item.id, form: chosen.form, day: today(), steps, note: '' }), onClose);
  };

  return (
    <form className="block cost-form" onSubmit={submit}>
      <h3>Pesar</h3>
      {chosen.picker}
      <UnitPicker unit={item.unit} big={big} onChange={setBig} />
      <div className="cost-fields">
        {item.stepLabels.map((label, index) => (
          <div key={label} className="field">
            <label htmlFor={`cost-step-${index}`}>{label}</label>
            <input
              id={`cost-step-${index}`}
              inputMode={mode}
              className="num w-sm"
              value={values[index] ?? ''}
              onChange={(e) => setValues(values.map((value, at) => (at === index ? clean(e.target.value) : value)))}
            />
          </div>
        ))}
        {extra.map((step, index) => (
          <div key={index} className="field">
            <input
              aria-label="Nombre del paso"
              placeholder="Nombre del paso"
              maxLength={40}
              className="w-md"
              autoFocus
              value={step.label}
              onChange={(e) => setExtra(extra.map((other, at) => (at === index ? { ...other, label: e.target.value } : other)))}
            />
            <input
              aria-label={`Peso de ${step.label || 'ese paso'}`}
              inputMode={mode}
              className="num w-md"
              value={step.value}
              onChange={(e) => setExtra(extra.map((other, at) => (at === index ? { ...other, value: clean(e.target.value) } : other)))}
            />
          </div>
        ))}
        {item.stepLabels.length + extra.length < MAX_STEPS && (
          <button type="button" className="btn ghost" onClick={() => setExtra([...extra, { label: '', value: '' }])}>
            Otro paso
          </button>
        )}
      </div>
      {unreadable && <p className="flag">Revisá la cantidad.</p>}
      {share !== null && <p className="num">Se aprovecha el {percent(share)}.</p>}
      <p className="muted">Los recortes que usás en otro plato cuentan como aprovechados.</p>
      <div className="inline">
        <button type="submit" className="btn primary" disabled={!ready || saving}>
          {saving ? 'Guardando…' : 'Guardar pesada'}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

// ─── One ingredient ─────────────────────────────────────────────────────────

function FormsTable({ item }: { item: CostItem }) {
  const priced = item.forms.filter((form) => form.price).length;
  return (
    <table className="cost-table forms">
      <thead>
        <tr>
          <th>Cómo viene</th>
          <th className="amt wide-only">Precio</th>
          <th className="amt wide-only">Se aprovecha</th>
          <th className="amt">Listo para usar</th>
          <th className="wide-only" />
        </tr>
      </thead>
      <tbody>
        {item.forms.map((form, index) => {
          const inUse = form.form === item.current?.form;
          const share = shareText(form);
          const toWeigh = !share && inUse && item.toWeigh;
          const lasts = form.lastsDays !== null && form.lastsDays >= 3 && `Alcanza para ${form.lastsDays} días`;
          const advice =
            priced >= 2 &&
            (index === 0
              ? 'La que más conviene'
              : form.worthBelow !== null && `Conviene si baja de ${unitPriceText(form.worthBelow, item.unit)}`);
          const asked = form.price?.kind === 'precio' && 'consultado';
          const price = form.unitPrice === null ? null : unitPriceText(form.unitPrice, item.unit);
          return (
            <tr key={form.form}>
              <td>
                <span className="name">{formName(form.form)}</span> {inUse && <span className="tag confirmado">en uso</span>}
                {lasts && <span className="detail-line">{lasts}</span>}
              </td>
              <td className="amt wide-only">
                {price ?? <span className="flag">Sin precio</span>}
                {asked && <span className="detail-line">{asked}</span>}
              </td>
              <td className="amt wide-only">{share ?? (toWeigh && <span className="flag">sin pesar</span>)}</td>
              <td className="amt">
                {form.usableCost !== null ? unitPriceText(form.usableCost, item.unit) : <span className="flag mobile-only">Sin precio</span>}
              </td>
              <td className="wide-only advice">{advice}</td>
              <td className="under">
                {price && <span className="detail-line">{[price, asked].filter(Boolean).join(' · ')}</span>}
                {share && <span className="detail-line">Se aprovecha {share}</span>}
                {toWeigh && <span className="detail-line flag">sin pesar</span>}
                {advice && <span className="detail-line">{advice}</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type HistoryProps = Pick<ItemFormProps, 'item' | 'act'>;

function PriceHistory({ item, act }: HistoryProps) {
  const [asking, setAsking] = useState<string | null>(null);
  const perLabel = item.unit === 'u' ? 'Por unidad' : item.unit === 'g' ? 'Por kilo' : 'Por litro';
  return (
    <section className="block">
      <h2>Compras y precios</h2>
      {item.prices.length === 0 ? (
        <p className="muted">Todavía nada.</p>
      ) : (
        <table className="cost-table history">
          <thead>
            <tr>
              <th>Fecha</th>
              <th className="wide-only">Tipo</th>
              {!item.supply && <th className="wide-only">Cómo viene</th>}
              <th className="amt wide-only">Cantidad</th>
              <th className="amt">Total</th>
              <th className="amt wide-only">{perLabel}</th>
              <th className="wide-only">Proveedor</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {item.prices.map((price) => {
              const kind = price.kind === 'compra' ? 'Compra' : 'Precio';
              const quantity = formatQuantity(price.quantity, item.unit);
              const each = priceText(price, item.unit);
              const under = [item.supply ? '' : formName(price.form), quantity, each, price.supplier, price.note];
              return (
                <Fragment key={price.id}>
                  <tr>
                    <td className="num">
                      {formatDay(price.day)} <span className="mobile-only">· {kind}</span>
                    </td>
                    <td className="wide-only">{kind}</td>
                    {!item.supply && <td className="wide-only">{formName(price.form)}</td>}
                    <td className="amt wide-only">{quantity}</td>
                    <td className="amt">{formatPrice(price.total)}</td>
                    <td className="amt wide-only">{each}</td>
                    <td className="wide-only">
                      {price.supplier}
                      {price.note && <span className="detail-line">{price.note}</span>}
                    </td>
                    <td className="actions">
                      <button className="btn sm ghost" aria-pressed={asking === price.id} onClick={() => setAsking(price.id)}>
                        Borrar
                      </button>
                    </td>
                    <td className="under">
                      <span className="detail-line">{under.filter(Boolean).join(' · ')}</span>
                    </td>
                  </tr>
                  {asking === price.id && (
                    <tr>
                      <td colSpan={8} className="full">
                        <Confirm
                          question={price.kind === 'compra' ? '¿Borrar esta compra?' : '¿Borrar este precio?'}
                          detail={
                            item.supply && price.kind === 'compra'
                              ? 'El stock no cambia: si hace falta, ajustalo en Stock.'
                              : undefined
                          }
                          onYes={() => act({ action: 'borrar-precio', id: price.id })}
                          onNo={() => setAsking(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

const weighedText = (weighing: CostWeighing, unit: CostUnit): string =>
  weighing.steps.map((step) => formatQuantity(step.quantity, unit)).join(' → ');

const weighedShare = (weighing: CostWeighing): string => {
  const first = weighing.steps[0]?.quantity;
  const last = weighing.steps.at(-1)?.quantity;
  return first && last ? percent(last / first) : '';
};

function WeighingHistory({ item, act }: HistoryProps) {
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <section className="block">
      <h2>Pesadas</h2>
      {item.weighings.length === 0 ? (
        <p className="muted">Todavía nada.</p>
      ) : (
        <table className="cost-table history">
          <thead>
            <tr>
              <th>Fecha</th>
              <th className="wide-only">Cómo viene</th>
              <th className="wide-only">Pesos</th>
              <th className="amt">Se aprovecha</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {item.weighings.map((weighing) => (
              <Fragment key={weighing.id}>
                <tr>
                  <td className="num">{formatDay(weighing.day)}</td>
                  <td className="wide-only">{formName(weighing.form)}</td>
                  <td className="wide-only num">{weighedText(weighing, item.unit)}</td>
                  <td className="amt">{weighedShare(weighing)}</td>
                  <td className="actions">
                    <button className="btn sm ghost" aria-pressed={asking === weighing.id} onClick={() => setAsking(weighing.id)}>
                      Borrar
                    </button>
                  </td>
                  <td className="under">
                    <span className="detail-line">{formName(weighing.form)}</span>
                    <span className="detail-line num">{weighedText(weighing, item.unit)}</span>
                  </td>
                </tr>
                {asking === weighing.id && (
                  <tr>
                    <td colSpan={5} className="full">
                      <Confirm
                        question="¿Borrar esta pesada?"
                        onYes={() => act({ action: 'borrar-pesada', id: weighing.id })}
                        onNo={() => setAsking(null)}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function RenameForm({ item, act, onClose }: ItemFormProps) {
  const [name, setName] = useState(item.name);
  const { saving, error, save } = useSave();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    void save(() => act({ action: 'insumo', id: item.id, name, unit: item.unit }), onClose);
  };

  return (
    <form className="block cost-form" onSubmit={submit}>
      <div className="field">
        <label htmlFor="cost-rename">Nombre</label>
        <input id="cost-rename" className="cost-other" maxLength={40} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="inline">
        <button type="submit" className="btn primary" disabled={!name.trim() || saving}>
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

type Open = CostPriceKind | 'pesada' | null;

function ItemPage({ item, act, onOpen }: { item: CostItem; act: CostsProps['act']; onOpen: CostTabProps['onOpen'] }) {
  const [open, setOpen] = useState<Open>(null);
  const [heading, setHeading] = useState<'renombrar' | 'borrar' | null>(null);
  const weighable = item.stepLabels.length > 0;
  const toggle = (next: Open) => setOpen(open === next ? null : next);
  const close = () => setOpen(null);

  const remove = async () => {
    const failed = await act({ action: 'borrar-insumo', id: item.id });
    if (!failed) onOpen(null);
    return failed;
  };

  return (
    <div className="cost-item">
      <div className="block-head">
        <button className="btn sm ghost" onClick={() => onOpen(null)}>
          ‹ Insumos
        </button>
        <h2>{item.name}</h2>
        {!item.supply && (
          <div className="end inline">
            <button className="btn sm" aria-pressed={heading === 'renombrar'} onClick={() => setHeading('renombrar')}>
              Renombrar
            </button>
            <button className="btn sm ghost danger-text" aria-pressed={heading === 'borrar'} onClick={() => setHeading('borrar')}>
              Borrar
            </button>
          </div>
        )}
      </div>
      {heading === 'renombrar' && <RenameForm item={item} act={act} onClose={() => setHeading(null)} />}
      {heading === 'borrar' && (
        <div className="block alert">
          <Confirm
            question={`¿Borrar ${item.name}?`}
            detail="Se borran también sus compras y pesadas."
            onYes={remove}
            onNo={() => setHeading(null)}
          />
        </div>
      )}
      {item.weeklyUse !== null && item.weeklyUse > 0 && (
        <p className="num">Por semana usás {weeklyText(item.weeklyUse, item.unit)}, sin contar lo que se descarta.</p>
      )}
      <section className="block">
        {item.forms.length > 0 ? (
          <FormsTable item={item} />
        ) : item.current ? (
          <p className="num">
            <span className="name">{priceText(item.current, item.unit)}</span>
            <span className="detail-line">{priceNote(item.current, item.change)}</span>
          </p>
        ) : (
          <p className="flag">Sin precio</p>
        )}
      </section>
      <div className="inline">
        <button className="btn" aria-pressed={open === 'compra'} onClick={() => toggle('compra')}>
          Anotar compra
        </button>
        <button className="btn" aria-pressed={open === 'precio'} onClick={() => toggle('precio')}>
          Anotar precio
        </button>
        {weighable && (
          <button className="btn" aria-pressed={open === 'pesada'} onClick={() => toggle('pesada')}>
            Pesar
          </button>
        )}
      </div>
      {(open === 'compra' || open === 'precio') && <PriceForm key={open} item={item} kind={open} act={act} onClose={close} />}
      {open === 'pesada' && <WeighingForm item={item} act={act} onClose={close} />}
      <PriceHistory item={item} act={act} />
      {weighable && <WeighingHistory item={item} act={act} />}
    </div>
  );
}

// ─── The list ───────────────────────────────────────────────────────────────

function ItemTable({ items, onOpen }: { items: readonly CostItem[]; onOpen: CostTabProps['onOpen'] }) {
  return (
    <table className="cost-table items">
      <thead>
        <tr>
          <th>Insumo</th>
          <th className="amt wide-only">Última compra</th>
          <th className="amt wide-only">Se aprovecha</th>
          <th className="amt">Listo para usar</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const form = item.forms.find((candidate) => candidate.form === item.current?.form);
          const share = form ? shareText(form) : null;
          const toWeigh = !share && item.toWeigh;
          const price = item.current && priceText(item.current, item.unit);
          const note = item.current && priceNote(item.current, item.change);
          const lastWord = item.name.lastIndexOf(' ') + 1;
          return (
            <tr key={item.id}>
              <td>
                <button className="row-link name" onClick={() => onOpen(item.id)}>
                  {item.name.slice(0, lastWord)}
                  {/* The chevron never goes alone to the next line */}
                  <span className="tail">
                    {item.name.slice(lastWord)} <span aria-hidden="true" className="chevron">›</span>
                  </span>
                </button>
              </td>
              <td className="amt wide-only">
                {price ?? <span className="flag">Sin precio</span>}
                {note && <span className="detail-line">{note}</span>}
              </td>
              <td className="amt wide-only">{share ?? (toWeigh && <span className="flag">sin pesar</span>)}</td>
              <td className="amt">
                {item.usableCost !== null ? (
                  unitPriceText(item.usableCost, item.unit)
                ) : (
                  <span className="flag mobile-only">Sin precio</span>
                )}
              </td>
              {(price || toWeigh) && (
                <td className="under">
                  {price && <span className="detail-line">{`${price} · ${note}`}</span>}
                  {share && <span className="detail-line">Se aprovecha {share}</span>}
                  {toWeigh && <span className="detail-line flag">sin pesar</span>}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function NewItem({ act, onClose }: { act: CostsProps['act']; onClose: () => void }) {
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<CostUnit | null>(null);
  const { saving, error, save } = useSave();
  const ready = name.trim() !== '' && unit !== null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || saving) return;
    void save(() => act({ action: 'insumo', id: null, name, unit }), onClose);
  };

  return (
    <form className="cost-form" onSubmit={submit}>
      <div className="cost-fields">
        <div className="field">
          <label htmlFor="cost-name">Nombre</label>
          <input id="cost-name" className="cost-other" maxLength={40} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <span className="label">Unidad</span>
          <div className="choices" role="group" aria-label="Unidad">
            {UNITS.map((option) => (
              <button key={option.id} type="button" className="choice" aria-pressed={unit === option.id} onClick={() => setUnit(option.id)}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="inline">
        <button type="submit" className="btn primary" disabled={!ready || saving}>
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

export function CostItems({ costs, act, openId, onOpen }: CostTabProps) {
  const [creating, setCreating] = useState(false);
  const item = costs.items.find((candidate) => candidate.id === openId);
  if (item) return <ItemPage key={item.id} item={item} act={act} onOpen={onOpen} />;

  return (
    <div className="cost-item">
      <section className="block">
        <div className="block-head">
          <h2>Comida</h2>
          <button className="btn sm end" aria-pressed={creating} onClick={() => setCreating(!creating)}>
            Nuevo insumo
          </button>
        </div>
        {creating && <NewItem act={act} onClose={() => setCreating(false)} />}
        <ItemTable items={costs.items.filter((candidate) => !candidate.supply)} onOpen={onOpen} />
      </section>
      <section className="block">
        <h2>Empaque y salsas</h2>
        <ItemTable items={costs.items.filter((candidate) => candidate.supply)} onOpen={onOpen} />
      </section>
    </div>
  );
}
