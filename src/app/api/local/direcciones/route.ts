import { connection } from 'next/server';

import { isShopAddress, listAddressesToLocate, renameAddress } from '@/server/addresses';
import { currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';

/** GET /api/local/direcciones: the saved clients' delivery addresses not confirmed on the map yet (AddressesToLocate) */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const staff = await currentStaffUser(request);
  if (!staff || staff.role === 'delivery') return error('Sesión vencida.', 401);
  return json(await listAddressesToLocate());
}

/** POST /api/local/direcciones { from, to, clientId? }: fixes how an address is written in the orders (AddressRename) */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const staff = await currentStaffUser(request);
  if (!staff || staff.role === 'delivery') return error('Sesión vencida.', 401);
  const body = await readJson(request);
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const from = typeof record.from === 'string' ? record.from : '';
  const to = typeof record.to === 'string' ? record.to : '';
  const clientId = typeof record.clientId === 'string' && record.clientId ? record.clientId : null;
  if (isShopAddress(from)) return error('Esa es la dirección del local.', 400);
  const result = await renameAddress(from, to, clientId);
  return result.ok ? json({ place: result.place, orders: result.orders }) : error(result.error, result.status);
}
