import type { ApiMethod, ApiResponse, EnsushiBridge, Settings } from './shared/bridge';

declare const __APP_VERSION__: string;

const SETTINGS_KEY = 'ensushi-local-ajustes';
const TOKEN_KEY = 'ensushi-local-token';

// Served by the server itself: same origin, and the comanda always prints on the shop's PC
const fixed = (): Pick<Settings, 'serverUrl' | 'printMode' | 'printerName'> => ({
  serverUrl: window.location.origin,
  printMode: 'remote',
  printerName: '',
});

const DEFAULT_SETTINGS: Settings = {
  ...fixed(),
  paperWidth: 80,
  printOnConfirm: true,
  transferAlias: '',
  pickupAddress: 'Puerto Rico 248',
};

const readSettings = (): Settings => {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(raw ? (JSON.parse(raw) as Partial<Settings>) : {}), ...fixed() };
  } catch {
    return DEFAULT_SETTINGS;
  }
};

const request = async (method: string, path: string, body?: unknown): Promise<ApiResponse> => {
  const token = window.localStorage.getItem(TOKEN_KEY);
  try {
    const response = await fetch(path, {
      method,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    const data: unknown = await response.json().catch(() => null);
    return { status: response.status, data };
  } catch {
    return { status: 0, data: { error: 'Sin conexión con el servidor.' } };
  }
};

const errorOf = (response: ApiResponse, fallback: string): string => {
  const { data } = response;
  return typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : fallback;
};

const API_METHODS: readonly ApiMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// The screen stays on while the page is open (a phone that sleeps stops polling and beeping). Browsers only grant it
// after a touch, and drop it when the page is hidden: asked again on every touch and on coming back.
let wakeLock: WakeLockSentinel | null = null;
const keepAwake = () => {
  if (wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  navigator.wakeLock
    .request('screen')
    .then((lock) => {
      wakeLock = lock;
      lock.addEventListener('release', () => {
        wakeLock = null;
      });
    })
    .catch(() => undefined);
};
document.addEventListener('pointerdown', () => {
  keepAwake();
  // Windows/Android notifications for new orders while the page is in the background (asked once, after a touch)
  if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
});
document.addEventListener('visibilitychange', keepAwake);

const bridge: EnsushiBridge = {
  isWeb: true,
  getSettings: async () => readSettings(),
  saveSettings: async (settings) => {
    const next = { ...readSettings(), ...settings, ...fixed() };
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    return next;
  },
  hasToken: async () => window.localStorage.getItem(TOKEN_KEY) !== null,
  login: async (username, password) => {
    const response = await request('POST', '/api/local/sesion', { username, password });
    const token =
      typeof response.data === 'object' && response.data !== null && 'token' in response.data ? response.data.token : null;
    if (response.status !== 200 || typeof token !== 'string') return { ok: false, error: errorOf(response, 'No se pudo ingresar.') };
    window.localStorage.setItem(TOKEN_KEY, token);
    return { ok: true };
  },
  logout: async () => window.localStorage.removeItem(TOKEN_KEY),
  api: async (method, path, body) => {
    if (!path.startsWith('/api/local/') || !API_METHODS.includes(method)) return { status: 400, data: { error: 'Ruta no permitida.' } };
    const response = await request(method, path, body);
    if (response.status === 401) window.localStorage.removeItem(TOKEN_KEY);
    return response;
  },
  listPrinters: async () => [],
  print: async () => ({ ok: false, error: 'Desde el navegador la comanda se imprime en el local.' }),
  exportSales: async () => ({ ok: false, canceled: false, error: 'Exportar a Excel se hace desde la app de la PC.' }),
  openLastExport: async () => undefined,
  notifyNewOrders: async (title, body) => {
    navigator.vibrate?.([200, 100, 200]);
    if (document.visibilityState === 'visible' || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body });
    } catch {
      // Android Chrome only shows them from a service worker: the beep and the vibration stay
    }
  },
  openWhatsApp: async (phone, message) => {
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    // A new tab hands it to WhatsApp and the app stays as it was; if the browser blocks it, go there
    // ('noopener' would make open() return null even when it worked)
    const tab = window.open(url, '_blank');
    if (tab) tab.opener = null;
    else window.location.href = url;
  },
  openLink: async (url) => {
    if (!/^https:\/\/www\.google\.com\/maps\//.test(url)) return;
    const tab = window.open(url, '_blank');
    if (tab) tab.opener = null;
  },
  getVersion: async () => __APP_VERSION__,
  onUpdateReady: () => undefined,
  installUpdate: async () => window.location.reload(),
};

window.ensushi = bridge;
