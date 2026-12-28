/**
 * Where a delivery address is: the key it's saved under, coordinates pasted from Google Maps and the link to open it.
 * No imports: the shop's app (desktop/) includes this file as is.
 */

export interface Coordinates {
  lat: number;
  lng: number;
}

/** "Belgrano 450, Dpto. B" and "belgrano 450 dpto b" are saved as the same place */
export const placeKey = (address: string): string =>
  address
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

/** Argentina, loosely: anything outside is a typo (swapped or positive numbers) */
const inArgentina = ({ lat, lng }: Coordinates): boolean => lat >= -56 && lat <= -21 && lng >= -74 && lng <= -53;

const NUMBER = '(-?\\d{1,3}\\.\\d+)';

/**
 * Coordinates out of what someone pasted from Google Maps: "-34.0642, -60.1031", a link with "@-34.06,-60.10",
 * "q=-34.06,-60.10" or "!3d-34.06!4d-60.10". null if there are none (or they aren't in Argentina).
 */
export const parseCoordinates = (text: string): Coordinates | null => {
  const decoded = (() => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  })();
  const patterns = [
    new RegExp(`!3d${NUMBER}!4d${NUMBER}`),
    new RegExp(`@${NUMBER},\\s*${NUMBER}`),
    new RegExp(`[?&](?:q|query|ll|center|destination)=${NUMBER},\\s*${NUMBER}`),
    new RegExp(`^\\s*${NUMBER}\\s*[,; ]\\s*${NUMBER}\\s*$`),
  ];
  for (const pattern of patterns) {
    const match = decoded.match(pattern);
    if (!match?.[1] || !match[2]) continue;
    const point = { lat: Number(match[1]), lng: Number(match[2]) };
    if (inArgentina(point)) return point;
  }
  return null;
};

/** Google Maps on the point if there is one, otherwise searching the address in the shop's town */
export const mapsLink = (point: Coordinates | null, address: string, town: string): string =>
  point
    ? `https://www.google.com/maps/search/?api=1&query=${point.lat.toFixed(6)},${point.lng.toFixed(6)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${address}, ${town}`)}`;
