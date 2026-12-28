import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { app, BrowserWindow, dialog, ipcMain, net, Notification, safeStorage, shell } from 'electron';
import { autoUpdater } from 'electron-updater';

import type { StaffOrder } from '../../src/types/pedidos';

import { salesWorkbook } from './excel';
import type { ApiMethod, ApiResponse, Settings } from './shared/bridge';

// ─── Settings (userData/config.json) ────────────────────────────────────────

const DEFAULT_SETTINGS: Settings = {
  serverUrl: app.isPackaged ? 'https://ensushi.ar' : 'http://localhost:3000',
  printerName: '',
  paperWidth: 80,
  printOnConfirm: false,
  printMode: 'local',
  transferAlias: '',
  pickupAddress: 'Puerto Rico 248',
};

interface StoredConfig {
  settings: Settings;
  /** Staff token, encrypted with Windows' user key (safeStorage) when available */
  token: string | null;
  tokenEncrypted: boolean;
}

const configPath = () => join(app.getPath('userData'), 'config.json');

const readConfig = (): StoredConfig => {
  try {
    const raw = JSON.parse(readFileSync(configPath(), 'utf8')) as Partial<StoredConfig>;
    return {
      settings: { ...DEFAULT_SETTINGS, ...raw.settings },
      token: raw.token ?? null,
      tokenEncrypted: raw.tokenEncrypted ?? false,
    };
  } catch {
    return { settings: DEFAULT_SETTINGS, token: null, tokenEncrypted: false };
  }
};

const writeConfig = (config: StoredConfig) => writeFileSync(configPath(), JSON.stringify(config, null, 2));

const getToken = async (): Promise<string | null> => {
  const { token, tokenEncrypted } = readConfig();
  if (!token) return null;
  if (!tokenEncrypted) return token;
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(token, 'base64'))).result;
  } catch {
    // Another Windows user or a reinstalled system: log in again
    return null;
  }
};

const setToken = async (token: string | null) => {
  const encrypt = token !== null && (await safeStorage.isAsyncEncryptionAvailable());
  const stored = token === null ? null : encrypt ? (await safeStorage.encryptStringAsync(token)).toString('base64') : token;
  writeConfig({ ...readConfig(), token: stored, tokenEncrypted: encrypt });
};

// ─── Server ─────────────────────────────────────────────────────────────────

