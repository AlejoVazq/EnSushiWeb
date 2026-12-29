import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { StaffMap, StaffOrder } from '../../../src/types/pedidos';
import { cashCollected } from '../shared/caja';
import { formatPhone, formatTime } from '../shared/textos';
import { shopDay, today } from '../shared/ventas';

import { describeCollection } from './Delivery';
import { orderPin, shopPin } from './mapPins';
import { MapView, type MapPin } from './MapView';
import { useStreets } from './streets';
import { stopIndex, tripColor, TripList, tripRoutes, tripsOf } from './trips';
import { errorOf } from './ui';

const POLL_MS = 10_000;
/** The phone sends its spot at most this often, or sooner if it moved this much */
const SEND_EVERY_MS = 12_000;
const SEND_AFTER_METERS = 40;
/** The driver turned sharing off on this phone */
const SHARE_OFF_KEY = 'ensushi-ubicacion-apagada';

type Action = 'tomar-envio' | 'entregado' | 'no-entregado';

/** The name the server writes in "Quién lo lleva" for this user ("alejandro" → "Alejandro") */
const driverName = (username: string) => username.charAt(0).toUpperCase() + username.slice(1);

/** Meters between two spots (close enough for a town) */
const metersBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const toRad = Math.PI / 180;
  const x = (b.lng - a.lng) * toRad * Math.cos(((a.lat + b.lat) / 2) * toRad);
  const y = (b.lat - a.lat) * toRad;
  return Math.sqrt(x * x + y * y) * 6_371_000;
};

/** Only a browser (the phone at ensushi.ar/local) has GPS; the Windows app doesn't */
const canShareLocation = () => window.location.protocol.startsWith('http') && 'geolocation' in navigator;

interface CardProps {
  order: StaffOrder;
  mine: boolean;
  busy: boolean;
  onAction: (order: StaffOrder, action: Action) => void;
}

/** One delivery: where it goes, how much to charge, and the driver's buttons */
function DeliveryCard({ order, mine, busy, onAction }: CardProps) {
  const delivered = order.deliveredAt !== null;
  const mapsUrl = order.place?.mapsUrl ?? null;
  return (
    <article className="block" style={{ gap: 12, opacity: delivered ? 0.7 : 1 }}>
      <div className="inline" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h2 style={{ margin: 0 }}>
          #{order.number} {order.customerName}
        </h2>
        {delivered ? (
          <span className="tag out">entregado {formatTime(order.deliveredAt ?? '')}</span>
        ) : order.outAt ? (
          <span className="tag confirmado">en camino</span>
        ) : (
          order.eta && <span className="tag confirmado num">sale {order.eta}</span>
        )}
      </div>
      <div style={{ fontSize: 18, fontWeight: 700 }}>{order.address}</div>
      {order.place?.status === 'confirmada' && <span className="muted small">Ubicación confirmada</span>}
      {order.notes && <div className="notes">Obs.: {order.notes}</div>}
      <div className="muted small">{order.lines.map((line) => `${line.quantity}x ${line.name}`).join(' · ')}</div>
      <div style={{ fontSize: 20, fontWeight: 800 }}>{describeCollection(order)}</div>
      {!delivered && (
        <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
          {mapsUrl && (
            <button className="btn" onClick={() => void window.ensushi.openLink(mapsUrl)}>
              Google Maps
            </button>
          )}
          <a className="btn" style={{ textDecoration: 'none' }} href={`tel:+${order.phone}`}>
            Llamar {formatPhone(order.phone)}
          </a>
          <button className="btn ghost" onClick={() => void window.ensushi.openWhatsApp(order.phone, '')}>
            WhatsApp
          </button>
        </div>
      )}
      <div className="inline" style={{ gap: 8 }}>
        {!mine && (
          <button className="btn primary" style={{ flex: 1, minHeight: 52 }} disabled={busy} onClick={() => onAction(order, 'tomar-envio')}>
            Lo llevo yo
          </button>
        )}
        {mine && !delivered && (
          <button className="btn primary" style={{ flex: 1, minHeight: 52 }} disabled={busy} onClick={() => onAction(order, 'entregado')}>
            Entregado
          </button>
        )}
        {mine && delivered && (
          <button className="btn ghost sm" disabled={busy} onClick={() => onAction(order, 'no-entregado')}>
            No, todavía no lo entregué
          </button>
        )}
      </div>
    </article>
  );
}

type Sharing = { state: 'idle' } | { state: 'on' } | { state: 'off' } | { state: 'error'; message: string };

/**
 * While the driver carries something already out of the kitchen, their phone says where it is, so the customer sees
 * them coming. Only with the page open (the screen stays on); turned off by hand, it stays off on this phone.
 */
