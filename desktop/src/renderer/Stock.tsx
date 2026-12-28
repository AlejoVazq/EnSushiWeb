import { useCallback, useEffect, useState } from 'react';

import { SUPPLIES, type StaffStock, type StaffSupply, type StockAlertInput, type StockInput } from '../../../src/types/pedidos';
import { formatTime } from '../shared/textos';
import { formatDay, shopDay } from '../shared/ventas';

import { errorOf } from './ui';

const REASON_LABELS = { pedido: 'Pedido', compra: 'Compra', ajuste: 'Ajuste' } as const;

const supplyName = (id: string): string => SUPPLIES.find((supply) => supply.id === id)?.name ?? id;

const digits = (value: string) => value.replace(/\D/g, '').slice(0, 6);

/** One supply: what's left, its alert, and loading a purchase or fixing it after counting */
function SupplyRow({ supply, onSaved }: { supply: StaffSupply; onSaved: (stock: StaffStock) => void }) {
  const [mode, setMode] = useState<'compra' | 'ajuste' | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [alert, setAlert] = useState(String(supply.minAlert));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (method: 'POST' | 'PATCH', body: StockInput | StockAlertInput) => {
    setSaving(true);
    setError(null);
    const response = await window.ensushi.api(method, '/api/local/stock', body);
    setSaving(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo guardar.'));
      return;
    }
    setMode(null);
    setAmount('');
    setNote('');
    onSaved(response.data as StaffStock);
  };

  const submit = () => {
    if (amount === '' || saving) return;
    if (mode === 'compra') void send('POST', { supply: supply.id, kind: 'compra', quantity: Number(amount), note });
    if (mode === 'ajuste') void send('POST', { supply: supply.id, kind: 'ajuste', count: Number(amount), note });
  };

  return (
    <>
      <tr>
        <td className="name">{supply.name}</td>
        <td className={supply.low ? 'amt flag num' : 'amt num'} style={{ fontSize: 18 }}>
          {supply.quantity}
          {supply.low && <span className="detail-line">Quedan pocos</span>}
        </td>
        <td>
          <span className="inline" style={{ gap: 6 }}>
            <input
              aria-label={`Avisar cuando queden (${supply.name})`}
              inputMode="numeric"
              className="num"
              style={{ width: 80 }}
              value={alert}
              onChange={(e) => setAlert(digits(e.target.value))}
            />
            {alert !== String(supply.minAlert) && alert !== '' && (
              <button className="btn sm" disabled={saving} onClick={() => void send('PATCH', { supply: supply.id, minAlert: Number(alert) })}>
                Guardar
              </button>
            )}
          </span>
        </td>
        <td className="actions">
          <button className="btn sm" aria-pressed={mode === 'compra'} onClick={() => setMode(mode === 'compra' ? null : 'compra')}>
            Cargar compra
          </button>{' '}
          <button className="btn sm ghost" aria-pressed={mode === 'ajuste'} onClick={() => setMode(mode === 'ajuste' ? null : 'ajuste')}>
            Ajustar
          </button>
        </td>
      </tr>
      {mode && (
        <tr>
          <td colSpan={4}>
            <div className="inline" style={{ gap: 12, alignItems: 'flex-end' }}>
              <div className="field">
                <label htmlFor={`amount-${supply.id}`}>{mode === 'compra' ? 'Cuántos entraron' : 'Cuántos hay ahora (contados)'}</label>
                <input
                  id={`amount-${supply.id}`}
                  inputMode="numeric"
                  className="w-sm num"
                  value={amount}
                  autoFocus
                  onChange={(e) => setAmount(digits(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submit();
                  }}
                />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor={`note-${supply.id}`}>{mode === 'compra' ? 'Nota (opcional)' : 'Motivo'}</label>
                <input
                  id={`note-${supply.id}`}
                  maxLength={120}
                  placeholder={mode === 'compra' ? 'ej. proveedor' : 'ej. se rompió una bolsa, conteo'}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submit();
                  }}
                />
              </div>
              <button className="btn primary" disabled={amount === '' || saving || (mode === 'ajuste' && !note.trim())} onClick={submit}>
                {saving ? 'Guardando…' : mode === 'compra' ? 'Sumar' : 'Ajustar'}
              </button>
              <button className="btn ghost" onClick={() => setMode(null)}>
                Cancelar
              </button>
            </div>
          </td>
        </tr>
      )}
      {error && (
        <tr>
          <td colSpan={4} className="error">
            {error}
          </td>
        </tr>
      )}
    </>
  );
}

/** The packaging stock (admin only): what's left of each supply, alerts, purchases, fixes and the last moves */
export function Stock({ onLow }: { onLow: (count: number) => void }) {
  const [stock, setStock] = useState<StaffStock | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback(
    (next: StaffStock) => {
      setStock(next);
      onLow(next.supplies.filter((supply) => supply.low).length);
    },
    [onLow],
  );

  useEffect(() => {
    void window.ensushi.api('GET', '/api/local/stock').then((response) => {
      if (response.status === 200) show(response.data as StaffStock);
      else setError(errorOf(response, 'No se pudo cargar el stock.'));
    });
  }, [show]);

  const low = stock?.supplies.filter((supply) => supply.low) ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Stock</h1>
          <p className="muted">Cajas, bolsas, salsas y palitos. Cada pedido descuenta su empaque cuando sale de cocina.</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!stock && !error && <p className="muted">Cargando…</p>}
      {low.length > 0 && (
        <p className="error" role="alert">
          Quedan pocos: {low.map((supply) => `${supply.name} (${supply.quantity})`).join(', ')}.
        </p>
      )}
      {stock && (
        <>
          <section className="block">
            <table>
              <thead>
                <tr>
                  <th>Insumo</th>
                  <th className="amt">Hay</th>
                  <th>Avisar cuando queden</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {stock.supplies.map((supply) => (
                  <SupplyRow key={`${supply.id}:${supply.quantity}:${supply.minAlert}`} supply={supply} onSaved={show} />
                ))}
              </tbody>
            </table>
          </section>

          <section className="block">
            <div className="block-head">
              <h2>Últimos movimientos</h2>
            </div>
            {stock.moves.length === 0 ? (
              <p className="muted">Todavía nada.</p>
            ) : (
              <table>
                <tbody>
                  {stock.moves.map((entry) => (
                    <tr key={entry.id}>
                      <td className="num muted">
                        {formatDay(shopDay(entry.createdAt)).slice(0, 5)} {formatTime(entry.createdAt)}
                      </td>
                      <td className="name">{supplyName(entry.supply)}</td>
                      <td className="amt num">{entry.delta > 0 ? `+${entry.delta}` : `−${-entry.delta}`}</td>
                      <td>
                        {REASON_LABELS[entry.reason]}
                        {entry.orderNumber !== null && ` #${entry.orderNumber}`}
                        {entry.note && <span className="detail-line">{entry.note}</span>}
                      </td>
                      <td className="muted small">{entry.staff ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
