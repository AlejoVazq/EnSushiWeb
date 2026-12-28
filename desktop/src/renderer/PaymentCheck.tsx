import { useState } from 'react';

import type { StaffOrder, StaffOrderAction } from '../../../src/types/pedidos';
import { formatPrice, formatTime, PAYMENT_LABELS } from '../shared/textos';

const errorOf = (data: unknown): string =>
  typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : 'No se pudo guardar.';

/** What the button says for each kind of payment */
export const verifyLabel = (order: StaffOrder): string =>
  order.paymentMethod === 'transfer' ? 'Llegó la transferencia' : order.paymentMethod === 'mixed' ? 'Pago completo' : 'Cobrado';

/** A mixed payment can't be checked until its cash part is loaded */
const needsSplit = (order: StaffOrder): boolean => order.paymentMethod === 'mixed' && order.cashAmount === null;

/** "Verificado por tomas a las 21:40" */
export const verifiedText = (order: StaffOrder): string =>
  order.paymentVerifiedAt
    ? `Verificado${order.paymentVerifiedBy ? ` por ${order.paymentVerifiedBy}` : ''} a las ${formatTime(order.paymentVerifiedAt)}`
    : 'Sin verificar';

/** Checks (or unchecks) the payment on the server; the updated order, or the error */
function usePaymentCheck(order: StaffOrder, onSaved: (order: StaffOrder) => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async () => {
    setSaving(true);
    setError(null);
    const action: StaffOrderAction = { action: order.paymentVerifiedAt ? 'pago-sin-verificar' : 'pago-verificado' };
    const response = await window.ensushi.api('PATCH', `/api/local/pedidos/${order.id}`, action);
    setSaving(false);
    if (response.status === 200) onSaved(response.data as StaffOrder);
    else setError(errorOf(response.data));
  };
  return { saving, error, toggle };
}

interface PaymentProps {
  order: StaffOrder;
  onSaved: (order: StaffOrder) => void;
}

/** The order's "Pago" block: whether someone checked the money came in, who and when */
export function PaymentBlock({ order, onSaved }: PaymentProps) {
  const { saving, error, toggle } = usePaymentCheck(order, onSaved);
  const verified = order.paymentVerifiedAt !== null;
  const cashDelivery = order.deliveryMethod === 'delivery' && order.paymentMethod === 'cash';
  return (
    <div className="block">
      <div className="block-head">
        <h3>Pago</h3>
        {verified ? <span className="tag confirmado">{verifiedText(order)}</span> : <span className="flag small">Sin verificar</span>}
        <span className="end muted small num">
          {PAYMENT_LABELS[order.paymentMethod]} · {formatPrice(order.total)}
        </span>
      </div>
      {!verified && cashDelivery && (
        <p className="muted small">Se verifica solo cuando el delivery entrega la plata (abajo o en Caja).</p>
      )}
      {!verified && needsSplit(order) && <p className="muted small">Primero cargá cuánto fue en efectivo.</p>}
      <div className="inline">
        {verified ? (
          <button className="btn sm" disabled={saving} onClick={() => void toggle()}>
            Deshacer
          </button>
        ) : (
          <button className="btn primary" disabled={saving || needsSplit(order)} onClick={() => void toggle()}>
            {saving ? 'Guardando…' : verifyLabel(order)}
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** One row of Caja's "Pagos sin verificar" */
function UnverifiedRow({ order, onSaved }: PaymentProps) {
  const { saving, error, toggle } = usePaymentCheck(order, onSaved);
  return (
    <tr>
      <td className="num" style={{ fontFamily: 'var(--display)', fontWeight: 700, width: 56 }}>
        #{order.number}
      </td>
      <td>
        <span className="name">{order.customerName}</span>
        <span className="detail-line">
          {PAYMENT_LABELS[order.paymentMethod]} · {order.deliveryMethod === 'delivery' ? 'Envío' : 'Retiro'}
          {order.deliveryMethod === 'delivery' && order.driver ? ` · ${order.driver}` : ''}
        </span>
      </td>
      <td className="amt">{formatPrice(order.total)}</td>
      <td className="actions">
        {error && <span className="error small">{error} </span>}
        {needsSplit(order) ? (
          <span className="muted small">Falta cargar el cobro mixto</span>
        ) : (
          <button className="btn sm primary" disabled={saving} onClick={() => void toggle()}>
            {saving ? 'Guardando…' : verifyLabel(order)}
          </button>
        )}
      </td>
    </tr>
  );
}

/** Caja's list of confirmed orders whose payment nobody checked yet */
export function UnverifiedPayments({ orders, onSaved }: { orders: readonly StaffOrder[]; onSaved: (order: StaffOrder) => void }) {
  const unverified = orders.filter((order) => order.status === 'confirmado' && !order.paymentVerifiedAt);
  return (
    <section className={unverified.length > 0 ? 'block alert' : 'block'}>
      <div className="block-head">
        <h2>Pagos sin verificar</h2>
        {unverified.length === 0 ? (
          <span className="tag confirmado">Todo verificado</span>
        ) : (
          <span className="flag small">{unverified.length === 1 ? '1 pago' : `${unverified.length} pagos`}</span>
        )}
        <span className="end muted small">El efectivo de los envíos se verifica solo cuando el delivery lo entrega.</span>
      </div>
      {unverified.length > 0 && (
        <table>
          <tbody>
            {unverified.map((order) => (
              <UnverifiedRow key={`${order.id}:${order.cashAmount ?? ''}`} order={order} onSaved={onSaved} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
