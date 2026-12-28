import { useState } from 'react';

import {
  DISCOUNT_SECTIONS,
  type ClientDetail,
  type DiscountSection,
  type LoyaltyInput,
  type LoyaltyResult,
  type RecoverClient,
} from '../../../src/types/pedidos';
import { formatPrice, formatTime, loyaltyMessage, sectionLabel } from '../shared/textos';
import { formatDay, shopDay } from '../shared/ventas';

import { errorOf } from './ui';

/** "hace 23 días" since their last order (same rule as the list) */
type Since = (iso: string | null) => string;

/** Clientes' "Para recuperar": regulars (3+ orders) who haven't ordered in more than 2 weeks */
export function RecoverList({ clients, since, onOpen }: { clients: readonly RecoverClient[]; since: Since; onOpen: (id: string) => void }) {
  return (
    <section className={clients.length > 0 ? 'block alert' : 'block'}>
      <div className="block-head">
        <h2>Para recuperar</h2>
        {clients.length > 0 ? (
          <span className="flag small">{clients.length === 1 ? '1 cliente' : `${clients.length} clientes`}</span>
        ) : (
          <span className="tag confirmado">Nadie por ahora</span>
        )}
        <span className="end muted small">Con 3 pedidos o más y más de 2 semanas sin pedir. Mandales un código desde su ficha.</span>
      </div>
      {clients.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Último pedido</th>
              <th>Lo que más pide</th>
              <th className="amt">Pedidos</th>
              <th className="amt">Gastado</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((client) => (
              <tr key={client.id}>
                <td>
                  <button className="row-link name" onClick={() => onOpen(client.id)}>
                    {client.name}
                  </button>
                  {client.lastContactAt && (
                    <span className="detail-line">Le escribieron el {formatDay(shopDay(client.lastContactAt))}</span>
                  )}
                </td>
                <td>{since(client.lastOrderAt)}</td>
                <td>{client.favorite ? sectionLabel(client.favorite) : <span className="muted">—</span>}</td>
                <td className="amt num">{client.orders}</td>
                <td className="amt">{formatPrice(client.spent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The client's page block: what they spend on, and a loyalty code by WhatsApp */
export function LoyaltyBlock({ client, onSent }: { client: ClientDetail; onSent: () => void }) {
  const [percent, setPercent] = useState('');
  const [days, setDays] = useState('7');
  const [section, setSection] = useState<DiscountSection>(client.favorite ?? 'sushiburgers');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<LoyaltyResult | null>(null);

  const spendTotal = Object.values(client.sectionSpend).reduce((sum, value) => sum + (value ?? 0), 0);
  const spent = DISCOUNT_SECTIONS.filter((item) => (client.sectionSpend[item.id] ?? 0) > 0).sort(
    (a, b) => (client.sectionSpend[b.id] ?? 0) - (client.sectionSpend[a.id] ?? 0),
  );
  const percentValue = Number(percent);
  const daysValue = Number(days);
  const valid = percent !== '' && percentValue >= 1 && percentValue <= 50 && daysValue >= 1 && daysValue <= 60;

  const send = async () => {
    if (!valid || sending) return;
    setSending(true);
    setError(null);
    const input: LoyaltyInput = { percent: percentValue, days: daysValue, section };
    const response = await window.ensushi.api('POST', `/api/local/clientes/${client.id}/fidelidad`, input);
    setSending(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo crear el código.'));
      return;
    }
    const result = response.data as LoyaltyResult;
    setSent(result);
    await window.ensushi.openWhatsApp(client.phone, loyaltyMessage(client.name, percentValue, section, result.code, result.validUntil));
    onSent();
  };

  return (
    <section className="block">
      <div className="block-head">
        <h2>Mensaje de fidelidad</h2>
        {client.lastContactAt && (
          <span className="muted small num">
            Último: {formatDay(shopDay(client.lastContactAt))} {formatTime(client.lastContactAt)}
          </span>
        )}
      </div>
      {spent.length > 0 ? (
        <p className="num">
          Gasta más en <b>{sectionLabel(spent[0]?.id ?? 'sushiburgers')}</b>
          {spent.length > 1 &&
            ` (${spent.map((item) => `${sectionLabel(item.id)} ${Math.round(((client.sectionSpend[item.id] ?? 0) * 100) / spendTotal)}%`).join(', ')})`}
          .
        </p>
      ) : (
        <p className="muted">Todavía no se sabe qué pide más (sus pedidos son de antes o escritos a mano).</p>
      )}
      {sent ? (
        <p className="num">
          Listo: código <b>{sent.code}</b>, hasta el {formatDay(sent.validUntil)}. Si no se abrió WhatsApp, mandáselo a mano.
        </p>
      ) : (
        <div className="inline" style={{ gap: 16, alignItems: 'flex-end' }}>
          <div className="field">
            <label htmlFor="loyalty-percent">Descuento %</label>
            <input
              id="loyalty-percent"
              inputMode="numeric"
              className="w-sm num"
              placeholder="ej. 15"
              value={percent}
              onChange={(e) => setPercent(e.target.value.replace(/\D/g, '').slice(0, 2))}
            />
          </div>
          <div className="field">
            <label htmlFor="loyalty-section">En</label>
            <select id="loyalty-section" value={section} onChange={(e) => setSection(e.target.value as DiscountSection)}>
              {DISCOUNT_SECTIONS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                  {item.id === client.favorite ? ' (lo que más pide)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="loyalty-days">Dura (días)</label>
            <input
              id="loyalty-days"
              inputMode="numeric"
              className="w-sm num"
              value={days}
              onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 2))}
            />
          </div>
          <button className="btn primary" disabled={!valid || sending} onClick={() => void send()}>
            {sending ? 'Creando…' : 'Crear código y abrir WhatsApp'}
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">El código es solo para este cliente (su celular o su cuenta), se usa una vez y aplica a una sola parte del menú.</p>
    </section>
  );
}
