import { useState, type FormEvent } from 'react';

import { formatQuantity, readQuantity, readRecipeQuantity } from '../../../src/lib/costs/quantity';
import type { CostMissing, CostRecipe, CostRecipeGroup, CostRecipeLine, CostUnit, StaffCosts } from '../../../src/types/pedidos';
import { formatPrice } from '../shared/textos';

import { Confirm, MissingLinks, RowName, UNITS, unitPriceText, useSave } from './costForms';
import type { CostsProps, CostTabProps } from './Costs';

/** "Recetas": what goes into each thing, and what that comes to */

/** `openId` of the preparation that doesn't exist yet */
const NEW = 'nueva';

const GROUPS: readonly { id: CostRecipeGroup; label: string }[] = [
  { id: 'preparaciones', label: 'Preparaciones' },
  { id: 'sushiburgers', label: 'Sushiburgers' },
  { id: 'rolls', label: 'Rolls' },
  { id: 'nigiris', label: 'Nigiris' },
  { id: 'salsas', label: 'Salsas' },
];

const money = (value: number): string => formatPrice(Math.round(value));
const unitLabel = (unit: CostUnit): string => (unit === 'u' ? 'u.' : unit);

/** What's typed in a recipe and not saved yet. Name, unit and `makes` are only of preparations */
interface Draft {
  name: string;
  unit: CostUnit;
  makes: string;
  lines: { ref: string; quantity: string }[];
}

const typedLines = (lines: readonly CostRecipeLine[]): Draft['lines'] =>
  lines.map(({ ref, quantity }) => ({ ref, quantity: String(quantity).replace('.', ',') }));

/** The saved lines; without them, the suggested ingredients to fill in */
const draftOf = (recipe: CostRecipe | undefined): Draft => ({
  name: recipe?.name ?? '',
  unit: recipe?.unit ?? 'g',
  makes: recipe?.makes ? String(recipe.makes) : '',
  lines: !recipe ? [] : recipe.lines.length > 0 ? typedLines(recipe.lines) : recipe.suggested.map((ref) => ({ ref, quantity: '' })),
});

interface Ingredient {
  ref: string;
  name: string;
  unit: CostUnit;
  preparation: boolean;
  /** Per g, ml or unit; null = `missing` says what to load */
  unitCost: number | null;
  missing: CostMissing;
}

const ingredientsOf = (costs: StaffCosts): Map<string, Ingredient> => {
  const preparations = costs.recipes
    .filter((recipe) => recipe.group === 'preparaciones')
    .map((recipe): Ingredient => ({
      ref: recipe.id,
      name: recipe.name,
      unit: recipe.unit,
      preparation: true,
      unitCost: recipe.cost !== null && recipe.makes ? recipe.cost / recipe.makes : null,
      missing: recipe.missing[0] ?? { kind: 'receta', ref: recipe.id, name: recipe.name },
    }));
  const items = costs.items
    .filter((item) => !item.supply)
    .map((item): Ingredient => ({
      ref: `item:${item.id}`,
      name: item.name,
      unit: item.unit,
      preparation: false,
      unitCost: item.usableCost,
      missing: { kind: 'precio', ref: `item:${item.id}`, name: item.name },
    }));
  return new Map([...preparations, ...items].map((ingredient) => [ingredient.ref, ingredient]));
};

// ─── The editor ─────────────────────────────────────────────────────────────

interface EditorProps extends Pick<CostsProps, 'costs' | 'act' | 'goTo'> {
  /** Undefined = a new preparation */
  recipe: CostRecipe | undefined;
  /** Undefined = nothing typed since it was saved */
  draft: Draft | undefined;
  /** Undefined forgets what was typed */
  onDraft: (draft: Draft | undefined) => void;
  onOpen: CostTabProps['onOpen'];
}

