import { useCallback, useEffect, useRef, useState } from 'react';

import type { CostAction, CostMissing, StaffCosts } from '../../../src/types/pedidos';

import { CostProducts } from './CostProducts';
import { errorOf } from './ui';

/** "Costos" (only the owner): what each product costs to make and what it leaves */

type Tab = 'productos' | 'insumos' | 'recetas';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'productos', label: 'Productos' },
  { id: 'insumos', label: 'Insumos' },
  { id: 'recetas', label: 'Recetas' },
];

export interface CostsProps {
  costs: StaffCosts;
  /** Saves and refreshes everything; resolves to the error to show, or null */
  act: (action: CostAction) => Promise<string | null>;
  /** Opens the ingredient or the recipe where something missing is loaded */
  goTo: (missing: CostMissing) => void;
}

/** What the tabs with a page per item get on top: which one is open (null = the list) */
export interface CostTabProps extends CostsProps {
  openId: string | null;
  onOpen: (id: string | null) => void;
}

function CostItems(_props: CostTabProps) {
  return <h2>Insumos</h2>;
}

function CostRecipes(_props: CostTabProps) {
  return <h2>Recetas</h2>;
}

/** `visible`: reloads each time it's opened */
export function Costs({ visible }: { visible: boolean }) {
  const [tab, setTab] = useState<Tab>('productos');
  const [itemId, setItemId] = useState<string | null>(null);
  const [recipeId, setRecipeId] = useState<string | null>(null);
  const [costs, setCosts] = useState<StaffCosts | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A load that was asked before a save must not overwrite what the save answered
  const version = useRef(0);

  const load = useCallback(async () => {
    const asked = ++version.current;
    const response = await window.ensushi.api('GET', '/api/local/costos');
    if (asked !== version.current) return;
    if (response.status === 200) {
      setCosts(response.data as StaffCosts);
      setError(null);
    } else setError(errorOf(response, 'No se pudo calcular.'));
  }, []);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const act = async (action: CostAction): Promise<string | null> => {
    const response = await window.ensushi.api('POST', '/api/local/costos', action);
    if (response.status !== 200) return errorOf(response, 'No se pudo guardar.');
    version.current++;
    setCosts(response.data as StaffCosts);
    setError(null);
    return null;
  };

  const goTo = (missing: CostMissing) => {
    if (missing.kind === 'precio') {
      setItemId(missing.ref.replace(/^item:/, ''));
      setTab('insumos');
    } else {
      setRecipeId(missing.ref);
      setTab('recetas');
    }
  };

  return (
    <div className="page costs">
      <div className="page-head">
        <div>
          <h1>Costos</h1>
          <p className="muted">Lo que cuesta cada producto y lo que te deja, antes de sueldos, alquiler y servicios.</p>
        </div>
        <div className="end seg" role="tablist" aria-label="Secciones">
          {TABS.map((option) => (
            <button key={option.id} role="tab" aria-selected={tab === option.id} aria-pressed={tab === option.id} onClick={() => setTab(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {!costs ? (
        <p className={error ? 'error' : 'muted'}>{error ?? 'Calculando…'}</p>
      ) : (
        <>
          {error && <p className="error">{error}</p>}
          {/* The three stay mounted: what's being typed isn't lost when changing tabs */}
          <div hidden={tab !== 'productos'}>
            <CostProducts
              costs={costs}
              act={act}
              goTo={goTo}
              onPrices={() => {
                setItemId(null);
                setTab('insumos');
              }}
              onRecipes={() => {
                setRecipeId(null);
                setTab('recetas');
              }}
            />
          </div>
          <div hidden={tab !== 'insumos'}>
            <CostItems costs={costs} act={act} goTo={goTo} openId={itemId} onOpen={setItemId} />
          </div>
          <div hidden={tab !== 'recetas'}>
            <CostRecipes costs={costs} act={act} goTo={goTo} openId={recipeId} onOpen={setRecipeId} />
          </div>
        </>
      )}
    </div>
  );
}
