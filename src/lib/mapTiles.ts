/**
 * The map's tiles come from OpenStreetMap through our server (`/api/mapa/z/x/y.png`): visitors don't talk to a third
 * party, the tiles are cached (OSM's usage policy asks for it) and only the area around Arrecifes is served, so the
 * route isn't an open proxy. No imports: the shop's app uses it too.
 */

/** The area the map serves: Arrecifes and its surroundings */
export const MAP_BOUNDS = { south: -34.3, west: -60.4, north: -33.85, east: -59.8 } as const;

/** Arrecifes' center, until the shop's spot is known */
export const MAP_CENTER: [number, number] = [-34.0645, -60.1035];

export const MIN_ZOOM = 11;
export const MAX_ZOOM = 18;

/** Required by OpenStreetMap, always visible on the map */
export const MAP_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

/** The tile template for Leaflet, on the given server ('' = same origin) */
export const tileTemplate = (server = ''): string => `${server.replace(/\/$/, '')}/api/mapa/{z}/{x}/{y}.png`;

const lngToTile = (lng: number, zoom: number) => Math.floor(((lng + 180) / 360) * 2 ** zoom);
const latToTile = (lat: number, zoom: number) => {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** zoom);
};

/** Whether the tile is one the map serves (zoom and area) */
export const isServedTile = (z: number, x: number, y: number): boolean => {
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < MIN_ZOOM || z > MAX_ZOOM) return false;
  return (
    x >= lngToTile(MAP_BOUNDS.west, z) &&
    x <= lngToTile(MAP_BOUNDS.east, z) &&
    y >= latToTile(MAP_BOUNDS.north, z) &&
    y <= latToTile(MAP_BOUNDS.south, z)
  );
};
