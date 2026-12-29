import { formatMeters, nowMinutesOf, planTrips, streetMeters, suggestTrip, type Distance, type Point, type RouteStop, type Trip, type TripSuggestion } from '../../../src/lib/routes';
import type { Streets } from '../../../src/lib/streets';
import type { StaffMap, StaffOrder } from '../../../src/types/pedidos';
import { shopDay, today } from '../shared/ventas';

import type { MapRoute } from './MapView';

/** Trip colors on the map: none of them is a status color (grafito, gray, turquoise) */
const TRIP_COLORS = ['#cc1222', '#d9730d', '#7b4bb7', '#2f6fd0', '#c2185b', '#6b8e23'] as const;

/** A door farther than this from its street gets a dashed line to it */
const DOOR_GAP_M = 30;

/** A trip's color comes from its first order's number, so it doesn't change when another trip appears */
export const tripColor = (trip: Trip): string => TRIP_COLORS[trip.number % TRIP_COLORS.length]!;

/** By the real streets; estimated while they load, or for a spot outside the town's network */
const distanceBy =
  (streets: Streets | null): Distance =>
  (from, to) =>
    streets?.meters(from, to) ?? streetMeters(from, to);

const shopPoint = (map: StaffMap | null) => (map?.shop ? { lat: map.shop.lat, lng: map.shop.lng } : null);

/** A delivery as a stop to place in a trip: today's, confirmed, not out yet, on the map and with a time */
const routeStopOf = (order: StaffOrder, day: string): RouteStop | null => {
  if (order.deliveryMethod !== 'delivery' || order.status !== 'confirmado' || order.outAt || order.deliveredAt) return null;
  if (shopDay(order.createdAt) !== day || !order.eta || !order.place || order.place.lat === null || order.place.lng === null) return null;
  return { id: order.id, number: order.number, eta: order.eta, driver: order.driver, lat: order.place.lat, lng: order.place.lng };
};

/** Tonight's suggested trips for these orders (empty until the shop's spot is known) */
export const tripsOf = (orders: readonly StaffOrder[], map: StaffMap | null, streets: Streets | null): Trip[] => {
  const shop = shopPoint(map);
  if (!shop) return [];
  const day = today();
  return planTrips(
    shop,
    orders.map((order) => routeStopOf(order, day)).filter((stop): stop is RouteStop => stop !== null),
    distanceBy(streets),
  );
};

/** The trip a not-yet-confirmed delivery could join, or why there's none */
export type SuggestionResult = { kind: 'trip'; suggestion: TripSuggestion } | { kind: 'unlocated' } | { kind: 'none' };

export const suggestionFor = (order: StaffOrder, orders: readonly StaffOrder[], map: StaffMap | null, streets: Streets | null, now: Date): SuggestionResult => {
  const shop = shopPoint(map);
  if (order.deliveryMethod !== 'delivery' || order.status !== 'nuevo' || !shop) return { kind: 'none' };
  if (!order.place || order.place.lat === null || order.place.lng === null) return { kind: 'unlocated' };
  const day = today();
  const stops = orders.map((other) => routeStopOf(other, day)).filter((stop): stop is RouteStop => stop !== null);
  const candidate = { id: order.id, number: order.number, driver: order.driver, lat: order.place.lat, lng: order.place.lng };
  const suggestion = suggestTrip(shop, stops, candidate, nowMinutesOf(now), distanceBy(streets));
  return suggestion ? { kind: 'trip', suggestion } : { kind: 'none' };
};

/** The lines to draw: shop → each stop in order, by the streets (straight and dashed where they aren't known) */
export const tripRoutes = (trips: readonly Trip[], map: StaffMap | null, streets: Streets | null): MapRoute[] => {
  const shop = shopPoint(map);
  if (!shop) return [];
  return trips.map((trip) => {
    const streetLines: Point[][] = [];
    const straightLines: Point[][] = [];
    let from: Point = shop;
    for (const { lat, lng } of trip.stops) {
      const to = { lat, lng };
      const route = streets?.route(from, to);
      if (route) {
        streetLines.push(route.points);
        // From the street to the door, when it isn't right there
        for (const [door, street] of [[from, route.points[0]!], [to, route.points[route.points.length - 1]!]] as const) {
          if (streetMeters(door, street) > DOOR_GAP_M) straightLines.push([door, street]);
        }
      } else straightLines.push([from, to]);
      from = to;
    }
    return { id: trip.id, color: tripColor(trip), streets: streetLines, straight: straightLines };
  });
};

/** Which trip and stop each order is in, for the pins' titles and the cards */
export const stopIndex = (trips: readonly Trip[]): Map<string, { trip: Trip; position: number }> => {
  const index = new Map<string, { trip: Trip; position: number }>();
  for (const trip of trips) trip.stops.forEach((stop, position) => index.set(stop.id, { trip, position: position + 1 }));
  return index;
};

interface TripListProps {
  trips: readonly Trip[];
  orders: readonly StaffOrder[];
  /** Tapping a stop */
  onPick: (orderId: string) => void;
  selectedId?: string | null;
}

/** "Viajes sugeridos": each trip with its color, time, stops in order and why they go together */
export function TripList({ trips, orders, onPick, selectedId = null }: TripListProps) {
  if (trips.length === 0) return null;
  const byId = new Map(orders.map((order) => [order.id, order]));
  return (
    <section className="block trips" style={{ gap: 10, padding: 14 }} aria-label="Viajes sugeridos">
      <div>
        <h2 style={{ margin: 0, fontSize: 16 }}>Viajes sugeridos</h2>
        <p className="muted small" style={{ margin: '4px 0 0' }}>
          Una ayuda para repartir: hasta 4 por viaje, cerca y a horas parecidas. Lo deciden ustedes.
        </p>
      </div>
      {trips.map((trip) => (
        <div key={trip.id} className="trip" style={{ borderLeftColor: tripColor(trip) }}>
          <span className="top">
            <strong>
              Viaje del #{trip.number} · {trip.eta}
            </strong>
            <span className="small muted">
              {trip.stops.length} {trip.stops.length === 1 ? 'envío' : 'envíos'} · {formatMeters(trip.meters)}
              {trip.driver ? ` · ${trip.driver}` : ''}
            </span>
          </span>
          <ol className="trip-stops">
            {trip.stops.map((stop) => {
              const order = byId.get(stop.id);
              return (
                <li key={stop.id}>
                  <button className="trip-stop" aria-current={stop.id === selectedId} onClick={() => onPick(stop.id)}>
                    <strong>#{stop.number}</strong> {order?.address ?? ''}
                    {stop.eta !== trip.eta ? <span className="muted"> · {stop.eta}</span> : null}
                  </button>
                </li>
              );
            })}
          </ol>
          <span className="small muted">{trip.reason}</span>
        </div>
      ))}
    </section>
  );
}
