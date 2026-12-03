import { connection } from 'next/server';

import { getClient, updateClient } from '@/server/clients';
import { currentStaff, error, json, ordersByAppEnabled, readJson } from '@/server/http';

/** GET /api/local/clientes/[id]: a client's numbers, what they order most and their last orders */
export async function GET(request: Request, { params }: RouteContext<'/api/local/clientes/[id]'>) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const client = await getClient((await params).id);
  return client ? json(client) : error('No existe ese cliente.', 404);
}

/** PATCH /api/local/clientes/[id] { name?, phone? } */
export async function PATCH(request: Request, { params }: RouteContext<'/api/local/clientes/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const result = await updateClient((await params).id, await readJson(request));
  return result.ok ? json(result.client) : error(result.error, result.status);
}
