import type { DriverPosition, StaffMap, StaffOrder } from '../../../src/types/pedidos';

import type { MapPin, PinKind } from './MapView';

/** How a delivery is going, as the map colors it */
export const deliveryKind = (order: StaffOrder): Exclude<PinKind, 'shop' | 'driver' | 'me'> => {
  if (order.status === 'nuevo') return 'pending';
  if (order.deliveredAt) return 'done';
  if (order.outAt) return 'way';
  return 'kitchen';
};

export const KIND_LABELS: Record<Exclude<PinKind, 'shop' | 'driver' | 'me'>, string> = {
  pending: 'por responder',
  kitchen: 'en cocina',
  way: 'en camino',
  done: 'entregado',
};

/** Whether the delivery has a spot on the map (found by the search or confirmed by hand) */
export const isLocated = (order: StaffOrder): boolean => order.place !== null && order.place.lat !== null && order.place.lng !== null;

/** A delivery's pin, or null if its address isn't on the map */
export const orderPin = (order: StaffOrder): MapPin | null => {
  if (!order.place || order.place.lat === null || order.place.lng === null) return null;
  const kind = deliveryKind(order);
  return {
    id: order.id,
    lat: order.place.lat,
    lng: order.place.lng,
    kind,
    label: String(order.number),
    title: `#${order.number} ${order.customerName} · ${order.address ?? ''} · ${KIND_LABELS[kind]}`,
    approximate: order.place.status !== 'confirmada',
  };
};

export const shopPin = (map: StaffMap | null): MapPin | null =>
  map?.shop ? { id: 'local', lat: map.shop.lat, lng: map.shop.lng, kind: 'shop', label: 'Local', title: `El local · ${map.shop.address}` } : null;

export const driverPin = (position: DriverPosition): MapPin => ({
  id: `driver:${position.driver}`,
  lat: position.lat,
  lng: position.lng,
  kind: 'driver',
  label: position.driver.charAt(0).toUpperCase(),
  title: `${position.driver} · ubicación de las ${new Date(position.updatedAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`,
});
