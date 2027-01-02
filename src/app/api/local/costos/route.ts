import { connection } from 'next/server';

import { ADMIN_ONLY_COSTS, getCosts, saveCosts } from '@/server/costs';
import { currentStaffUser, error, json, ordersByAppEnabled, readJson, requestDate } from '@/server/http';

/** GET /api/local/costos (admin): what each dish costs, the ingredients and the recipes */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_COSTS, 403);
  return json(await getCosts(requestDate(new URL(request.url).searchParams.get('ahora'))));
}

/** POST /api/local/costos (admin): a `CostAction`; answers with everything worked out again */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_COSTS, 403);
  const date = requestDate(new URL(request.url).searchParams.get('ahora'));
  const result = await saveCosts(await readJson(request), user.username, date);
  return result.ok ? json(result.costs) : error(result.error, result.status);
}
