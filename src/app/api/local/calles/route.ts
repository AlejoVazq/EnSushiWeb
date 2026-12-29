import { connection } from 'next/server';

import network from '@/data/calles.json';
import { currentStaffUser, error, json, ordersByAppEnabled } from '@/server/http';
import type { StreetNetwork } from '@/lib/streets';

/** GET /api/local/calles: Arrecifes' streets, for the app to trace the trips (asked once each time it opens) */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaffUser(request))) return error('Sesión vencida.', 401);
  const streets: StreetNetwork = network;
  return json(streets);
}
