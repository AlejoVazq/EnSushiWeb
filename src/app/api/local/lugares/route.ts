import { currentStaffUser, error, json, ordersByAppEnabled, readJson } from '@/server/http';
import { isShopAddress } from '@/server/addresses';
import { confirmPlace, locate } from '@/server/places';

/**
 * POST /api/local/lugares { address, action }: 'buscar' searches the address on the map again (unless it's
 * confirmed); 'confirmar' with `input` (a Google Maps link or coordinates) saves the exact spot. Answers StaffPlace.
 */
export async function POST(request: Request) {
  if (!ordersByAppEnabled()) return error('No disponible.', 404);
  const staff = await currentStaffUser(request);
  if (!staff || staff.role === 'delivery') return error('Sesión vencida.', 401);
  const body = await readJson(request);
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const address = typeof record.address === 'string' ? record.address.trim().slice(0, 160) : '';
  if (!address) return error('Falta la dirección.', 400);
  // The shop's own spot: only the admin moves it
  if (isShopAddress(address) && staff.role !== 'admin') return error('La ubicación del local la corrige el administrador.', 403);
  if (record.action === 'buscar') {
    try {
      return json(await locate(address, true));
    } catch {
      return error('No se pudo buscar en el mapa ahora. Probá en un rato o pegá la ubicación de Google Maps.', 502);
    }
  }
  if (record.action === 'confirmar' && typeof record.input === 'string') {
    const result = await confirmPlace(address, record.input, staff);
    return result.ok ? json(result.place) : error(result.error, result.status);
  }
  return error('Acción inválida.', 400);
}