function useShareLocation(active: boolean) {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(SHARE_OFF_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [sharing, setSharing] = useState<Sharing>({ state: 'idle' });
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const last = useRef<{ at: number; lat: number; lng: number } | null>(null);
  const supported = canShareLocation();

  useEffect(() => {
    if (!supported || !active || !enabled) {
      if (last.current) {
        last.current = null;
        void window.ensushi.api('DELETE', '/api/local/ubicacion');
      }
      setSharing({ state: enabled ? 'idle' : 'off' });
      return;
    }
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        const spot = { lat: position.coords.latitude, lng: position.coords.longitude };
        setMe(spot);
        const now = Date.now();
        const previous = last.current;
        if (previous && now - previous.at < SEND_EVERY_MS && metersBetween(previous, spot) < SEND_AFTER_METERS) return;
        last.current = { at: now, ...spot };
        void window.ensushi
          .api('POST', '/api/local/ubicacion', { ...spot, accuracy: position.coords.accuracy })
          .then((response) => setSharing(response.status === 200 ? { state: 'on' } : { state: 'error', message: errorOf(response, 'No se pudo mandar la ubicación.') }));
      },
      (failure) =>
        setSharing({
          state: 'error',
          message:
            failure.code === failure.PERMISSION_DENIED
              ? 'El navegador no deja usar la ubicación: permitila en los ajustes del sitio para que el cliente te vea llegar.'
              : 'No se pudo saber dónde estás (¿el GPS está apagado?).',
        }),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [supported, active, enabled]);

  const toggle = (next: boolean) => {
    setEnabled(next);
    try {
      if (next) localStorage.removeItem(SHARE_OFF_KEY);
      else localStorage.setItem(SHARE_OFF_KEY, '1');
    } catch {
      // Private mode: only for this visit
    }
  };

  return { supported, enabled, sharing, me, toggle };
}

interface DeliveryAppProps {
  username: string;
  /** The server the map's tiles come from */
  server: string;
  /** Inside the shop's app ("Repartir"), with its own rail: no "Salir" here */
  embedded?: boolean;
  onLoggedOut: () => void;
}

/**
 * A driver's screen: tonight's deliveries that are theirs or nobody's, how much to charge each, the map, calling the
 * customer, "Lo llevo yo" and "Entregado". The whole app for a delivery user (the server answers them only this), and
 * "Repartir" for anyone else in the shop who goes out with an order.
 */
export function DeliveryApp({ username, server, embedded = false, onLoggedOut }: DeliveryAppProps) {
  const [orders, setOrders] = useState<StaffOrder[] | null>(null);
  const [map, setMap] = useState<StaffMap | null>(null);
  const [view, setView] = useState<'lista' | 'mapa'>('lista');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const streets = useStreets();
  const name = driverName(username);

  const refresh = useCallback(async () => {
    const response = await window.ensushi.api('GET', '/api/local/pedidos');
    if (response.status === 401) {
      onLoggedOut();
      return;
    }
    if (response.status === 200 && Array.isArray(response.data)) {
      setOrders(response.data as StaffOrder[]);
      setError(null);
    } else setError(errorOf(response, 'No se pudieron cargar los envíos.'));
  }, [onLoggedOut]);

  useEffect(() => {
    void refresh();
    void window.ensushi.api('GET', '/api/local/mapa').then((response) => {
      if (response.status === 200) setMap(response.data as StaffMap);
    });
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  const act = async (order: StaffOrder, action: Action) => {
    setBusyId(order.id);
    const response = await window.ensushi.api('PATCH', `/api/local/pedidos/${order.id}`, { action });
    setBusyId(null);
    if (response.status !== 200) setError(errorOf(response, 'No se pudo guardar.'));
    await refresh();
  };

  // Tonight's confirmed deliveries (a driver's list already comes like this; the shop's users get everything)
  const day = today();
  const deliveries = useMemo(
    () => (orders ?? []).filter((order) => order.deliveryMethod === 'delivery' && order.status === 'confirmado' && shopDay(order.createdAt) === day),
    [orders, day],
  );
  const isMine = (order: StaffOrder) => (order.driver ?? '').toLowerCase() === name.toLowerCase();
  const mine = deliveries.filter((order) => isMine(order) && order.deliveredAt === null);
  const free = deliveries.filter((order) => order.driver === null);
  const done = deliveries.filter((order) => isMine(order) && order.deliveredAt !== null);
  const onTheWay = mine.filter((order) => order.outAt !== null);
  const toCharge = mine.reduce((sum, order) => sum + (cashCollected(order) ?? 0), 0);
  const location = useShareLocation(onTheWay.length > 0);

  // Suggested trips among the ones still to take out (theirs and nobody's)
  const trips = useMemo(() => tripsOf(deliveries, map, streets), [deliveries, map, streets]);
  const routes = useMemo(() => tripRoutes(trips, map, streets), [trips, map, streets]);
  const inTrip = useMemo(() => stopIndex(trips), [trips]);

  const pins = useMemo(() => {
    const list: MapPin[] = [];
    const shop = shopPin(map);
    if (shop) list.push(shop);
    for (const order of [...mine, ...free]) {
      const found = orderPin(order);
      if (!found) continue;
      const stop = inTrip.get(order.id);
      const pin = stop ? { ...found, ring: tripColor(stop.trip), title: `${found.title} · viaje del #${stop.trip.number}, parada ${stop.position}` } : found;
      list.push(isMine(order) ? pin : { ...pin, kind: 'pending', title: `${pin.title} · sin delivery` });
    }
    if (location.me) list.push({ id: 'me', ...location.me, kind: 'me', label: name.charAt(0), title: 'Vos' });
    return list;
    // isMine only depends on name
  }, [map, mine, free, location.me, name, inTrip]);
  const selected = [...mine, ...free].find((order) => order.id === selectedId) ?? null;

  // The ones in no trip (out already, or not on the map) first, as they were; then by suggested trip and stop
  const byTrip = (list: StaffOrder[]) =>
    list
      .map((order, index) => ({ order, index, stop: inTrip.get(order.id) }))
      .sort((a, b) =>
        a.stop && b.stop
          ? a.stop.trip.eta.localeCompare(b.stop.trip.eta) || a.stop.trip.number - b.stop.trip.number || a.stop.position - b.stop.position
          : a.stop
            ? 1
            : b.stop
              ? -1
              : a.index - b.index,
      )
      .map(({ order }) => order);

  const section = (title: string, list: StaffOrder[], empty: string, mineList: boolean) => (
    <section style={{ display: 'grid', gap: 12 }}>
      <h2 style={{ margin: 0 }}>
        {title} <span className="muted">{list.length}</span>
      </h2>
      {list.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        byTrip(list).map((order) => <DeliveryCard key={order.id} order={order} mine={mineList} busy={busyId === order.id} onAction={(o, a) => void act(o, a)} />)
      )}
    </section>
  );

  return (
    <div className="page" style={{ maxWidth: 640, margin: embedded ? undefined : '0 auto' }}>
      <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        <div>
          <h1>{embedded ? 'Repartir' : `Hola, ${name}`}</h1>
          <p className="muted">
            {mine.length > 0
              ? `Tenés ${mine.length} ${mine.length === 1 ? 'envío' : 'envíos'} para llevar${toCharge > 0 ? ` · cobrás $ ${toCharge.toLocaleString('es-AR')} en efectivo` : ''}.`
              : 'Sin envíos para llevar.'}
          </p>
        </div>
        {!embedded && (
          <button
            className="btn ghost sm"
            onClick={async () => {
              await window.ensushi.logout();
              onLoggedOut();
            }}
          >
            Salir
          </button>
        )}
      </div>

      {location.supported && onTheWay.length > 0 && (
        <div className="block" style={{ gap: 8, padding: 14 }} role="status">
          {location.sharing.state === 'error' ? (
            <span className="error">{location.sharing.message}</span>
          ) : location.enabled ? (
            <span>
              <strong>{location.sharing.state === 'on' ? 'Compartiendo tu ubicación.' : 'Buscando tu ubicación…'}</strong> Los clientes
              que esperan su pedido te ven en el mapa. Dejá esta página abierta.
            </span>
          ) : (
            <span>No compartís tu ubicación: los clientes no te ven llegar.</span>
          )}
          <span>
            <button className="btn sm" onClick={() => location.toggle(!location.enabled)}>
              {location.enabled ? 'Dejar de compartir' : 'Compartir mi ubicación'}
            </button>
          </span>
        </div>
      )}

      <div className="seg" role="group" aria-label="Cómo ver los envíos">
        <button aria-pressed={view === 'lista'} onClick={() => setView('lista')}>
          Lista
        </button>
        <button aria-pressed={view === 'mapa'} onClick={() => setView('mapa')}>
          Mapa
        </button>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!orders && !error && <p className="muted">Cargando…</p>}
      {orders && view === 'lista' && (
        <>
          <TripList
            trips={trips}
            orders={deliveries}
            onPick={(id) => {
              setSelectedId(id);
              setView('mapa');
            }}
          />
          {section('Para llevar', mine, 'Cuando tomes un envío, aparece acá.', true)}
          {section('Sin asignar', free, 'No hay envíos esperando delivery.', false)}
          {done.length > 0 && section('Entregados hoy', done, '', true)}
        </>
      )}
      {orders && view === 'mapa' && (
        <>
          <MapView
            server={server}
            pins={pins}
            routes={routes}
            activeRouteId={selectedId ? (inTrip.get(selectedId)?.trip.id ?? null) : null}
            selectedId={selectedId}
            onSelect={(id) => setSelectedId(id === 'me' || id === 'local' ? null : id)}
            fitKey={`delivery:${pins.length > 1}:${map !== null}`}
            label="Mapa de tus envíos"
            className="map-tall"
          />
          {selected ? (
            <DeliveryCard order={selected} mine={isMine(selected)} busy={busyId === selected.id} onAction={(o, a) => void act(o, a)} />
          ) : (
            <p className="muted small">
              Oscuros: los tuyos. Claros: sin delivery. Tocá uno para ver el detalle.
              {[...mine, ...free].some((order) => !order.place || order.place.lat === null) && ' Algunos no están en el mapa: miralos en la lista.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
