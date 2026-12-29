import { useEffect, useState, type FormEvent } from 'react';

import type { AddressesToLocate, ClientDetail, ClientSummary, OrderStatus, RecoverClient, StaffPlace } from '../../../src/types/pedidos';
import { formatPhone, formatPrice } from '../shared/textos';
import { formatDay, shopDay, today } from '../shared/ventas';

import { LoyaltyBlock, RecoverList } from './Loyalty';
import { MapView, type MapPin } from './MapView';
import { AddressEditor } from './Place';
import { errorOf, Icon } from './ui';

type Sort = 'ausencia' | 'nombre' | 'gastado';

const SORTS: { sort: Sort; label: string }[] = [
  { sort: 'ausencia', label: 'Hace más que no pide' },
  { sort: 'nombre', label: 'Nombre' },
  { sort: 'gastado', label: 'Más gastó' },
];

/** Next to the address in the list */
const PLACE_SHORT: Record<StaffPlace['status'], string> = {
  confirmada: '✓',
  aproximada: 'aproximada',
  'no-encontrada': 'sin ubicar',
  'sin-buscar': 'sin ubicar',
};

const STATUS_LABELS: Record<OrderStatus, string> = { nuevo: 'Sin responder', confirmado: 'Confirmado', rechazado: 'Rechazado' };

/** "hoy", "ayer", "hace 23 días" (shop days), "Sin pedidos" */
export const sinceLastOrder = (iso: string | null): string => {
  if (!iso) return 'Sin pedidos';
  const days = Math.round((Date.parse(today()) - Date.parse(shopDay(iso))) / 86_400_000);
  if (days <= 0) return 'hoy';
  return days === 1 ? 'ayer' : `hace ${days} días`;
};

const sortClients = (clients: readonly ClientSummary[], sort: Sort): ClientSummary[] => {
  const sorted = [...clients];
  if (sort === 'nombre') return sorted.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  if (sort === 'gastado') return sorted.sort((a, b) => b.spent - a.spent);
  // Longest without ordering first; never ordered at the end
  return sorted.sort((a, b) => {
    if (!a.lastOrderAt || !b.lastOrderAt) return a.lastOrderAt ? -1 : b.lastOrderAt ? 1 : 0;
    return a.lastOrderAt.localeCompare(b.lastOrderAt);
  });
};

interface ClientsProps {
  /** A client to open, chosen from an order's detail; null = the list */
  openId: string | null;
  onOpen: (id: string | null) => void;
  /** For the map tiles */
  server: string;
}

/** The saved clients: how long since each one ordered, how much and what; add and edit them */
export function Clients({ openId, onOpen, server }: ClientsProps) {
  const [locating, setLocating] = useState(false);
  if (openId) return <ClientPage id={openId} server={server} onBack={() => onOpen(null)} />;
  if (locating) return <LocateAddresses onBack={() => setLocating(false)} onOpen={onOpen} />;
  return <ClientList onOpen={onOpen} onLocate={() => setLocating(true)} />;
}

