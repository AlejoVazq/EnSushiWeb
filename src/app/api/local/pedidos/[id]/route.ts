import { currentStaff, currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { updateManualOrder } from '@/server/manualOrders';
import { applyStaffAction, deleteOrder } from '@/server/orders';
import { checkSalesPin } from '@/server/salesPin';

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

/** DELETE /api/local/pedidos/[id] { pin }: deletes the order for good (a test, a duplicate), with the Ventas PIN */
export async function DELETE(request: Request, { params }: RouteContext<'/api/local/pedidos/[id]'>) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const staffId = await currentStaff(request);
  if (!staffId) return error('Sesión vencida.', 401);
  const body = await readJson(request);
  const pin = await checkSalesPin(staffId, typeof body === 'object' && body !== null && 'pin' in body ? body.pin : null);
  if (!pin.ok) return error(pin.status === 403 && pin.error === 'Ventas pide el PIN.' ? 'Para eliminarlo hace falta el PIN de Ventas.' : pin.error, pin.status);
  return (await deleteOrder((await params).id)) ? json({ ok: true }) : error('No existe ese pedido.', 404);
}
