import { useEffect, useState } from 'react';

import { normalizePhone } from '../../../src/lib/phone';
import type { ClientSummary } from '../../../src/types/pedidos';
import { formatPhone } from '../shared/textos';

interface ClientFieldsProps {
  name: string;
  phone: string;
  onName: (name: string) => void;
  onPhone: (phone: string) => void;
  /** The saved client whose phone this is, or null */
  client: ClientSummary | null;
  onClient: (client: ClientSummary | null) => void;
  /** "Guardar como cliente", for a phone that isn't anyone's yet */
  saveClient: boolean;
  onSaveClient: (save: boolean) => void;
}

const SUGGESTIONS = 5;

/**
 * Nombre and Celular of an order loaded by hand. Typing either suggests saved clients (choosing one fills both); a
 * phone that's already a client's shows whose, and one that isn't offers "Guardar como cliente".
 */
export function ClientFields({ name, phone, onName, onPhone, client, onClient, saveClient, onSaveClient }: ClientFieldsProps) {
  const [focused, setFocused] = useState<'name' | 'phone' | null>(null);
  const [suggestions, setSuggestions] = useState<ClientSummary[]>([]);

  const normalized = normalizePhone(phone);
  const query = focused === 'phone' ? phone.replace(/\D/g, '') : focused === 'name' ? name.trim() : '';
  const searchable = focused === 'phone' ? query.length >= 3 : query.length >= 2;

  // Suggestions while typing
  useEffect(() => {
    if (!searchable) {
      setSuggestions([]);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      void window.ensushi.api('GET', `/api/local/clientes?q=${encodeURIComponent(query)}`).then((response) => {
        if (!stale && response.status === 200 && Array.isArray(response.data)) {
          setSuggestions((response.data as ClientSummary[]).slice(0, SUGGESTIONS));
        }
      });
    }, 300);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, searchable]);

  // Whose phone this is, once it's a whole number
  useEffect(() => {
    if (!normalized) {
      onClient(null);
      return;
    }
    let stale = false;
    void window.ensushi.api('GET', `/api/local/clientes?q=${normalized.slice(3)}`).then((response) => {
      if (stale || response.status !== 200 || !Array.isArray(response.data)) return;
      onClient((response.data as ClientSummary[]).find((candidate) => candidate.phone === normalized) ?? null);
    });
    return () => {
      stale = true;
    };
  }, [normalized, onClient]);

  const choose = (chosen: ClientSummary) => {
    onName(chosen.name);
    onPhone(formatPhone(chosen.phone));
    setFocused(null);
  };

  const list = focused && suggestions.length > 0 && !(client && suggestions.length === 1 && suggestions[0]?.id === client.id) && (
    <ul className="suggestions" role="listbox" aria-label="Clientes guardados">
      {suggestions.map((candidate) => (
        <li key={candidate.id}>
          {/* mousedown, so the field's blur doesn't close the list before the click */}
          <button type="button" role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(candidate)}>
            <span className="name">{candidate.name}</span>
            <span className="muted num">{formatPhone(candidate.phone)}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <div className="field">
        <label htmlFor="manual-name">Nombre</label>
        <input
          id="manual-name"
          maxLength={60}
          autoComplete="off"
          value={name}
          onChange={(e) => onName(e.target.value)}
          onFocus={() => setFocused('name')}
          onBlur={() => setFocused(null)}
        />
        {focused === 'name' && list}
      </div>
      <div className="field">
        <label htmlFor="manual-phone">Celular (el del WhatsApp)</label>
        <input
          id="manual-phone"
          inputMode="tel"
          autoComplete="off"
          className="num"
          placeholder="2478 567168"
          value={phone}
          onChange={(e) => onPhone(e.target.value)}
          onFocus={() => setFocused('phone')}
          onBlur={() => setFocused(null)}
        />
        {focused === 'phone' && list}
        {client ? (
          <span className="hint">
            Cliente: <strong>{client.name}</strong>
          </span>
        ) : (
          normalized && (
            <label className="check">
              <input type="checkbox" checked={saveClient} onChange={(e) => onSaveClient(e.target.checked)} />
              Guardar como cliente
            </label>
          )
        )}
      </div>
    </>
  );
}
