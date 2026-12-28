'use client';

import 'leaflet/dist/leaflet.css';

import type { LatLngTuple, Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useRef } from 'react';

import { MAP_ATTRIBUTION, MAP_BOUNDS, MAP_CENTER, MAX_ZOOM, MIN_ZOOM, tileTemplate } from '@/lib/mapTiles';
import type { DeliveryTracking } from '@/types/pedidos';

/** Line drawings for the two pins (after Lucide, ISC license) */
const BIKE_SVG =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>';
const HOME_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

/**
 * The customer's map while the order is on its way: their home and the driver, who moves as the page asks again.
 * Leaflet loads only here (it needs the browser), and the tiles come through our server.
 */
export function TrackingMap({ tracking }: { tracking: DeliveryTracking }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const driverMarker = useRef<Marker | null>(null);
  const homeMarker = useRef<Marker | null>(null);
  const leaflet = useRef<typeof import('leaflet') | null>(null);
  // Once the customer moves the map by hand, it stops following the driver
  const touched = useRef(false);
  const latest = useRef(tracking);

  const place = () => {
    const L = leaflet.current;
    const current = map.current;
    if (!L || !current) return;
    const { driver, destination } = latest.current;
    const icon = (className: string, svg: string) => L.divIcon({ className: 'track-pin-wrap', html: `<div class="track-pin ${className}">${svg}</div>`, iconSize: [38, 38], iconAnchor: [19, 19] });
    if (destination) {
      const point: LatLngTuple = [destination.lat, destination.lng];
      if (homeMarker.current) homeMarker.current.setLatLng(point);
      else homeMarker.current = L.marker(point, { icon: icon('track-pin--home', HOME_SVG), title: 'Tu casa', alt: 'Tu casa', keyboard: false }).addTo(current);
    }
    if (driver) {
      const point: LatLngTuple = [driver.lat, driver.lng];
      if (driverMarker.current) driverMarker.current.setLatLng(point);
      else driverMarker.current = L.marker(point, { icon: icon('track-pin--driver', BIKE_SVG), title: 'El delivery', alt: 'El delivery', keyboard: false, zIndexOffset: 500 }).addTo(current);
    } else if (driverMarker.current) {
      driverMarker.current.remove();
      driverMarker.current = null;
    }
    if (touched.current) return;
    const points: LatLngTuple[] = [driver, destination].flatMap((spot) => (spot ? [[spot.lat, spot.lng] as LatLngTuple] : []));
    if (points.length === 2) current.fitBounds(L.latLngBounds(points).pad(0.35), { maxZoom: 17, animate: true });
    else if (points.length === 1) current.setView(points[0]!, 16, { animate: true });
  };

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then((L) => {
      if (cancelled || !container.current || map.current) return;
      leaflet.current = L;
      const created = L.map(container.current, {
        center: MAP_CENTER,
        zoom: 15,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
        maxBounds: L.latLngBounds([MAP_BOUNDS.south, MAP_BOUNDS.west], [MAP_BOUNDS.north, MAP_BOUNDS.east]).pad(0.1),
        scrollWheelZoom: false,
      });
      created.attributionControl.setPrefix(false);
      L.tileLayer(tileTemplate(), { minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, attribution: MAP_ATTRIBUTION }).addTo(created);
      created.on('dragstart', () => {
        touched.current = true;
      });
      map.current = created;
      place();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      driverMarker.current = null;
      homeMarker.current = null;
    };
    // the map is made once; `place` reads the latest tracking from a ref
  }, []);

  // Every answer of the server: the pins move (the map may still be loading: it places them when ready)
  useEffect(() => {
    latest.current = tracking;
    place();
  }, [tracking]);

  return <div ref={container} role="img" aria-label="Mapa con tu casa y el delivery en camino" className="h-72 w-full overflow-hidden rounded-xl border border-hairline bg-sumi-2" />;
}
