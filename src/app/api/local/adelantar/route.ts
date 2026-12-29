import { connection } from 'next/server';

import { currentStaffUser, error, json, ordersByAppEnabled, readJson, requestDate } from '@/server/http';
import { ADMIN_ONLY_PREP, getPrep, savePrepSettings } from '@/server/prep';

/** GET /api/local/adelantar?dia=AAAA-MM-DD (admin): what to make ahead for that night, its closing and how it's been doing */
export async function GET(request: Request) {
  await connection();
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_PREP, 403);
  const params = new URL(request.url).searchParams;
  return json(await getPrep(requestDate(params.get('ahora')), params.get('dia')));
}

/** PUT /api/local/adelantar (admin): `PrepSettingsInput` (what each combo brings, pieces per roll, levels) */
export async function PUT(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const user = await currentStaffUser(request);
  if (!user) return error('Sesión vencida.', 401);
  if (user.role !== 'admin') return error(ADMIN_ONLY_PREP, 403);
  const result = await savePrepSettings(await readJson(request));
  return result.ok ? json({ ok: true }) : error(result.error, result.status);
}
