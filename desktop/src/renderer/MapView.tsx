import L from 'leaflet';
import { useEffect, useRef } from 'react';

import { MAP_ATTRIBUTION, MAP_BOUNDS, MAP_CENTER, MAX_ZOOM, MIN_ZOOM, tileTemplate } from '../../../src/lib/mapTiles';

/** How a point looks: the shop, a delivery by how it's going, a driver, or "you" on the driver's phone */
export type PinKind = 'shop' | 'pending' | 'kitchen' | 'way' | 'done' | 'driver' | 'me';

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  kind: PinKind;
  /** Short text inside the pin: the order number, the driver's initial */
  label: string;
  /** Read aloud and on hover */
  title: string;
  /** Located by the search, not confirmed by hand: drawn with a dashed edge */
  approximate?: boolean;
  /** Color of the suggested trip it's in: drawn as the pin's edge */
  ring?: string;
}

/** A suggested trip's line: the shop, then each stop in order */
export interface MapRoute {
  id: string;
  color: string;
  points: readonly { lat: number; lng: number }[];
}

interface MapViewProps {
  /** The server the tiles come from ('' = same origin, the browser version) */
  server: string;
  pins: readonly MapPin[];
  /** Lines drawn under the pins (suggested trips) */
  routes?: readonly MapRoute[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Changing it fits the view to the pins again (first load, another filter); moving the map by hand stays otherwise */
  fitKey?: string;
  /** Accessible name of the map */
  label: string;
  className?: string;
}

const NO_ROUTES: readonly MapRoute[] = [];

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const iconOf = (pin: MapPin, selected: boolean): L.DivIcon => {
  const classes = ['pin', `pin--${pin.kind}`, pin.approximate ? 'pin--approx' : '', selected ? 'pin--selected' : ''].filter(Boolean).join(' ');
  const round = pin.kind === 'driver' || pin.kind === 'me';
  const size: [number, number] = pin.kind === 'shop' ? [64, 30] : round ? [34, 34] : [40, 40];
  const anchor: [number, number] = pin.kind === 'shop' ? [32, 15] : round ? [17, 17] : [20, 40];
  return L.divIcon({
    className: 'pin-wrap',
    html: `<div class="${classes}"${pin.ring ? ` style="border-color:${escape(pin.ring)};border-width:3px"` : ''} title="${escape(pin.title)}"><span>${escape(pin.label)}</span></div>`,
    iconSize: size,
    iconAnchor: anchor,
  });
};

/**
 * A Leaflet map of Arrecifes with pins. The tiles come from OpenStreetMap through our server (`/api/mapa`), with the
 * attribution OSM asks for always visible.
 */
export function MapView({ server, pins, routes = NO_ROUTES, selectedId = null, onSelect, fitKey = '', label, className }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const lines = useRef<L.LayerGroup | null>(null);
  const fitted = useRef<string | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  // The map, once
  useEffect(() => {
    if (!container.current || map.current) return;
    const created = L.map(container.current, {
      center: MAP_CENTER,
      zoom: 14,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      maxBounds: L.latLngBounds([MAP_BOUNDS.south, MAP_BOUNDS.west], [MAP_BOUNDS.north, MAP_BOUNDS.east]).pad(0.1),
      zoomControl: true,
      attributionControl: true,
    });
    created.attributionControl.setPrefix(false);
    L.tileLayer(tileTemplate(server), { minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, attribution: MAP_ATTRIBUTION, crossOrigin: false }).addTo(created);
    lines.current = L.layerGroup().addTo(created);
    layer.current = L.layerGroup().addTo(created);
    map.current = created;
    // A panel that appears or changes size: Leaflet measures again
    const observer = new ResizeObserver(() => created.invalidateSize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      created.remove();
      map.current = null;
      layer.current = null;
      lines.current = null;
      fitted.current = null;
    };
  }, [server]);

  // The pins, every time they change
  useEffect(() => {
    const group = layer.current;
    const current = map.current;
    if (!group || !current) return;
    group.clearLayers();
    for (const pin of pins) {
      const marker = L.marker([pin.lat, pin.lng], {
        icon: iconOf(pin, pin.id === selectedId),
        title: pin.title,
        alt: pin.title,
        keyboard: true,
        riseOnHover: true,
        zIndexOffset: pin.id === selectedId ? 1000 : pin.kind === 'driver' || pin.kind === 'me' ? 500 : pin.kind === 'shop' ? -100 : 0,
      });
      marker.on('click', () => select.current?.(pin.id));
      marker.addTo(group);
    }
    if (fitted.current !== fitKey && pins.length > 0) {
      fitted.current = fitKey;
      if (pins.length === 1) current.setView([pins[0]!.lat, pins[0]!.lng], 16);
      else current.fitBounds(L.latLngBounds(pins.map((pin) => [pin.lat, pin.lng] as [number, number])).pad(0.2), { maxZoom: 16 });
    }
  }, [pins, selectedId, fitKey]);

  // The trips' lines, every time they change
  useEffect(() => {
    const group = lines.current;
    if (!group) return;
    group.clearLayers();
    for (const route of routes) {
      if (route.points.length < 2) continue;
      L.polyline(
        route.points.map((point) => [point.lat, point.lng] as [number, number]),
        { color: route.color, weight: 5, opacity: 0.85, lineCap: 'round', lineJoin: 'round', interactive: false },
      ).addTo(group);
    }
  }, [routes]);

  // The chosen pin comes into view
  useEffect(() => {
    const pin = pins.find((candidate) => candidate.id === selectedId);
    if (pin && map.current && !map.current.getBounds().pad(-0.1).contains([pin.lat, pin.lng])) {
      map.current.panTo([pin.lat, pin.lng]);
    }
    // only when the selection changes
  }, [selectedId]);

  return <div ref={container} className={className ? `map ${className}` : 'map'} role="region" aria-label={label} />;
}
