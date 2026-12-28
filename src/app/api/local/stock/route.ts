import { connection } from 'next/server';

import { currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { getStock, loadStock, setStockAlert } from '@/server/stock';

const ADMIN_ONLY = 'Stock es solo para el administrador.';

/** GET /api/local/stock (admin): each supply, what's left and its alert, and the last moves */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY, 403);
  return json(await getStock());
}

/** POST /api/local/stock (admin): { supply, kind: 'compra', quantity } or { supply, kind: 'ajuste', count, note } */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY, 403);
  const result = await loadStock(await readJson(request), user.username);
  return result.ok ? json(result.stock) : error(result.error, result.status);
}

/** PATCH /api/local/stock (admin): { supply, minAlert } */
export async function PATCH(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY, 403);
  const result = await setStockAlert(await readJson(request));
  return result.ok ? json(result.stock) : error(result.error, result.status);
}
