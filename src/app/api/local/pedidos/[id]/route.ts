import { currentStaff, error, json, ordersByAppEnabled, readJson, requestDate } from '@/server/http';
import { updateManualOrder } from '@/server/manualOrders';
import { applyStaffAction } from '@/server/orders';

/** PATCH /api/local/pedidos/[id]: confirm with a time, reject with a reason, mark as printed, or split a mixed payment */
export async function PATCH(request: Request, { params }: RouteContext<'/api/local/pedidos/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const result = await applyStaffAction((await params).id, await readJson(request));
  return result.ok ? json(result.order) : error(result.error, result.status);
}

/** PUT /api/local/pedidos/[id]: an order loaded by hand, edited while it's still "nuevo" (same body as POST /api/local/pedidos) */
export async function PUT(request: Request, { params }: RouteContext<'/api/local/pedidos/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const body = await readJson(request);
  const ahora = typeof body === 'object' && body !== null && 'ahora' in body ? body.ahora : null;
  const result = await updateManualOrder((await params).id, body, requestDate(ahora));
  return result.ok ? json(result.order) : error(result.error, result.status);
}
