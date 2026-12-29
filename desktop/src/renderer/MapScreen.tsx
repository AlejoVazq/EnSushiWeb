import { useEffect, useMemo, useState } from 'react';

import type { PlaceAction, StaffMap, StaffOrder, StaffPlace } from '../../../src/types/pedidos';
import { formatTime } from '../shared/textos';
import { shopDay, today } from '../shared/ventas';

import { describeCollection } from './Delivery';
import { deliveryKind, driverPin, isLocated, KIND_LABELS, orderPin, shopPin } from './mapPins';
import { MapView, type MapPin } from './MapView';
import { useStreets } from './streets';
import { stopIndex, tripColor, TripList, tripRoutes, tripsOf } from './trips';
import { errorOf } from './ui';

const MAP_POLL_MS = 15_000;

type Filter = 'pendientes' | 'todos';

interface MapScreenProps {
  /** Today's list, as the app polls it */
  orders: readonly StaffOrder[];
  server: string;
  onOpen: (orderId: string) => void;
  /** Only the admin fixes the shop's spot */
  canFixShop: boolean;
}

/**
 * "Mapa": tonight's deliveries on the map of Arrecifes, colored by how each one is going, the shop, and the drivers
 * who share where they are. Next to it, the list (the ones not on the map first, to locate them).
 */
export function MapScreen({ orders, server, onOpen, canFixShop }: MapScreenProps) {
  const [map, setMap] = useState<StaffMap | null>(null);
  const [filter, setFilter] = useState<Filter>('pendientes');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const streets = useStreets();

  useEffect(() => {
    let active = true;
    const load = () =>
      void window.ensushi.api('GET', '/api/local/mapa').then((response) => {
        if (active && response.status === 200) setMap(response.data as StaffMap);
      });
    load();
    const timer = window.setInterval(load, MAP_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const day = today();
  const deliveries = useMemo(
    () =>
      orders
        .filter((order) => order.deliveryMethod === 'delivery' && order.status !== 'rechazado' && shopDay(order.createdAt) === day)
        .filter((order) => filter === 'todos' || !order.deliveredAt)
        .sort((a, b) => (a.eta ?? '99').localeCompare(b.eta ?? '99') || a.number - b.number),
    [orders, filter, day],
  );
  const located = deliveries.filter(isLocated);
  const unlocated = deliveries.filter((order) => !isLocated(order));

  // Suggested trips for the confirmed deliveries that haven't left
  const trips = useMemo(() => tripsOf(orders, map, streets), [orders, map, streets]);
  const routes = useMemo(() => tripRoutes(trips, map, streets), [trips, map, streets]);
  const inTrip = useMemo(() => stopIndex(trips), [trips]);

  const pins = useMemo(() => {
    const list: MapPin[] = [];
    const shop = shopPin(map);
    if (shop) list.push(shop);
    for (const order of located) {
      const pin = orderPin(order);
      const stop = inTrip.get(order.id);
      if (pin) list.push(stop ? { ...pin, ring: tripColor(stop.trip), title: `${pin.title} · viaje del #${stop.trip.number}, parada ${stop.position}` } : pin);
    }
    for (const position of map?.drivers ?? []) list.push(driverPin(position));
    return list;
  }, [map, located, inTrip]);

  const selected = deliveries.find((order) => order.id === selectedId) ?? null;
  const counts = deliveries.reduce<Record<string, number>>((acc, order) => {
    const kind = deliveryKind(order);
    acc[kind] = (acc[kind] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="page" style={{ maxWidth: 'none' }}>
      <div className="page-head">
        <div>
          <h1>Mapa</h1>
          <p className="muted">
            {deliveries.length === 0
              ? filter === 'pendientes'
                ? 'No hay envíos para llevar.'
                : 'Hoy no hubo envíos.'
              : `${deliveries.length} ${deliveries.length === 1 ? 'envío' : 'envíos'}${unlocated.length > 0 ? ` · ${unlocated.length} sin ubicar` : ''}${
                  map && map.drivers.length > 0 ? ` · ${map.drivers.map((driver) => driver.driver).join(', ')} en la calle` : ''
                }`}
          </p>
        </div>
        <span className="end">
        <span className="seg" role="group" aria-label="Qué envíos">
          <button aria-pressed={filter === 'pendientes'} onClick={() => setFilter('pendientes')}>
            Por entregar
          </button>
          <button aria-pressed={filter === 'todos'} onClick={() => setFilter('todos')}>
            Todos los de hoy
          </button>
        </span>
        </span>
      </div>

      <div className="map-legend" aria-hidden="true">
        {(['pending', 'kitchen', 'way', 'done'] as const).map((kind) => (
          <span key={kind}>
            <i className={kind} />
            {KIND_LABELS[kind]}
            {counts[kind] ? ` (${counts[kind]})` : ''}
          </span>
        ))}
        <span>
          <i className="approx" />
          ubicación aproximada
        </span>
      </div>

      <div className="map-screen">
        <MapView
          server={server}
          pins={pins}
          routes={routes}
          activeRouteId={selectedId ? (inTrip.get(selectedId)?.trip.id ?? null) : null}
          selectedId={selectedId}
          onSelect={(id) => setSelectedId(id.startsWith('driver:') || id === 'local' ? null : id)}
          fitKey={`${filter}:${located.length > 0}:${map !== null}`}
          label="Mapa de los envíos de hoy"
        />
        <div className="map-side">
          {canFixShop && map?.shopPlace && <ShopPlace place={map.shopPlace} onSaved={(shopPlace) => setMap((current) => (current ? withShop(current, shopPlace) : current))} />}
          <TripList trips={trips} orders={orders} selectedId={selectedId} onPick={setSelectedId} />
          {unlocated.length > 0 && (
            <section className="block" style={{ gap: 10, padding: 14 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Sin ubicar en el mapa</h2>
              <p className="muted small" style={{ margin: 0 }}>
                El mapa no encontró la dirección. Abrí el pedido y pegá el link de Google Maps.
              </p>
              {unlocated.map((order) => (
                <button key={order.id} className="map-card" onClick={() => onOpen(order.id)}>
                  <span className="top">
                    <strong>
                      #{order.number} {order.customerName}
                    </strong>
                    <span className="small">Ubicar ›</span>
                  </span>
                  <span className="muted">{order.address}</span>
                </button>
              ))}
            </section>
          )}
          {located.map((order) => {
            const kind = deliveryKind(order);
            const isSelected = order.id === selectedId;
            return (
              <div key={order.id} className="map-card" aria-current={isSelected} onClick={() => setSelectedId(order.id)} role="button" tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') setSelectedId(order.id);
                }}
              >
                <span className="top">
                  <strong>
                    #{order.number} {order.customerName}
                  </strong>
                  <span className="small muted">{order.eta ? `sale ${order.eta}` : KIND_LABELS[kind]}</span>
                </span>
                <span>{order.address}</span>
                <span className="small muted">
                  {KIND_LABELS[kind]}
                  {order.driver ? ` · lo lleva ${order.driver}` : order.status === 'confirmado' ? ' · sin delivery' : ''}
                  {order.deliveredAt ? ` · ${formatTime(order.deliveredAt)}` : ''}
                  {order.place?.status !== 'confirmada' ? ' · aproximada' : ''}
                  {inTrip.get(order.id) ? ` · viaje del #${inTrip.get(order.id)?.trip.number}, parada ${inTrip.get(order.id)?.position}` : ''}
                </span>
                {isSelected && (
                  <>
                    <span className="small">{describeCollection(order)}</span>
                    <span className="inline" style={{ gap: 8 }}>
                      <button
                        className="btn sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpen(order.id);
                        }}
                      >
                        Ver pedido
                      </button>
                      {order.place?.mapsUrl && (
                        <button
                          className="btn sm ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            void window.ensushi.openLink(order.place?.mapsUrl ?? '');
                          }}
                        >
                          Google Maps
                        </button>
                      )}
                    </span>
                  </>
                )}
              </div>
            );
          })}
          {selected === null && located.length > 0 && <p className="muted small">Tocá un punto o un envío para ver el detalle.</p>}
        </div>
      </div>
    </div>
  );
}

type ShopPlaceInfo = NonNullable<StaffMap['shopPlace']>;

/** The map with the shop's spot just fixed: its pin moves right away, without waiting for the next poll */
const withShop = (map: StaffMap, place: ShopPlaceInfo): StaffMap => ({
  ...map,
  shopPlace: place,
  shop: place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng, address: place.address, status: place.status } : map.shop,
});

