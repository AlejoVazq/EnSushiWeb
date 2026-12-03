import { useEffect, useState, type FormEvent } from 'react';

import type { StaffOrder } from '../../../src/types/pedidos';

import { errorOf } from './ui';

interface DeleteOrderProps {
  order: StaffOrder;
  onDeleted: (orderId: string) => void;
}

/**
 * "Eliminar pedido": for a test or a duplicate. Gone for good, behind the Ventas PIN (or a plain confirmation when the
 * server has none); the server checks the PIN again.
 */
export function DeleteOrder({ order, onDeleted }: DeleteOrderProps) {
  const [asking, setAsking] = useState(false);
  // null until the server says whether there's a PIN
  const [pinRequired, setPinRequired] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!asking) return;
    let stale = false;
    void window.ensushi.api('GET', '/api/local/ventas/pin').then((response) => {
      if (stale) return;
      const data = response.data;
      setPinRequired(!(response.status === 200 && typeof data === 'object' && data !== null && 'required' in data && data.required === false));
    });
    return () => {
      stale = true;
    };
  }, [asking]);

  const close = () => {
    setAsking(false);
    setPin('');
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await window.ensushi.api('DELETE', `/api/local/pedidos/${order.id}`, { pin });
    setBusy(false);
    if (response.status === 200) onDeleted(order.id);
    else {
      setError(errorOf(response, 'No se pudo eliminar.'));
      setPin('');
    }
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
        {pinRequired && (
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            aria-label="PIN de Ventas"
            placeholder="PIN de Ventas"
            maxLength={8}
            className="num w-md"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            autoFocus
          />
        )}
        <button type="submit" className="btn sm danger" disabled={busy || pinRequired === null || (pinRequired && pin.length < 4)}>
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
