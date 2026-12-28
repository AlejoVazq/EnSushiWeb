import { useState, type FormEvent } from 'react';

import type { StaffOrder } from '../../../src/types/pedidos';

import { errorOf } from './ui';

interface DeleteOrderProps {
  order: StaffOrder;
  onDeleted: (orderId: string) => void;
}

/** "Eliminar pedido" (admin only): for a test or a duplicate. Gone for good, after confirming */
export function DeleteOrder({ order, onDeleted }: DeleteOrderProps) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setAsking(false);
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await window.ensushi.api('DELETE', `/api/local/pedidos/${order.id}`, {});
    setBusy(false);
    if (response.status === 200) onDeleted(order.id);
    else setError(errorOf(response, 'No se pudo eliminar.'));
  };

  if (!asking) {
    return (
      <div className="delete-order">
        <button className="btn sm ghost danger-text" onClick={() => setAsking(true)}>
          Eliminar pedido
        </button>
      </div>
    );
  }

  return (
    <form className="delete-order asking" onSubmit={submit}>
      <p>
        <strong>¿Eliminar el pedido #{order.number}?</strong> Se borra para siempre: deja de contar en Ventas, en Caja y en el
        historial del cliente. No se le avisa al cliente.
      </p>
      <div className="inline">
        <button type="submit" className="btn sm danger" disabled={busy}>
          {busy ? 'Eliminando…' : 'Sí, eliminar'}
        </button>
        <button type="button" className="btn sm" onClick={close}>
          No
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
    </form>
  );
}
