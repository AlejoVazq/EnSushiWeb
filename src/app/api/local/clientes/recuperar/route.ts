import { connection } from 'next/server';

import { listToRecover } from '@/server/clients';
import { currentStaff, error, json, ordersByAppEnabled } from '@/server/http';

/** GET /api/local/clientes/recuperar: regulars who haven't ordered in more than 2 weeks */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  return json(await listToRecover());
}
