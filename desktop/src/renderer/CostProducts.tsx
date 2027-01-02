import { Fragment, useState } from 'react';

import type { CostProduct, StaffCosts } from '../../../src/types/pedidos';
import { formatPrice, sectionLabel } from '../shared/textos';

import type { CostsProps } from './Costs';

/** How many missing things a product lists before "y N más" */
const MISSING_SHOWN = 3;

const money = (value: number | null): string => (value === null ? '—' : formatPrice(Math.round(value)));

/** "Salmón, Palta y Langostinos" */
const listed = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;

/** The cost goal, editable in place */
function Goal({ costs, act }: Pick<CostsProps, 'costs' | 'act'>) {
  // Null = showing the saved one
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = draft ?? String(costs.goal);
  const changed = draft !== null && draft !== String(costs.goal);

  const save = async () => {
    if (!changed || saving || Number(value) === 0) return;
    setSaving(true);
    setError(null);
    const failed = await act({ action: 'meta', goal: Number(value) });
    setSaving(false);
    if (failed) setError(failed);
    else setDraft(null);
  };

  return (
    <div className="cost-goal">
      La meta: insumos y empaque hasta el{' '}
      <input
        aria-label="Meta en % del precio"
        inputMode="numeric"
        className="num prep-count"
        value={value}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 2))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save();
        }}
      />{' '}
      % del precio.{' '}
      {changed && (
        <button className="btn sm primary" disabled={saving || Number(value) === 0} onClick={() => void save()}>
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
      )}
      {error && <span className="error small">{error}</span>}
    </div>
  );
}

interface TableProps {
  products: readonly CostProduct[];
  costs: StaffCosts;
  goTo: CostsProps['goTo'];
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
}

