import { clearPosition, savePosition } from '@/server/driverPositions';
import { currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { driverName } from '@/server/orders';
import { allow } from '@/server/rateLimit';

/**
 * POST /api/local/ubicacion { lat, lng, accuracy }: the phone of whoever is delivering (any user of the shop: Tomás
 * delivers too) says where it is. The name is the one written in "Quién lo lleva".
 */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (!allow(`ubicacion:${user.id}`, 30, 60_000)) return error('Demasiadas ubicaciones seguidas.', 429);
  const result = await savePosition(driverName(user.username), await readJson(request));
  return result.ok ? json({ ok: true }) : error(result.error, 400);
}

/** DELETE /api/local/ubicacion: stops showing where they are */
export async function DELETE(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  await clearPosition(driverName(user.username));
  return json({ ok: true });
}