const serverRequest = async (method: string, path: string, body?: unknown, token?: string | null): Promise<ApiResponse> => {
  const { serverUrl } = readConfig().settings;
  if (!serverUrl) return { status: 0, data: { error: 'Falta la dirección del servidor (Ajustes).' } };
  try {
    const response = await net.fetch(new URL(path, serverUrl).toString(), {
      method,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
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

// ─── Window ─────────────────────────────────────────────────────────────────

let mainWindow: BrowserWindow | null = null;

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'EnSushi Local',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void mainWindow.loadFile(join(__dirname, 'index.html'));
  // Links never open inside the app
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The taskbar button flashes with new orders until someone looks
  mainWindow.on('focus', () => mainWindow?.flashFrame(false));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
};

// ─── Printing ───────────────────────────────────────────────────────────────

/**
 * Prints through the Windows driver of the ticket printer (Epson's TM-T20 driver), silently: the HTML is laid
 * out at the paper's width in a hidden window. The driver handles the cut.
 */
const printHtml = async (html: string): Promise<{ ok: true } | { ok: false; error: string }> => {
  const { printerName, paperWidth } = readConfig().settings;
  if (!printerName) return { ok: false, error: 'Elegí la impresora en Ajustes.' };

  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise((resolve) => {
      win.webContents.print(
        {
          silent: true,
          deviceName: printerName,
          printBackground: false,
          margins: { marginType: 'none' },
          // Microns; the length is the driver's (receipt printers cut where the content ends)
          pageSize: { width: paperWidth * 1000, height: 297000 },
        },
        (success, failureReason) => resolve(success ? { ok: true } : { ok: false, error: `No se pudo imprimir: ${failureReason}` }),
      );
    });
  } finally {
    win.destroy();
  }
};

// ─── IPC ────────────────────────────────────────────────────────────────────

ipcMain.handle('settings:get', () => readConfig().settings);

ipcMain.handle('settings:save', (_event, partial: Partial<Settings>) => {
  const config = readConfig();
  const settings: Settings = { ...config.settings, ...partial };
  if (settings.serverUrl) settings.serverUrl = settings.serverUrl.trim().replace(/\/+$/, '');
  writeConfig({ ...config, settings });
  return settings;
});

ipcMain.handle('auth:has', async () => (await getToken()) !== null);

ipcMain.handle('auth:login', async (_event, username: string, password: string) => {
  const response = await serverRequest('POST', '/api/local/sesion', { username, password });
  const token =
    typeof response.data === 'object' && response.data !== null && 'token' in response.data ? response.data.token : null;
  if (response.status !== 200 || typeof token !== 'string') {
    return { ok: false, error: errorOf(response, 'No se pudo ingresar.') };
  }
  await setToken(token);
  return { ok: true };
});

ipcMain.handle('auth:logout', () => setToken(null));

const API_METHODS: readonly ApiMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

ipcMain.handle('api:request', async (_event, method: ApiMethod, path: string, body?: unknown) => {
  // Only the shop's own endpoints
  if (!path.startsWith('/api/local/') || !API_METHODS.includes(method)) return { status: 400, data: { error: 'Ruta no permitida.' } };
  const response = await serverRequest(method, path, body, await getToken());
  if (response.status === 401) await setToken(null);
  return response;
});

ipcMain.handle('printers:list', async () => {
  const printers = (await mainWindow?.webContents.getPrintersAsync()) ?? [];
  return printers.map((printer) => ({ name: printer.name, displayName: printer.displayName || printer.name }));
});

ipcMain.handle('print', (_event, html: string) => printHtml(html));

// Only the file this app just wrote can be opened from the window
let lastExport: string | null = null;

ipcMain.handle('sales:export', async (_event, orders: StaffOrder[], from: string, to: string) => {
  const name = from === to ? `Ventas EnSushi ${from}.xlsx` : `Ventas EnSushi ${from} a ${to}.xlsx`;
  const options = { defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Excel', extensions: ['xlsx'] }] };
  const choice = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  if (choice.canceled || !choice.filePath) return { ok: false, canceled: true, error: '' };
  try {
    writeFileSync(choice.filePath, await salesWorkbook(orders, from, to));
  } catch {
    // Usually the same file open in Excel
    return { ok: false, canceled: false, error: 'No se pudo guardar. Si ese archivo está abierto en Excel, cerralo y probá de nuevo.' };
  }
  lastExport = choice.filePath;
  return { ok: true };
});

ipcMain.handle('sales:open', async () => {
  if (lastExport) await shell.openPath(lastExport);
});

/** Brings the window to the front (from a notification or a second launch) */
const showWindow = () => {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.show();
  mainWindow?.focus();
};

// Kept referenced: a garbage-collected notification loses its click handler
let lastNotification: Notification | null = null;

ipcMain.handle('orders:notify', (_event, title: string, body: string) => {
  if (!mainWindow || mainWindow.isFocused()) return;
  mainWindow.flashFrame(true);
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, silent: true });
  notification.on('click', showWindow);
  notification.show();
  lastNotification = notification;
});

ipcMain.handle('whatsapp:open', async (_event, phone: string, message: string) => {
  if (!/^\d{10,15}$/.test(phone)) return;
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  // Development tests: log the link instead of opening WhatsApp on the PC
  if (!app.isPackaged && process.env.ENSUSHI_SIN_WHATSAPP === '1') {
    console.log(`[whatsapp] ${url}`);
    return;
  }
  await shell.openExternal(url);
});

/** Only Google Maps: the renderer never opens anything else outside the app */
const MAPS_LINK = /^https:\/\/www\.google\.com\/maps\//;

ipcMain.handle('link:open', async (_event, url: string) => {
  if (typeof url === 'string' && MAPS_LINK.test(url)) await shell.openExternal(url);
});

// ─── Updates ────────────────────────────────────────────────────────────────

/** Where the installer and its latest.yml live, on the same server as the web (see docs/app-pedidos.md) */
const UPDATES_PATH = '/app-local/';
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

/**
 * Looks for a new version on the shop's server and downloads it in the background. It installs when the app
 * closes, or right away from the window's notice: the app runs all night, so it never interrupts an order.
 */
const checkForUpdates = () => {
  const { serverUrl } = readConfig().settings;
  if (!app.isPackaged || !serverUrl) return;
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: new URL(UPDATES_PATH, serverUrl).toString() });
  } catch {
    return;
  }
  // No server, no connection or no newer version: try again on the next check
  autoUpdater.checkForUpdates().catch(() => undefined);
};

autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.on('update-downloaded', (info) => mainWindow?.webContents.send('update:ready', info.version));
autoUpdater.on('error', () => undefined);

ipcMain.handle('update:install', () => autoUpdater.quitAndInstall());
ipcMain.handle('app:version', () => app.getVersion());

// ─── App ────────────────────────────────────────────────────────────────────

// One copy only: a second launch brings the open one to the front
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  // Windows shows notifications under this id (the installer's appId)
  app.setAppUserModelId('ar.com.ensushi.local');
  void app.whenReady().then(() => {
    createWindow();
    checkForUpdates();
    setInterval(checkForUpdates, UPDATE_CHECK_MS);
  });
  app.on('window-all-closed', () => app.quit());
}