function Editor({ costs, act, goTo, recipe, draft, onDraft, onOpen }: EditorProps) {
  const [picking, setPicking] = useState<'otro' | 'copiar' | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Set by the first try to save: from then on, what can't be read is marked
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const { saving, error, save } = useSave();

  const preparation = !recipe || recipe.group === 'preparaciones';
  const ingredients = ingredientsOf(costs);
  const initial = draftOf(recipe);
  const current = draft ?? initial;

  const change = (next: Partial<Draft>) => {
    const changed = { ...current, ...next };
    setSaved(false);
    onDraft(JSON.stringify(changed) === JSON.stringify(initial) ? undefined : changed);
  };

  const lines = current.lines.flatMap((line) => {
    const ingredient = ingredients.get(line.ref);
    if (!ingredient) return [];
    const filled = line.quantity.trim() !== '';
    const quantity = filled ? readRecipeQuantity(line.quantity) : null;
    const cost = quantity !== null && ingredient.unitCost !== null ? quantity * ingredient.unitCost : null;
    return [{ ...line, ingredient, filled, value: quantity, cost }];
  });
  const filled = lines.filter((line) => line.filled);
  const unreadable = filled.some((line) => line.value === null);
  const missing = [
    ...new Map(
      filled.filter((line) => line.ingredient.unitCost === null).map(({ ingredient }) => [ingredient.missing.ref, ingredient.missing]),
    ).values(),
  ];
  const total = filled.length > 0 && !unreadable && missing.length === 0 ? filled.reduce((sum, line) => sum + (line.cost ?? 0), 0) : null;

  const makes = readQuantity(current.makes, current.unit);
  const nameProblem = preparation && current.name.trim() === '' && 'Poné el nombre de la preparación.';
  const makesProblem = preparation && makes === null && (current.makes.trim() === '' ? 'Poné cuánto rinde.' : 'Revisá la cantidad.');

  const others = [...ingredients.values()].filter(
    (ingredient) => ingredient.ref !== recipe?.id && !current.lines.some((line) => line.ref === ingredient.ref),
  );
  const copyable = costs.recipes.filter((other) => other.id !== recipe?.id && other.lines.length > 0);

  const add = (ref: string) => {
    change({ lines: [...current.lines, { ref, quantity: '' }] });
    setPicking(null);
  };

  const copy = (source: CostRecipe) => {
    change({ lines: typedLines(source.lines.filter((line) => line.ref !== recipe?.id && ingredients.has(line.ref))) });
    setPicking(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setTried(true);
    setSaved(false);
    if (unreadable || nameProblem || makesProblem) return;
    const sent = filled.flatMap((line) => (line.value === null ? [] : [{ ref: line.ref, quantity: line.value }]));
    void save(
      () =>
        act(
          preparation
            ? { action: 'preparacion', id: recipe?.id ?? null, name: current.name, unit: current.unit, makes: makes ?? 0, lines: sent }
            : { action: 'receta', id: recipe.id, lines: sent },
        ),
      () => {
        onDraft(undefined);
        setTried(false);
        if (recipe) setSaved(true);
        else onOpen(null);
      },
    );
  };

  const remove = async () => {
    if (!recipe) return null;
    const failed = await act({ action: 'borrar-preparacion', id: recipe.id });
    if (!failed) {
      onDraft(undefined);
      onOpen(null);
    }
    return failed;
  };

  const usedIn = recipe?.usedIn ?? [];

  return (
    <div className="cost-item cost-recipe">
      <div className="block-head">
        <button className="btn sm ghost" onClick={() => onOpen(null)}>
          ‹ Recetas
        </button>
        <h2>{recipe?.name ?? 'Nueva preparación'}</h2>
        {preparation && recipe && usedIn.length === 0 && (
          <button className="btn sm ghost danger-text end" aria-pressed={deleting} onClick={() => setDeleting(true)}>
            Borrar
          </button>
        )}
      </div>
      {deleting && recipe && (
        <div className="block alert">
          <Confirm question={`¿Borrar ${recipe.name}?`} onYes={remove} onNo={() => setDeleting(false)} />
        </div>
      )}
      {usedIn.length > 0 && <p className="muted">Se usa en: {usedIn.join(', ')}.</p>}
      <form className="block cost-form" onSubmit={submit} noValidate>
        {preparation && (
          <div className="cost-fields">
            <div className="field">
              <label htmlFor="recipe-name">Nombre</label>
              <input
                id="recipe-name"
                className="cost-other"
                maxLength={40}
                aria-invalid={tried && Boolean(nameProblem)}
                value={current.name}
                onChange={(e) => change({ name: e.target.value })}
              />
              {tried && nameProblem && <span className="flag">{nameProblem}</span>}
            </div>
            <div className="field">
              <span className="label">Unidad</span>
              <div className="choices" role="group" aria-label="Unidad">
                {UNITS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="choice"
                    disabled={usedIn.length > 0}
                    aria-pressed={current.unit === option.id}
                    onClick={() => change({ unit: option.id })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="recipe-makes">Cuánto rinde</label>
              <div className="inline nowrap">
                <input
                  id="recipe-makes"
                  inputMode="numeric"
                  className="num w-sm"
                  aria-invalid={tried && Boolean(makesProblem)}
                  value={current.makes}
                  onChange={(e) => change({ makes: e.target.value.replace(/[^\d.,]/g, '').slice(0, 9) })}
                />
                <span>{unitLabel(current.unit)}</span>
              </div>
              <span className="hint">Pesá o contá lo que sale de una tanda.</span>
              {tried && makesProblem && <span className="flag">{makesProblem}</span>}
            </div>
          </div>
        )}
        <div className="recipe-body">
          {recipe?.makesLabel && <p className="muted">Para {recipe.makesLabel}</p>}
          <p className="muted small">Pesos en crudo: ya limpio o descongelado, antes de empanar.</p>
          {lines.length > 0 && (
            <ul className="recipe-lines">
              {lines.map((line) => {
                const { ingredient } = line;
                const bad = tried && line.filled && line.value === null;
                return (
                  <li key={line.ref}>
                    <span className="name">{ingredient.name}</span>
                    <span className="qty">
                      <input
                        aria-label={`Cantidad de ${ingredient.name}`}
                        aria-invalid={bad}
                        inputMode="decimal"
                        className="num"
                        value={line.quantity}
                        onChange={(e) => {
                          const quantity = e.target.value.replace(/[^\d.,]/g, '').slice(0, 9);
                          change({ lines: current.lines.map((other) => (other.ref === line.ref ? { ...other, quantity } : other)) });
                        }}
                      />
                      <span className="muted">{unitLabel(ingredient.unit)}</span>
                    </span>
                    <span className="cost num">
                      {ingredient.unitCost === null ? (
                        <button type="button" className="row-link flag" onClick={() => goTo(ingredient.missing)}>
                          {ingredient.missing.kind === 'precio' ? 'Falta el precio' : 'Falta la receta'}
                        </button>
                      ) : (
                        line.cost !== null && money(line.cost)
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn sm ghost"
                      onClick={() => change({ lines: current.lines.filter((other) => other.ref !== line.ref) })}
                    >
                      Sacar
                    </button>
                    {bad && <span className="flag bad">Revisá la cantidad.</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {total !== null && (
            <div className="recipe-total">
              <strong>Total</strong>
              <strong className="num">{money(total)}</strong>
              {preparation && makes !== null && <span className="muted num">{unitPriceText(total / makes, current.unit)}</span>}
            </div>
          )}
          {missing.length > 0 && (
            <p className="recipe-missing">
              <MissingLinks missing={missing} goTo={goTo} />
            </p>
          )}
        </div>
        <div className="inline">
          <button type="button" className="btn" aria-pressed={picking === 'otro'} onClick={() => setPicking(picking === 'otro' ? null : 'otro')}>
            Otro ingrediente
          </button>
          {copyable.length > 0 && (
            <button
              type="button"
              className="btn"
              aria-pressed={picking === 'copiar'}
              onClick={() => setPicking(picking === 'copiar' ? null : 'copiar')}
            >
              Copiar de…
            </button>
          )}
        </div>
        {picking === 'otro' && (
          <div className="choices" role="group" aria-label="Otro ingrediente">
            {others.map((ingredient) => (
              <button key={ingredient.ref} type="button" className="choice" onClick={() => add(ingredient.ref)}>
                {ingredient.name}
              </button>
            ))}
          </div>
        )}
        {picking === 'copiar' && (
          <div className="choices" role="group" aria-label="Copiar de">
            {copyable.map((source) => (
              <button key={source.id} type="button" className="choice" onClick={() => copy(source)}>
                {source.name}
                {source.group === 'retiradas' && ' (ya no está en la carta)'}
              </button>
            ))}
          </div>
        )}
        <div className="inline">
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar receta'}
          </button>
          {saved && <strong role="status">Listo, guardada.</strong>}
        </div>
        {tried && unreadable && <p className="flag">Revisá las cantidades marcadas.</p>}
        {error && <p className="error">{error}</p>}
      </form>
    </div>
  );
}

// ─── The list ───────────────────────────────────────────────────────────────

interface TableProps extends Pick<CostsProps, 'goTo'> {
  recipes: readonly CostRecipe[];
  drafts: Readonly<Record<string, Draft>>;
  onOpen: CostTabProps['onOpen'];
}

function RecipeTable({ recipes, drafts, goTo, onOpen }: TableProps) {
  return (
    <table className="cost-table recipes">
      <thead>
        <tr>
          <th>Receta</th>
          <th className="amt">Cuesta</th>
        </tr>
      </thead>
      <tbody>
        {recipes.map((recipe) => {
          const loaded = recipe.lines.length > 0;
          const batch =
            recipe.group === 'preparaciones' && loaded && recipe.cost !== null && recipe.makes
              ? `rinde ${formatQuantity(recipe.makes, recipe.unit)} · ${unitPriceText(recipe.cost / recipe.makes, recipe.unit)}`
              : null;
          return (
            <tr key={recipe.id}>
              <td>
                <RowName name={recipe.name} onClick={() => onOpen(recipe.id)} />
                {drafts[recipe.id] && <span className="tag quiet">Sin guardar</span>}
              </td>
              {loaded && recipe.cost === null ? (
                <td className="missing">
                  <MissingLinks missing={recipe.missing} goTo={goTo} />
                </td>
              ) : (
                <td className={batch ? 'amt wide-only' : 'amt'}>
                  {batch ??
                    (recipe.cost !== null ? (
                      money(recipe.cost)
                    ) : recipe.group === 'salsas' ? (
                      <span className="muted">Se compra llena</span>
                    ) : !recipe.onSale ? (
                      <span className="muted">Todavía no se vende</span>
                    ) : (
                      <span className="flag">Falta cargarla</span>
                    ))}
                </td>
              )}
              {batch && (
                <td className="under">
                  <span className="detail-line">{batch}</span>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function CostRecipes({ costs, act, goTo, openId, onOpen }: CostTabProps) {
  // One per recipe, kept while looking at something else
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const setDraft = (id: string, draft: Draft | undefined) =>
    setDrafts((prev) => {
      const { [id]: _old, ...rest } = prev;
      return draft ? { ...rest, [id]: draft } : rest;
    });

  const recipe = costs.recipes.find((candidate) => candidate.id === openId && candidate.group !== 'retiradas');
  const id = openId === NEW ? NEW : recipe?.id;
  if (id) {
    return (
      <Editor
        key={id}
        costs={costs}
        act={act}
        goTo={goTo}
        recipe={recipe}
        draft={drafts[id]}
        onDraft={(draft) => setDraft(id, draft)}
        onOpen={onOpen}
      />
    );
  }

  return (
    <div className="cost-item">
      {GROUPS.map((group) => (
        <section key={group.id} className="block">
          <div className="block-head">
            <h2>{group.label}</h2>
            {group.id === 'preparaciones' && (
              <div className="end inline">
                {drafts[NEW] && <span className="tag quiet">Sin guardar</span>}
                <button className="btn sm" onClick={() => onOpen(NEW)}>
                  Nueva preparación
                </button>
              </div>
            )}
          </div>
          <RecipeTable
            recipes={costs.recipes.filter((candidate) => candidate.group === group.id)}
            drafts={drafts}
            goTo={goTo}
            onOpen={onOpen}
          />
        </section>
      ))}
    </div>
  );
}
