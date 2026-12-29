import { currentStaffUser, error, json, ordersByAppEnabled, readJson, requestDate } from '@/server/http';
import { ADMIN_ONLY_PREP, saveNight } from '@/server/prep';

/** PATCH /api/local/adelantar/noche (admin): `PrepNightInput` (a night's correction, whether it counts, its closing) */
export async function PATCH(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_PREP, 403);
  const body = await readJson(request);
  const ahora = typeof body === 'object' && body !== null && 'ahora' in body ? body.ahora : null;
  const result = await saveNight(body, user.username, requestDate(ahora));
  return result.ok ? json({ ok: true }) : error(result.error, result.status);
}
