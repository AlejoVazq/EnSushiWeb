import { connection } from 'next/server';

import { BUSINESS } from '@/config/business';
import { freshPositions } from '@/server/driverPositions';
import { currentStaffUser, error, json, ordersByAppEnabled } from '@/server/http';
import { locate } from '@/server/places';
import type { StaffMap } from '@/types/pedidos';

/** GET /api/local/mapa: where the shop is and the drivers out right now (the deliveries come with the order list) */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  const [place, drivers] = await Promise.all([locate(BUSINESS.pickup.address), freshPositions()]);
  const shop =
    place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng, address: BUSINESS.pickup.address, status: place.status } : null;
  const map: StaffMap = { shop, shopPlace: { ...place, address: BUSINESS.pickup.address }, drivers };
  return json(map);
}
