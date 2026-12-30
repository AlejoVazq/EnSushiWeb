import type { DeliveryMethod, PaymentMethod } from '@/types';

/**
 * Business constants. Replace the placeholders before going live.
 */
export const BUSINESS = {
  name: 'EnSushi',
  /** International format, digits only, no "+" (required by wa.me) */
  whatsappNumber: '5492478567168', // +54 2478 567168 (the 9 after 54 is required for Argentine mobiles)
  /** The same number, as people write it (footer, legal pages) */
  whatsappDisplay: '+54 2478 567168',
  /** Public contact: footer and legal pages (questions, data requests, revocation) */
  contact: {
    email: 'vaztechcontact@gmail.com',
    instagram: { url: 'https://www.instagram.com/ensushi.ar/', handle: '@ensushi.ar' },
  },
  transfer: {
    /**
     * Alias/CVU are intentionally NOT stored here: anything in this file ships in the
     * site's JS. They're sent by WhatsApp only after the order is confirmed.
     */
    provider: 'Mercado Pago',
  },
  pickup: {
    address: 'Puerto Rico 248',
    city: 'Arrecifes, Buenos Aires',
  },
  delivery: {
    /** Flat fee in ARS, integer, added to the order total */
    fee: 3000,
  },
  /** 24h "HH:MM" times, in the shop's time zone (not the visitor's) */
  schedule: {
    timeZone: 'America/Argentina/Buenos_Aires',
    /** Regular opening days, 0 = Sunday … 6 = Saturday (Thursday to Sunday) */
    openDays: [4, 5, 6, 0],
    /** Holidays outside `openDays` the shop works, "YYYY-MM-DD" */
    extraOpenDates: ['2026-12-30'] as readonly string[],
    /** `openDays` the shop doesn't work (e.g. Christmas), "YYYY-MM-DD" */
    closedDates: ['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-01'] as readonly string[],
    /** Express kitchen, same day (`close` after `open`) */
    operatingHours: { open: '17:00', close: '23:30' },
    /** Last time to order the rolls and nigiris of Arma tu combo (`preorder`) */
    preorderCutoff: '19:30',
  },
  locale: 'es-AR',
  currency: 'ARS',
} as const;

/** Labels used both in the UI and in the WhatsApp message */
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia / Mercado Pago',
  mixed: 'Efectivo y transferencia',
};

/** Labels used both in the UI and in the WhatsApp message */
export const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = {
  pickup: 'Retiro en el local',
  delivery: 'Envío a domicilio',
};
