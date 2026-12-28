import type { StaffOrder } from '../../../src/types/pedidos';

/** What the main process offers the window (exposed as `window.ensushi` by the preload) */

export interface Settings {
  /** The web's address, e.g. https://ensushi.ar (http://localhost:3000 in development) */
  serverUrl: string;
  /** Windows printer name of the ticket printer ("EPSON TM-T20 Receipt"); '' = not set */
  printerName: string;
  /** Paper width in mm: the TM-T20 takes 80 (or 58 with its setting changed) */
  paperWidth: 58 | 80;
  /** Print the comanda as soon as an order is confirmed */
  printOnConfirm: boolean;
  /**
   * Where this PC prints: 'local' on its own ticket printer (the shop's PC, which also prints what other PCs send),
   * 'remote' sends the comanda to the shop's PC through the server (a PC away from the shop)
   */
  printMode: 'local' | 'remote';
  /** Alias for transfers, sent in the confirmation message; never on the web */
  transferAlias: string;
  /** Shown in the confirmation message for pickups */
  pickupAddress: string;
}

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiResponse {
  status: number;
  /** Parsed JSON body (or null) */
  data: unknown;
}

export interface Printer {
  /** What Windows (and printing) calls it */
  name: string;
  displayName: string;
}

export interface EnsushiBridge {
  /** The browser version (served by the web at /local/): no ticket printer, updates by reloading */
  isWeb?: boolean;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Partial<Settings>): Promise<Settings>;
  hasToken(): Promise<boolean>;
  /** Logs in against the server and keeps the token (encrypted with Windows' user key) */
  login(username: string, password: string): Promise<{ ok: true } | { ok: false; error: string }>;
  logout(): Promise<void>;
  /** A request to the server's /api/local/…, with the token */
  api(method: ApiMethod, path: string, body?: unknown): Promise<ApiResponse>;
  listPrinters(): Promise<Printer[]>;
  /** Prints the HTML on the configured printer, without a dialog */
  print(html: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Saves the sales of a period as an Excel file (asks where, Documents by default); `canceled` when the person
   * closed the dialog
   */
  exportSales(orders: StaffOrder[], from: string, to: string): Promise<{ ok: true } | { ok: false; canceled: boolean; error: string }>;
  /** Opens the last exported file in Excel */
  openLastExport(): Promise<void>;
  /**
   * New orders came in: if the window isn't in front, a Windows notification (clicking it brings the app up) and
   * the taskbar button flashes until the window gets the focus
   */
  notifyNewOrders(title: string, body: string): Promise<void>;
  /** Opens WhatsApp (wa.me) with the message for the customer */
  openWhatsApp(phone: string, message: string): Promise<void>;
  /** Opens a Google Maps link in the browser (only https://www.google.com/maps…) */
  openLink(url: string): Promise<void>;
  /** The installed version, e.g. "0.2.0" */
  getVersion(): Promise<string>;
  /** Called once a new version finished downloading (it installs when the app closes, or with installUpdate) */
  onUpdateReady(callback: (version: string) => void): void;
  /** Closes the app, installs the downloaded version and opens it again */
  installUpdate(): Promise<void>;
}

declare global {
  interface Window {
    ensushi: EnsushiBridge;
  }
}
