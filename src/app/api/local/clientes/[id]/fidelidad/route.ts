import { createLoyaltyCode } from '@/server/clients';
import { currentStaffUser, error, json, ordersByAppEnabled, readJson, requestDate } from '@/server/http';

/** POST /api/local/clientes/[id]/fidelidad { percent, days, section }: a code for that client only (LoyaltyResult) */
export async function POST(request: Request, { params }: RouteContext<'/api/local/clientes/[id]/fidelidad'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const staff = await currentStaffUser(request);
  if (!staff || staff.role === 'delivery') return error('Sesión vencida.', 401);
  const body = await readJson(request);
  const ahora = typeof body === 'object' && body !== null && 'ahora' in body ? body.ahora : null;
  const result = await createLoyaltyCode((await params).id, body, staff, requestDate(ahora));
  return result.ok ? json(result.result) : error(result.error, result.status);
}
