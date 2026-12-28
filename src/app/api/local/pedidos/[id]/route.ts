import { currentStaff, currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { updateManualOrder } from '@/server/manualOrders';
import { applyStaffAction, deleteOrder } from '@/server/orders';

/**
 * PATCH /api/local/pedidos/[id]: confirm with a time, reject with a reason, mark as printed, split a mixed payment,
 * mark it out of the kitchen, verify its payment…
 */
export async function PATCH(request: Request, { params }: RouteContext<'/api/local/pedidos/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const staff = await currentStaffUser(request);
  if (!staff) return error('Sesión vencida.', 401);
  const result = await applyStaffAction((await params).id, await readJson(request), staff);
  return result.ok ? json(result.order) : error(result.error, result.status);
}

/** PUT /api/local/pedidos/[id]: an order edited from the app, before or after confirming it (same body as POST /api/local/pedidos) */
export async function PUT(request: Request, { params }: RouteContext<'/api/local/pedidos/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  if (!(await currentStaff(request))) return error('Sesión vencida.', 401);
  const result = await updateManualOrder((await params).id, await readJson(request));
  return result.ok ? json(result.order) : error(result.error, result.status);
}

/** DELETE /api/local/pedidos/[id] (admin): deletes the order for good (a test, a duplicate) */
export async function DELETE(request: Request, { params }: RouteContext<'/api/local/pedidos/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error('Eliminar pedidos es solo para el administrador.', 403);
  return (await deleteOrder((await params).id)) ? json({ ok: true }) : error('No existe ese pedido.', 404);
}
