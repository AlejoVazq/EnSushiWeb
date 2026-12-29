import { useState, type ReactNode } from 'react';

import type { AddressRename, PlaceAction, StaffOrder, StaffPlace } from '../../../src/types/pedidos';
import { addressCheckMessage } from '../shared/textos';

import { errorOf } from './ui';

const STATUS_TEXT: Record<StaffPlace['status'], string> = {
  aproximada: 'Aproximada',
  confirmada: 'Confirmada',
  'no-encontrada': 'El mapa no la encontró',
  'sin-buscar': 'Buscando en el mapa…',
};

/**
 * A delivery's "Ubicación": where OpenStreetMap put the address, Google Maps to check it, the exact spot pasted from
 * there to confirm it, and (optional) a WhatsApp asking the customer whether it's there
 */
export function PlaceBlock({ order, onUpdated }: { order: StaffOrder; onUpdated: (order: StaffOrder) => void }) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const place = order.place;
  if (!place || !order.address) return null;

  const send = async (action: PlaceAction) => {
    setBusy(true);
    setError(null);
    const response = await window.ensushi.api('POST', '/api/local/lugares', action);
    setBusy(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo guardar.'));
      return;
    }
    setInput('');
    onUpdated({ ...order, place: response.data as StaffPlace });
  };

  const confirmed = place.status === 'confirmada';
  const hasPoint = place.lat !== null && place.lng !== null;
  const address = order.address;

  return (
    <div className={confirmed ? 'block' : 'block alert'}>
      <div className="block-head">
        <h3>Ubicación</h3>
        {confirmed ? (
          <span className="tag confirmado">Confirmada{place.confirmedBy ? ` por ${place.confirmedBy}` : ''}</span>
        ) : (
          <span className="flag small">{STATUS_TEXT[place.status]}</span>
        )}
        <span className="end muted small">{address}</span>
      </div>
      {!confirmed && (
        <p className="muted small">
          {hasPoint
            ? 'OpenStreetMap la ubicó, quizás solo la cuadra. Mirala en Google Maps y, si hace falta, pegá acá el punto exacto.'
            : 'Buscala en Google Maps y pegá acá el link o las coordenadas del lugar exacto.'}
        </p>
      )}
      <div className="inline">
        <button className="btn" onClick={() => void window.ensushi.openLink(place.mapsUrl)}>
          Ver en Google Maps
        </button>
        {!confirmed && hasPoint && (
          <button className="btn" onClick={() => void window.ensushi.openWhatsApp(order.phone, addressCheckMessage(order, place.mapsUrl))}>
            ¿Es esta la dirección?
          </button>
        )}
        {!confirmed && (
          <button className="btn ghost" disabled={busy} onClick={() => void send({ address, action: 'buscar' })}>
            Buscar de nuevo
          </button>
        )}
      </div>
      <div className="inline">
        <input
          aria-label="Link o coordenadas de Google Maps"
          placeholder={confirmed ? 'Cambiar: pegá otro link o coordenadas' : 'Link de Google Maps o coordenadas (-34.06, -60.10)'}
          style={{ flex: 1, minWidth: 220 }}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && input.trim()) void send({ address, action: 'confirmar', input });
          }}
        />
        <button className="btn primary" disabled={busy || !input.trim()} onClick={() => void send({ address, action: 'confirmar', input })}>
          {busy ? 'Guardando…' : 'Confirmar'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

interface AddressEditorProps {
  address: string;
  place: StaffPlace | null;
  /** Fixing the spelling rewrites only this client's orders; without it, every order with this address */
  clientId?: string;
  /** Under the address: how many deliveries, whose it is */
  detail?: ReactNode;
  /** "La que más pide" */
  highlight?: string;
  /** Its pin's number on the client's map */
  number?: number;
  /** Loaded by hand and never delivered to: it can be taken away */
  onRemove?: () => void;
  onChanged: (address: string, place: StaffPlace) => void;
}

/**
 * One address of a client: where the map has it, the exact spot pasted from Google Maps and, if it's misspelled, the
 * right way to write it (the orders change and the new one is searched on the map)
 */
export function AddressEditor({ address, place, clientId, detail, highlight, number, onRemove, onChanged }: AddressEditorProps) {
  const confirmed = place?.status === 'confirmada';
  const [input, setInput] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [newAddress, setNewAddress] = useState(address);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(!confirmed);

  const confirm = async () => {
    if (!input.trim()) return;
    setBusy(true);
    setError(null);
    const action: PlaceAction = { address, action: 'confirmar', input };
    const response = await window.ensushi.api('POST', '/api/local/lugares', action);
    setBusy(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo guardar.'));
      return;
    }
    setInput('');
    setMoving(false);
    onChanged(address, response.data as StaffPlace);
  };

  const rename = async () => {
    setBusy(true);
    setError(null);
    const body: AddressRename = clientId ? { from: address, to: newAddress, clientId } : { from: address, to: newAddress };
    const response = await window.ensushi.api('POST', '/api/local/direcciones', body);
    setBusy(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo corregir.'));
      return;
    }
    const result = response.data as { place: StaffPlace };
    setRenaming(false);
    setMoving(result.place.status !== 'confirmada');
    onChanged(newAddress.trim().replace(/\s+/g, ' '), result.place);
  };

  const status = place?.status ?? 'sin-buscar';

  return (
    <div className={highlight ? 'address-edit top' : 'address-edit'}>
      <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
        {number !== undefined && <span className="address-num">{number}</span>}
        <strong>{address}</strong>
        {highlight && <span className="tag">{highlight}</span>}
        {confirmed ? (
          <span className="tag confirmado">Confirmada{place?.confirmedBy ? ` por ${place.confirmedBy}` : ''}</span>
        ) : (
          <span className="flag small">{status === 'sin-buscar' ? 'Sin ubicar' : STATUS_TEXT[status]}</span>
        )}
      </div>
      {detail && <span className="muted small">{detail}</span>}
      <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
        {place?.mapsUrl && (
          <button className="btn sm" onClick={() => void window.ensushi.openLink(place.mapsUrl)}>
            Ver en Google Maps
          </button>
        )}
        {!moving && (
          <button className="btn sm ghost" onClick={() => setMoving(true)}>
            Corregir el punto
          </button>
        )}
        {!renaming && (
          <button
            className="btn sm ghost"
            onClick={() => {
              setNewAddress(address);
              setRenaming(true);
            }}
          >
            Está mal escrita
          </button>
        )}
        {onRemove && (
          <button className="btn sm ghost" disabled={busy} onClick={onRemove}>
            Quitar
          </button>
        )}
      </div>
      {moving && (
        <div className="inline" style={{ gap: 8 }}>
          <input
            aria-label={`Link o coordenadas de ${address}`}
            placeholder="Link de Google Maps o coordenadas (-34.06, -60.10)"
            style={{ flex: 1, minWidth: 200 }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void confirm();
            }}
          />
          <button className="btn sm primary" disabled={busy || !input.trim()} onClick={() => void confirm()}>
            Confirmar
          </button>
          {confirmed && (
            <button className="btn sm ghost" onClick={() => setMoving(false)}>
              Cancelar
            </button>
          )}
        </div>
      )}
      {renaming && (
        <div className="inline" style={{ gap: 8 }}>
          <input
            aria-label="Dirección bien escrita"
            maxLength={160}
            style={{ flex: 1, minWidth: 200 }}
            value={newAddress}
            onChange={(e) => setNewAddress(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newAddress.trim() && newAddress.trim() !== address) void rename();
            }}
          />
          <button className="btn sm primary" disabled={busy || !newAddress.trim() || newAddress.trim() === address} onClick={() => void rename()}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
          <button className="btn sm ghost" onClick={() => setRenaming(false)}>
            Cancelar
          </button>
        </div>
      )}
      {renaming && (
        <span className="muted small">
          Se corrige en {clientId ? 'todos sus pedidos' : 'todos los pedidos'} con esta dirección y se busca de nuevo en el mapa.
        </span>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
