import { useEffect, useState } from 'react';

import { SUPPLIES, type PackagingLine, type StaffOrder } from '../../../src/types/pedidos';
import { formatTime, orderPackaging, packagingText } from '../shared/textos';

import { Icon } from './ui';

/** Minutes from now to "21:40" (negative when it's past), around midnight too */
export const minutesUntil = (eta: string, now: Date): number => {
  const [hours = 0, minutes = 0] = eta.split(':').map(Number);
  let diff = hours * 60 + minutes - (now.getHours() * 60 + now.getMinutes());
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
};

const describeUntil = (diff: number): string => {
  if (diff < 0) return `atrasado ${-diff} min`;
  if (diff === 0) return 'ahora';
  return `en ${diff} min`;
};

/** Fixes what an order that already left took from the stock (a bag more, a sauce less) */
function PackagingEditor({ order, onSave, onCancel }: { order: StaffOrder; onSave: (lines: PackagingLine[]) => void; onCancel: () => void }) {
  const start = orderPackaging(order) ?? [];
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(SUPPLIES.map((supply) => [supply.id, String(start.find((line) => line.supply === supply.id)?.quantity ?? 0)])),
  );
  return (
    <div className="block" style={{ gridColumn: '1 / -1' }}>
      <div className="block-head">
        <h3>Empaque del #{order.number}</h3>
        <span className="muted small">Lo que salió de verdad: el stock se corrige con la diferencia.</span>
      </div>
      <div className="inline" style={{ gap: 12 }}>
        {SUPPLIES.map((supply) => (
          <label key={supply.id} className="field" style={{ width: 120 }}>
            <span className="small">{supply.short}</span>
            <input
              inputMode="numeric"
              className="num"
              value={counts[supply.id] ?? '0'}
              onChange={(e) => setCounts((prev) => ({ ...prev, [supply.id]: e.target.value.replace(/\D/g, '').slice(0, 3) }))}
            />
          </label>
        ))}
      </div>
      <div className="inline">
        <button
          className="btn primary"
          onClick={() =>
            onSave(
              SUPPLIES.flatMap((supply) => {
                const quantity = Number(counts[supply.id] || 0);
                return quantity > 0 ? [{ supply: supply.id, quantity }] : [];
              }),
            )
          }
        >
          Guardar empaque
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

interface KitchenProps {
  orders: StaffOrder[];
  /** "Salió" (delivery) / "Listo" (pickup: it also tells the customer); saved on the server */
  onGone: (order: StaffOrder) => Promise<string | null>;
  onBack: (order: StaffOrder) => Promise<string | null>;
  /** Fixes the packaging an order took from the stock */
  onPacked: (order: StaffOrder, lines: PackagingLine[]) => Promise<string | null>;
  onOpen: (id: string) => void;
}

/** Confirmed orders by the time they go out, with how long is left; "Salió" / "Listo" takes them off the board */
export function Kitchen({ orders, onGone, onBack, onPacked, onOpen }: KitchenProps) {
  const [now, setNow] = useState(() => new Date());
  const [showGone, setShowGone] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const run = async (order: StaffOrder, action: (order: StaffOrder) => Promise<string | null>) => {
    setBusyId(order.id);
    setActionError(await action(order));
    setBusyId(null);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const confirmed = orders.filter((order) => order.status === 'confirmado' && order.eta);
  const byTime = (a: StaffOrder, b: StaffOrder) => minutesUntil(a.eta ?? '', now) - minutesUntil(b.eta ?? '', now);
  const pending = confirmed.filter((order) => !order.outAt).sort(byTime);
  const done = confirmed.filter((order) => order.outAt).sort(byTime);

  const row = (order: StaffOrder, isGone: boolean) => {
    const diff = minutesUntil(order.eta ?? '', now);
    const late = !isGone && diff < 0;
    const goneAt = order.outAt;
    const pickup = order.deliveryMethod === 'pickup';
    return (
      <div key={order.id} className={`krow${late ? ' late' : ''}${isGone ? ' gone' : ''}`}>
        <div className="t">
          {order.eta}
          <small className="num">{order.deliveredAt ? `entregado ${formatTime(order.deliveredAt)}` : isGone && goneAt ? `${pickup ? 'listo' : 'salió'} ${formatTime(goneAt)}` : describeUntil(diff)}</small>
        </div>
        <div className="items">
          {order.lines.map((line, index) => (
            <span key={index}>
              {line.quantity}× {line.name}
              {line.detail && <small> · {line.detail}</small>}
            </span>
          ))}
          {order.notes && (
            <span className="k-note">
              <Icon name="note" size="sm" />
              {order.notes}
            </span>
          )}
          {(() => {
            const packaging = orderPackaging(order);
            return packaging && packaging.length > 0 ? (
              <small className="muted">
                Empaque: {packagingText(packaging)}
                {isGone && (
                  <>
                    {' · '}
                    <button className="row-link small" onClick={() => setEditingId(editingId === order.id ? null : order.id)}>
                      Corregir
                    </button>
                  </>
                )}
              </small>
            ) : null;
          })()}
        </div>
        <button className="who" onClick={() => onOpen(order.id)} title="Ver el pedido">
          <b className="num">
            #{order.number} {order.customerName}
          </b>
          <span>
            <Icon name={order.deliveryMethod === 'delivery' ? 'bike' : 'bag'} size="xs" />
            {order.deliveryMethod === 'delivery' ? `Envío · ${order.address ?? ''}` : 'Retiro en el local'}
          </span>
        </button>
        {isGone ? (
          <button className="btn" disabled={busyId === order.id} onClick={() => void run(order, onBack)}>
            <Icon name="undo" size="sm" />
            Volver
          </button>
        ) : (
          <button
            className="btn"
            disabled={busyId === order.id}
            title={pickup ? 'Le avisa al cliente por WhatsApp que ya puede pasar' : undefined}
            onClick={() => void run(order, onGone)}
          >
            <Icon name="check" size="sm" />
            {pickup ? 'Listo' : 'Salió'}
          </button>
        )}
        {editingId === order.id && (
          <PackagingEditor
            order={order}
            onCancel={() => setEditingId(null)}
            onSave={(lines) => {
              setEditingId(null);
              void run(order, (target) => onPacked(target, lines));
            }}
          />
        )}
      </div>
    );
  };

  return (
    <div className="page" style={{ maxWidth: 'none' }}>
      <div className="k-head">
        <h1>En cocina</h1>
        <p className="muted">
          {pending.length === 0 ? 'Nada por salir.' : pending.length === 1 ? '1 pedido por salir' : `${pending.length} pedidos por salir`}
        </p>
        <span className="clock" aria-label="Hora">
          {formatTime(now)}
        </span>
      </div>

      {actionError && (
        <p className="error" role="alert">
          {actionError}
        </p>
      )}

      {pending.length > 0 ? (
        <div className="k-list">{pending.map((order) => row(order, false))}</div>
      ) : (
        <p className="muted">Los pedidos aparecen acá cuando los confirmás, ordenados por la hora en que salen.</p>
      )}

      {done.length > 0 && (
        <div className="inline">
          <span className="muted small">
            {done.length === 1 ? 'Ya salió o está listo 1' : `Ya salieron o están listos ${done.length}`}
          </span>
          <button className="btn sm" onClick={() => setShowGone((value) => !value)}>
            {showGone ? 'Ocultar' : 'Ver'}
          </button>
        </div>
      )}
      {showGone && done.length > 0 && <div className="k-list">{done.map((order) => row(order, true))}</div>}
    </div>
  );
}