function ClientList({ onOpen, onLocate }: { onOpen: (id: string) => void; onLocate: () => void }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('ausencia');
  const [clients, setClients] = useState<ClientSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [toRecover, setToRecover] = useState<RecoverClient[] | null>(null);

  useEffect(() => {
    void window.ensushi.api('GET', '/api/local/clientes/recuperar').then((response) => {
      if (response.status === 200 && Array.isArray(response.data)) setToRecover(response.data as RecoverClient[]);
    });
  }, []);

  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(() => {
      void window.ensushi.api('GET', `/api/local/clientes?q=${encodeURIComponent(query.trim())}`).then((response) => {
        if (stale) return;
        if (response.status === 200 && Array.isArray(response.data)) {
          setClients(response.data as ClientSummary[]);
          setError(null);
        } else setError(errorOf(response, 'No se pudieron cargar los clientes.'));
      });
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const shown = clients ? sortClients(clients, sort) : [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Clientes</h1>
          <p className="muted">Los que guardaste. Sus pedidos se suman solos por el celular, también los de la web.</p>
        </div>
        <div className="end inline">
          <button className="btn" onClick={onLocate}>
            Ubicar direcciones
          </button>
          <button className="btn primary" onClick={() => setAdding(true)} disabled={adding}>
            <Icon name="plus" size="sm" />
            Agregar cliente
          </button>
        </div>
      </div>

      {adding && (
        <ClientForm
          title="Cliente nuevo"
          submitLabel="Guardar cliente"
          initial={{ name: '', phone: '' }}
          withAddress
          onCancel={() => setAdding(false)}
          onSubmit={(body) => window.ensushi.api('POST', '/api/local/clientes', body)}
          onSaved={(client) => {
            setAdding(false);
            onOpen(client.id);
          }}
        />
      )}

      {toRecover && !query.trim() && <RecoverList clients={toRecover} since={sinceLastOrder} onOpen={onOpen} />}

      <div className="inline" style={{ gap: 12 }}>
        <input
          type="search"
          aria-label="Buscar por nombre o celular"
          placeholder="Buscar por nombre o celular"
          style={{ maxWidth: 360 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="choices" role="group" aria-label="Ordenar" style={{ marginLeft: 'auto' }}>
          {SORTS.map((option) => (
            <button key={option.sort} className="choice" aria-pressed={sort === option.sort} onClick={() => setSort(option.sort)}>
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {clients?.length === 0 && (
        <p className="muted">{query.trim() ? 'Nadie con ese nombre o celular.' : 'Todavía no guardaste clientes. Se guardan desde un pedido o con "Agregar cliente".'}</p>
      )}

      {shown.length > 0 && (
        <section className="block">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Celular</th>
                <th>Dirección</th>
                <th>Último pedido</th>
                <th className="amt">Pedidos</th>
                <th className="amt">Gastado</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((client) => (
                <tr key={client.id}>
                  <td>
                    <button className="row-link name" onClick={() => onOpen(client.id)}>
                      {client.name}
                    </button>
                  </td>
                  <td className="num">{formatPhone(client.phone)}</td>
                  <td>
                    {client.address ? (
                      <>
                        {client.address.address}{' '}
                        <span className={client.address.status === 'confirmada' ? 'muted small' : 'flag small'}>
                          {PLACE_SHORT[client.address.status]}
                        </span>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className={client.lastOrderAt ? undefined : 'muted'}>{sinceLastOrder(client.lastOrderAt)}</td>
                  <td className="amt num">{client.orders}</td>
                  <td className="amt">{formatPrice(client.spent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

interface ClientFormProps {
  title: string;
  submitLabel: string;
  initial: { name: string; phone: string };
  /** A new client: their address can go in too */
  withAddress?: boolean;
  onCancel: () => void;
  onSubmit: (body: { name: string; phone: string; address?: string }) => ReturnType<typeof window.ensushi.api>;
  onSaved: (client: ClientSummary) => void;
}

function ClientForm({ title, submitLabel, initial, withAddress = false, onCancel, onSubmit, onSaved }: ClientFormProps) {
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await onSubmit(withAddress && address.trim() ? { name, phone, address } : { name, phone });
    setBusy(false);
    if (response.status === 200 || response.status === 201) onSaved(response.data as ClientSummary);
    else setError(errorOf(response, 'No se pudo guardar.'));
  };

  return (
    <form className="block" style={{ gap: 16, maxWidth: 480 }} onSubmit={submit}>
      <h2>{title}</h2>
      <div className="field">
        <label htmlFor="client-name">Nombre</label>
        <input id="client-name" maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="client-phone">Celular (el del WhatsApp)</label>
        <input id="client-phone" inputMode="tel" autoComplete="off" className="num" placeholder="2478 567168" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      {withAddress && (
        <div className="field">
          <label htmlFor="client-address">Dirección (si la sabés)</label>
          <input id="client-address" maxLength={160} autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div className="inline">
        <button type="submit" className="btn primary" disabled={busy || name.trim().length < 2 || !phone.trim()}>
          {busy ? 'Guardando…' : submitLabel}
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function ClientPage({ id, server, onBack }: { id: string; server: string; onBack: () => void }) {
  const [client, setClient] = useState<ClientDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let stale = false;
    void window.ensushi.api('GET', `/api/local/clientes/${id}`).then((response) => {
      if (stale) return;
      if (response.status === 200) {
        setClient(response.data as ClientDetail);
        setError(null);
      } else setError(errorOf(response, 'No se pudo cargar el cliente.'));
    });
    return () => {
      stale = true;
    };
  }, [id, version]);

  return (
    <div className="page">
      <div>
        <button className="btn sm ghost" onClick={onBack}>
          ← Clientes
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!client && !error && <p className="muted">Cargando…</p>}
      {client && (
        <>
          <div className="page-head">
            <div>
              <h1>{client.name}</h1>
              <p className="muted num">
                {formatPhone(client.phone)} · {client.email ?? 'Sin cuenta en la web'}
              </p>
            </div>
            <div className="end inline">
              <button className="btn" onClick={() => setEditing(true)} disabled={editing}>
                Editar
              </button>
            </div>
          </div>

          {editing && (
            <ClientForm
              title="Editar cliente"
              submitLabel="Guardar cambios"
              initial={{ name: client.name, phone: formatPhone(client.phone) }}
              onCancel={() => setEditing(false)}
              onSubmit={(body) => window.ensushi.api('PATCH', `/api/local/clientes/${client.id}`, body)}
              onSaved={() => {
                setEditing(false);
                setVersion((v) => v + 1);
              }}
            />
          )}

          <dl className="figures" style={{ margin: 0 }}>
            <div>
              <dt>Último pedido</dt>
              <dd>{sinceLastOrder(client.lastOrderAt)}</dd>
            </div>
            <div>
              <dt>Pedidos</dt>
              <dd>{client.orders}</dd>
            </div>
            <div>
              <dt>Gastado</dt>
              <dd>{formatPrice(client.spent)}</dd>
            </div>
            <div>
              <dt>Por pedido</dt>
              <dd>{client.orders > 0 ? formatPrice(Math.round(client.spent / client.orders)) : '—'}</dd>
            </div>
          </dl>
          <p className="muted small">
            Solo cuentan los pedidos confirmados.
          </p>

          <ClientAddresses client={client} server={server} onReload={() => setVersion((v) => v + 1)} onPlace={(address, place) =>
            setClient((current) =>
              current ? { ...current, addresses: current.addresses.map((other) => (other.address === address ? { ...other, place } : other)) } : current,
            )
          } />

          <LoyaltyBlock key={client.id} client={client} onSent={() => setVersion((v) => v + 1)} />

          <section className="block">
            <div className="block-head">
              <h2>Lo que más pide</h2>
            </div>
            {client.topProducts.length === 0 ? (
              <p className="muted">Todavía nada confirmado.</p>
            ) : (
              <table>
                <tbody>
                  {client.topProducts.map((product) => (
                    <tr key={product.name}>
                      <td className="num" style={{ width: 56, fontFamily: 'var(--display)', fontWeight: 700 }}>
                        {product.quantity}×
                      </td>
                      <td className="name">{product.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="block">
            <div className="block-head">
              <h2>Sus pedidos</h2>
              {client.recentOrders.length >= 20 && <span className="muted small">los últimos 20</span>}
            </div>
            {client.recentOrders.length === 0 ? (
              <p className="muted">Ninguno todavía.</p>
            ) : (
              <table>
                <tbody>
                  {client.recentOrders.map((order) => (
                    <tr key={order.id} className={order.status === 'rechazado' ? 'off' : undefined}>
                      <td className="num">#{order.number}</td>
                      <td className="num">{formatDay(shopDay(order.createdAt))}</td>
                      <td>{STATUS_LABELS[order.status]}</td>
                      <td className="amt">{formatPrice(order.total)}</td>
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

/**
 * "Ubicar direcciones": every saved client's delivery address that isn't confirmed on the map yet, the most asked
 * first, to paste each one's spot from Google Maps (or fix how it's written). Tedious once; after that the new ones
 * come up in each order.
 */
function LocateAddresses({ onBack, onOpen }: { onBack: () => void; onOpen: (id: string) => void }) {
  const [data, setData] = useState<AddressesToLocate | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Confirmed here: they stay on the list (marked) until the screen is opened again, so nothing jumps
  const [done, setDone] = useState<Set<string>>(new Set());
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let stale = false;
    void window.ensushi.api('GET', '/api/local/direcciones').then((response) => {
      if (stale) return;
      if (response.status === 200) {
        setData(response.data as AddressesToLocate);
        setError(null);
      } else setError(errorOf(response, 'No se pudieron cargar las direcciones.'));
    });
    return () => {
      stale = true;
    };
  }, [version]);

  const left = data ? data.pending.filter((entry) => !done.has(entry.address)).length : 0;

  return (
    <div className="page">
      <div>
        <button className="btn sm ghost" onClick={onBack}>
          ← Clientes
        </button>
      </div>
      <div className="page-head">
        <div>
          <h1>Ubicar direcciones</h1>
          <p className="muted">
            {data
              ? left === 0
                ? `Todas las direcciones de los clientes están confirmadas (${data.confirmed + done.size}).`
                : `Faltan ${left} · ${data.confirmed + done.size} confirmadas. Buscá cada una en Google Maps, copiá el link (Compartir) y pegalo.`
              : 'Cargando…'}
          </p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {data?.pending.map((entry) => (
        <AddressEditor
          key={entry.address}
          address={entry.address}
          place={entry.place}
          detail={
            <>
              {entry.count === 0 ? 'cargada a mano' : entry.count === 1 ? '1 envío' : `${entry.count} envíos`} ·{' '}
              {entry.clients.map((client, index) => (
                <span key={client.id}>
                  {index > 0 && ', '}
                  <button className="row-link" onClick={() => onOpen(client.id)}>
                    {client.name}
                  </button>
                </span>
              ))}
            </>
          }
          onChanged={(address, place) => {
            if (address !== entry.address) {
              setDone(new Set());
              setVersion((v) => v + 1);
              return;
            }
            setData((current) =>
              current ? { ...current, pending: current.pending.map((other) => (other.address === address ? { ...other, place } : other)) } : current,
            );
            if (place.status === 'confirmada') setDone((current) => new Set(current).add(address));
          }}
        />
      ))}
    </div>
  );
}

interface ClientAddressesProps {
  client: ClientDetail;
  server: string;
  /** The list changed (one added, removed or renamed): load the client again */
  onReload: () => void;
  /** Only its spot changed */
  onPlace: (address: string, place: StaffPlace) => void;
}

/**
 * A client's "Direcciones": a small map with each one numbered, every address (the most asked first) to place it or
 * fix how it's written, and "Agregar dirección" for one they never ordered to (or a client who never ordered)
 */
function ClientAddresses({ client, server, onReload, onPlace }: ClientAddressesProps) {
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pins: MapPin[] = client.addresses.flatMap((entry, index) =>
    entry.place && entry.place.lat !== null && entry.place.lng !== null
      ? [
          {
            id: entry.address,
            lat: entry.place.lat,
            lng: entry.place.lng,
            kind: 'pending' as const,
            label: String(index + 1),
            title: entry.address,
            approximate: entry.place.status !== 'confirmada',
          },
        ]
      : [],
  );

  const add = async () => {
    if (!adding.trim()) return;
    setBusy(true);
    setError(null);
    const response = await window.ensushi.api('POST', `/api/local/clientes/${client.id}/direcciones`, { address: adding });
    setBusy(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo agregar.'));
      return;
    }
    setAdding('');
    onReload();
  };

  const remove = async (address: string) => {
    setError(null);
    const response = await window.ensushi.api('DELETE', `/api/local/clientes/${client.id}/direcciones`, { address });
    if (response.status !== 200) setError(errorOf(response, 'No se pudo quitar.'));
    else onReload();
  };

  const many = client.addresses.length > 1;
  return (
    <section className="block">
      <div className="block-head">
        <h2>Direcciones</h2>
        <span className="muted small">
          {client.addresses.length === 0 ? 'ninguna todavía' : many ? `${client.addresses.length}, la que más pide primero` : 'una'}
        </span>
      </div>
      {pins.length > 0 && (
        <MapView server={server} pins={pins} className="client-map" fitKey={pins.map((pin) => `${pin.id}:${pin.lat}:${pin.lng}`).join('|')} label={`Direcciones de ${client.name}`} />
      )}
      {client.addresses.map((entry, index) => (
        <AddressEditor
          key={entry.address}
          address={entry.address}
          place={entry.place}
          clientId={client.id}
          number={many ? index + 1 : undefined}
          highlight={index === 0 && many && entry.count > 0 ? 'La que más pide' : undefined}
          detail={
            entry.count === 0
              ? 'Cargada a mano, sin envíos todavía'
              : `${entry.count === 1 ? '1 envío' : `${entry.count} envíos`} · el último ${formatDay(shopDay(entry.lastAt))}`
          }
          onRemove={entry.saved && entry.count === 0 ? () => void remove(entry.address) : undefined}
          onChanged={(address, place) => (address !== entry.address ? onReload() : onPlace(address, place))}
        />
      ))}
      <div className="inline" style={{ gap: 8 }}>
        <input
          aria-label="Agregar dirección"
          placeholder="Agregar dirección (ej. Belgrano 450)"
          maxLength={160}
          style={{ flex: 1, minWidth: 200 }}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
          }}
        />
        <button className="btn" disabled={busy || adding.trim().length < 3} onClick={() => void add()}>
          {busy ? 'Agregando…' : 'Agregar dirección'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
