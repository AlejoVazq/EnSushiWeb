import { connection } from 'next/server';

import { ADMIN_ONLY_SALES, currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { listSales } from '@/server/orders';

/** GET /api/local/ventas?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (admin): the confirmed orders of those days */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_SALES, 403);
  const params = new URL(request.url).searchParams;
  const result = await listSales(params.get('desde') ?? '', params.get('hasta') ?? '');
  return result.ok ? json(result.orders) : error(result.error, 400);
}

/** POST /api/local/ventas { desde, hasta } (admin): the confirmed orders of those days ("AAAA-MM-DD"). A `pin` sent by apps up to 0.8.0 is ignored */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_SALES, 403);
  const body = await readJson(request);
  const field = (name: string): unknown => (typeof body === 'object' && body !== null && name in body ? (body as Record<string, unknown>)[name] : null);
  const from = field('desde');
  const to = field('hasta');
  const result = await listSales(typeof from === 'string' ? from : '', typeof to === 'string' ? to : '');
  return result.ok ? json(result.orders) : error(result.error, 400);
}
