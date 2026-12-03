import { connection } from 'next/server';

import { createClient, listClients } from '@/server/clients';
import { currentStaff, error, json, ordersByAppEnabled, readJson } from '@/server/http';

/** GET /api/local/clientes?q=: the saved clients (by name or phone digits), with their numbers */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  return json(await listClients(new URL(request.url).searchParams.get('q') ?? ''));
}

/** POST /api/local/clientes { name, phone }: save a client; the orders with that phone become theirs */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const result = await createClient(await readJson(request));
  return result.ok ? json(result.client, 201) : error(result.error, result.status);
}
