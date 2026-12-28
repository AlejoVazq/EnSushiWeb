import { cookies } from 'next/headers';

import { CUSTOMER_COOKIE, getStaffUser, readSession, type StaffUser } from './auth';

export const json = (data: unknown, status = 200): Response => Response.json(data, { status });

export const error = (message: string, status: number): Response => json({ error: message }, status);

/** The request body as JSON, or null if it isn't */
export const readJson = async (request: Request): Promise<unknown> => {
  try {
    return await request.json();
  } catch {
    return null;
  }
};

/** Orders by app are off unless the server says so (`PEDIDOS_POR_APP=1`); the WhatsApp flow needs none of this */
export const ordersByAppEnabled = (): boolean => process.env.PEDIDOS_POR_APP === '1';

/** The logged-in customer's id, from their cookie */
export const currentCustomer = async (): Promise<string | null> => {
  const store = await cookies();
  return readSession('customer', store.get(CUSTOMER_COOKIE)?.value);
};

/** The shop app's token, from "Authorization: Bearer <token>" */
export const bearerToken = (request: Request): string | undefined =>
  request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];

/** The logged-in user of the shop's app, with their role (drivers included) */
export const currentStaffUser = async (request: Request): Promise<StaffUser | null> => {
  const staffId = await readSession('staff', bearerToken(request));
  return staffId ? getStaffUser(staffId) : null;
};

/**
 * The shop's user id for everything but a driver's own screen: a driver (role delivery) only sees and marks their
 * deliveries, so every other route answers them like an expired session.
 */
export const currentStaff = async (request: Request): Promise<string | null> => {
  const user = await currentStaffUser(request);
  return user && user.role !== 'delivery' ? user.id : null;
};

export const ADMIN_ONLY_SALES = 'Ventas es solo para el administrador.';

/** "Now" for a request; in development the page sends its simulated time (?ahora) so both judge the same hour */
export const requestDate = (ahora: unknown): Date => {
  if (process.env.NODE_ENV !== 'production' && typeof ahora === 'string') {
    const simulated = new Date(ahora);
    if (!Number.isNaN(simulated.getTime())) return simulated;
  }
  return new Date();
};
