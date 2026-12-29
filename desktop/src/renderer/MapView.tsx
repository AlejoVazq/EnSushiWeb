import L from 'leaflet';
import { useEffect, useRef } from 'react';

import { separateLines, type XY } from '../../../src/lib/lanes';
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

type Line = readonly { lat: number; lng: number }[];

/** A suggested trip's line, from the shop through each stop in order */
export interface MapRoute {
  id: string;
  color: string;
  /** By the streets, one line per stop */
  streets: readonly Line[];
  /** Straight and dashed: from a street to a door, or a stretch whose streets aren't known */
  straight: readonly Line[];
}

interface MapViewProps {
  /** The server the tiles come from ('' = same origin, the browser version) */
  server: string;
  pins: readonly MapPin[];
  /** Lines drawn under the pins (suggested trips) */
  routes?: readonly MapRoute[];
  /** The trip to bring forward; the others fade */
  activeRouteId?: string | null;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Changing it fits the view to the pins again (first load, another filter); moving the map by hand stays otherwise */
  fitKey?: string;
  /** Accessible name of the map */
  label: string;
  className?: string;
}

const NO_ROUTES: readonly MapRoute[] = [];

/** An arrow this often along a line, at the zoom where a block is easy to see */
const ARROW_EVERY_PX = 110;

/** Trips on the same street are drawn this far apart */
const LANE_PX = 8;

/** Between the lines (400) and the pins (600) */
const ARROW_PANE = 'route-arrows';

const latLngs = (line: Line) => line.map((point) => [point.lat, point.lng] as [number, number]);

/** Small arrows along the lines: which way the trip goes (it may use the same street twice) */
const addArrows = (map: L.Map, group: L.LayerGroup, lines: readonly (readonly XY[])[], zoom: number) => {
  let untilNext = ARROW_EVERY_PX / 2;
  for (const line of lines) {
    for (let i = 1; i < line.length; i += 1) {
      const a = L.point(line[i - 1]!);
      const b = L.point(line[i]!);
      const length = a.distanceTo(b);
      const degrees = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      let at = untilNext;
      for (; at <= length; at += ARROW_EVERY_PX) {
        const spot = map.unproject(a.add(b.subtract(a).multiplyBy(at / length)), zoom);
        L.marker(spot, {
          icon: L.divIcon({
            className: 'route-arrow',
            html: `<svg viewBox="0 0 12 12" width="12" height="12" style="transform:rotate(${degrees.toFixed(0)}deg)"><path d="M4 2.5 8 6 4 9.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
            iconSize: [12, 12],
            iconAnchor: [6, 6],
          }),
          pane: ARROW_PANE,
          interactive: false,
          keyboard: false,
        }).addTo(group);
      }
      untilNext = at - length;
    }
  }
};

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
export function MapView({ server, pins, routes = NO_ROUTES, activeRouteId = null, selectedId = null, onSelect, fitKey = '', label, className }: MapViewProps) {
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
    created.createPane(ARROW_PANE).style.zIndex = '450';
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
      else current.fitBounds(L.latLngBounds(pins.map((pin) => [pin.lat, pin.lng] as [number, number])).pad(0.1), { maxZoom: 16 });
    }
  }, [pins, selectedId, fitKey]);

  // The trips' lines, every time they change; the arrows again at each zoom, to keep them evenly apart
  useEffect(() => {
    const group = lines.current;
    const current = map.current;
    if (!group || !current) return;
    const active = routes.some((route) => route.id === activeRouteId) ? activeRouteId : null;
    // The chosen trip last: over the others
    const ordered = [...routes].sort((a, b) => Number(a.id === active) - Number(b.id === active));
    const draw = () => {
      group.clearLayers();
      // In pixels of this zoom, so trips on the same street go side by side
      const zoom = current.getZoom();
      const lanes = separateLines(
        routes.map((route) => ({ id: route.id, lines: route.streets.map((line) => line.map((point) => current.project(point, zoom))) })),
        LANE_PX,
      );
      for (const route of ordered) {
        const lines = lanes.get(route.id) ?? [];
        const streets = lines.map((line) => line.map((point) => current.unproject(L.point(point), zoom)));
        const faded = active !== null && route.id !== active;
        const shared = { lineCap: 'round', lineJoin: 'round', interactive: false } as const;
        for (const line of route.straight) {
          L.polyline(latLngs(line), { ...shared, color: route.color, weight: 3, dashArray: '2 8', opacity: faded ? 0.3 : 0.9 }).addTo(group);
        }
        // A white edge under each line, so it reads over the map and over another trip
        if (!faded) for (const line of streets) L.polyline(line, { ...shared, color: '#fff', weight: 9, opacity: 0.9 }).addTo(group);
        for (const line of streets) L.polyline(line, { ...shared, color: route.color, weight: 6, opacity: faded ? 0.3 : 1 }).addTo(group);
        if (!faded) addArrows(current, group, lines, zoom);
      }
    };
    draw();
    current.on('zoomend', draw);
    return () => {
      current.off('zoomend', draw);
    };
  }, [routes, activeRouteId]);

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