function ProductTable({ products, costs, goTo, open, onToggle }: TableProps) {
  return (
    <table className="cost-table">
      <thead>
        <tr>
          <th>Producto</th>
          <th className="amt wide-only">Cuesta</th>
          <th className="amt wide-only">Precio</th>
          <th className="amt">Te deja</th>
          <th className="amt">Del precio</th>
          <th className="amt wide-only">Vendidas en {costs.days} días</th>
        </tr>
      </thead>
      <tbody>
        {products.map((product) => {
          const expanded = open.has(product.id);
          const lastWord = product.name.lastIndexOf(' ') + 1;
          const priced = product.cost !== null;
          const estimate = product.unweighed.length > 0 && `Estimado: falta pesar ${listed(product.unweighed)}`;
          const under = priced && `Cuesta ${money(product.cost)} de ${money(product.price)} · ${product.sold} ${product.sold === 1 ? 'vendida' : 'vendidas'}`;
          return (
            <Fragment key={product.id}>
              <tr>
                <td>
                  <button className="row-link name" aria-expanded={expanded} onClick={() => onToggle(product.id)}>
                    {product.name.slice(0, lastWord)}
                    {/* The chevron never goes alone to the next line */}
                    <span className="tail">
                      {product.name.slice(lastWord)} <span aria-hidden="true" className="chevron">›</span>
                    </span>
                  </button>
                  {estimate && <span className="detail-line wide-only">{estimate}</span>}
                </td>
                {priced ? (
                  <>
                    <td className="amt wide-only">{money(product.cost)}</td>
                    <td className="amt wide-only">{money(product.price)}</td>
                    <td className={(product.margin ?? 0) < 0 ? 'amt flag' : 'amt'}>
                      {(product.margin ?? 0) < 0 ? `Perdés ${money(-(product.margin ?? 0))}` : money(product.margin)}
                    </td>
                    <td className={(product.share ?? 0) > costs.goal ? 'amt flag' : 'amt'}>{product.share} %</td>
                    <td className="amt wide-only">{product.sold}</td>
                  </>
                ) : (
                  <td colSpan={5} className="missing">
                    Falta:{' '}
                    {product.missing.slice(0, MISSING_SHOWN).map((missing, index) => (
                      <Fragment key={`${missing.kind}-${missing.ref}`}>
                        {/* The separator stays with the link before it, not at the start of a line */}
                        <span className="item">
                          <button className="row-link" onClick={() => goTo(missing)}>
                            {missing.kind === 'precio' ? 'precio' : 'receta'} de {missing.name}
                          </button>
                          {(index < MISSING_SHOWN - 1 ? index < product.missing.length - 1 : product.missing.length > MISSING_SHOWN) && ' ·'}
                        </span>{' '}
                      </Fragment>
                    ))}
                    {product.missing.length > MISSING_SHOWN && `y ${product.missing.length - MISSING_SHOWN} más`}
                  </td>
                )}
                {(estimate || under) && (
                  <td className="under">
                    {estimate && <span className="detail-line">{estimate}</span>}
                    {under && <span className="detail-line">{under}</span>}
                  </td>
                )}
              </tr>
              {expanded && (
                <tr className="breakdown">
                  <td colSpan={6}>
                    <ul>
                      {product.parts.map((part, index) => (
                        <li key={index}>
                          <span>{part.name}</span>
                          <span className="muted">{part.detail}</span>
                          <span className="num">{money(part.cost)}</span>
                        </li>
                      ))}
                    </ul>
                    {priced && (
                      <p className="num">
                        Insumos {money(product.food)} + empaque {money(product.packaging)} = <strong>{money(product.cost)}</strong>
                      </p>
                    )}
                    {product.goalPrice !== null && (
                      <p className="num">
                        Para llegar al {costs.goal} % tendría que salir {money(product.goalPrice)}.
                      </p>
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

interface ProductsProps extends CostsProps {
  onPrices: () => void;
  onRecipes: () => void;
}

export function CostProducts({ costs, act, goTo, onPrices, onRecipes }: ProductsProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const onToggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const onSale = costs.products.filter((product) => product.onSale);
  const notYet = costs.products.filter((product) => !product.onSale);
  const priced = onSale.filter((product) => product.cost !== null).length;
  const sections = [...new Set(onSale.map((product) => product.section))];
  const table = { costs, goTo, open, onToggle };

  return (
    <div className="cost-products">
      <Goal costs={costs} act={act} />
      {priced > 0 && priced < onSale.length && (
        <p className="muted">
          Con costo: {priced} de {onSale.length} productos. En los demás, tocá lo que falta para cargarlo.
        </p>
      )}
      {priced === 0 && onSale.length > 0 && (
        <section className="block alert">
          <h2>Para empezar</h2>
          <ol className="prep-advice">
            <li>Cargá lo que pagaste por cada insumo.</li>
            <li>Cargá las recetas.</li>
            <li>Cuando puedas, pesá el salmón y los langostinos: hasta entonces, sus costos son una estimación.</li>
          </ol>
          <div className="inline">
            <button className="btn primary" onClick={onPrices}>
              Cargar precios
            </button>
            <button className="btn" onClick={onRecipes}>
              Cargar recetas
            </button>
          </div>
        </section>
      )}
      {!costs.combosSaved && (
        <p className="prep-note">
          Cada combo está repartido en partes iguales entre sus rolls. Cargá cuántas piezas trae de cada uno en Adelantar → Combos.
        </p>
      )}
      {sections.map((section) => (
        <section key={section} className="block">
          <h2>{sectionLabel(section)}</h2>
          <ProductTable {...table} products={onSale.filter((product) => product.section === section)} />
        </section>
      ))}
      {notYet.length > 0 && (
        <details className="block">
          <summary>Todavía no a la venta ({notYet.length})</summary>
          <ProductTable {...table} products={notYet} />
        </details>
      )}
      {costs.unmatched > 0 && (
        <p className="muted small">
          {costs.unmatched === 1
            ? `1 unidad vendida en estos ${costs.days} días no se cuenta: está escrita a mano o es de un tamaño que ya no se vende.`
            : `${costs.unmatched} unidades vendidas en estos ${costs.days} días no se cuentan: están escritas a mano o son de un tamaño que ya no se vende.`}
        </p>
      )}
    </div>
  );
}
