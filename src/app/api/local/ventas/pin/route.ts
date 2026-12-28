import { connection } from 'next/server';

import { ADMIN_ONLY_SALES, currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { checkSalesPin, isSalesPinSet } from '@/server/salesPin';

/** GET /api/local/ventas/pin: whether Ventas asks for a PIN ({ required }) */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_SALES, 403);
  return json({ required: await isSalesPinSet() });
}

/** POST /api/local/ventas/pin { pin }: checks the PIN before showing Ventas */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_SALES, 403);
  const staffId = user.id;
  const body = await readJson(request);
  const pin = typeof body === 'object' && body !== null && 'pin' in body ? body.pin : null;
  const result = await checkSalesPin(staffId, pin);
  return result.ok ? json({ ok: true }) : error(result.error, result.status);
}