/**
 * "El local": where the map put the shop (searched by its address, like any delivery) and, if it's off, the exact
 * spot pasted from Google Maps
 */
function ShopPlace({ place, onSaved }: { place: ShopPlaceInfo; onSaved: (place: ShopPlaceInfo) => void }) {
  const confirmed = place.status === 'confirmada';
  const [open, setOpen] = useState(!confirmed);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!input.trim()) return;
    setBusy(true);
    setError(null);
    const action: PlaceAction = { address: place.address, action: 'confirmar', input };
    const response = await window.ensushi.api('POST', '/api/local/lugares', action);
    setBusy(false);
    if (response.status !== 200) {
      setError(errorOf(response, 'No se pudo guardar.'));
      return;
    }
    setInput('');
    setOpen(false);
    onSaved({ ...(response.data as StaffPlace), address: place.address });
  };

  return (
    <section className="block" style={{ gap: 10, padding: 14 }}>
      <div className="block-head">
        <h2 style={{ margin: 0, fontSize: 16 }}>El local</h2>
        {confirmed ? (
          <span className="tag confirmado">Confirmada{place.confirmedBy ? ` por ${place.confirmedBy}` : ''}</span>
        ) : (
          <span className="flag small">{place.lat === null ? 'No está en el mapa' : 'Aproximada'}</span>
        )}
      </div>
      <span className="muted small">{place.address}</span>
      {open ? (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            Si el punto del local está mal, buscalo en Google Maps, copiá el link (Compartir) o las coordenadas y pegalo acá.
          </p>
          <div className="inline">
            <input
              aria-label="Link o coordenadas del local en Google Maps"
              placeholder="Link de Google Maps o coordenadas"
              style={{ flex: 1, minWidth: 160 }}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void confirm();
              }}
            />
            <button className="btn primary sm" disabled={busy || !input.trim()} onClick={() => void confirm()}>
              {busy ? 'Guardando…' : 'Confirmar'}
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </>
      ) : (
        <span className="inline" style={{ gap: 8 }}>
          <button className="btn sm ghost" onClick={() => setOpen(true)}>
            Corregir ubicación
          </button>
        </span>
      )}
    </section>
  );
}
