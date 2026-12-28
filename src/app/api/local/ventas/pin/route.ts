import { connection } from 'next/server';

import { ADMIN_ONLY_SALES, currentStaffUser, error, json, ordersByAppEnabled } from '@/server/http';

/**
 * Ventas had a PIN up to app 0.8.0; now only the admin gets in, with their own user. These answers keep the installed
 * 0.8.0 apps working until they update: no PIN is ever asked for.
 */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_SALES, 403);
  return json({ required: false });
}

export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_SALES, 403);
  return json({ ok: true });
}
