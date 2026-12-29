import { addClientAddress, removeClientAddress } from '@/server/clients';
import { currentStaff, error, json, ordersByAppEnabled, readJson } from '@/server/http';

const addressOf = (body: unknown): unknown => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>).address : undefined);

/** POST /api/local/clientes/[id]/direcciones { address }: an address loaded by hand on the client */
export async function POST(request: Request, { params }: RouteContext<'/api/local/clientes/[id]/direcciones'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const result = await addClientAddress((await params).id, addressOf(await readJson(request)));
  return result.ok ? json({ ok: true }) : error(result.error, result.status);
}

/** DELETE /api/local/clientes/[id]/direcciones { address }: takes away one loaded by hand */
export async function DELETE(request: Request, { params }: RouteContext<'/api/local/clientes/[id]/direcciones'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const result = await removeClientAddress((await params).id, addressOf(await readJson(request)));
  return result.ok ? json({ ok: true }) : error(result.error, result.status);
}
