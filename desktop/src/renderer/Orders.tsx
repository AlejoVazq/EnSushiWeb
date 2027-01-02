import { useCallback, useEffect, useRef, useState } from 'react';

import type { StaffCashDay, StaffMap, StaffMenu, StaffOrder, StaffRole, StaffSession } from '../../../src/types/pedidos';
import type { Settings } from '../shared/bridge';
import { comandaHtml, formatPrice, formatTime, onTheWayMessage, readyMessage } from '../shared/textos';
import { formatDay, today } from '../shared/ventas';

import { Cash } from './Cash';
import { Clients } from './Clients';
import { Costs } from './Costs';
import { DiscountCodes } from './DiscountCodes';
import { Kitchen } from './Kitchen';
import { MenuToday, changeMenu } from './MenuToday';
import { NewOrder } from './NewOrder';
import { isLate, LATE_AFTER_MS, OrderDetail, waitingFor } from './OrderDetail';
import { Prep } from './Prep';
import { Sales } from './Sales';
import { Stock } from './Stock';
import { MapScreen } from './MapScreen';
import { DeliveryApp } from './DeliveryApp';
import { SettingsPanel } from './SettingsPanel';
import { useStreets } from './streets';
import { suggestionFor } from './trips';
import { Icon, isTyping, type IconName } from './ui';

/** How often the list asks the server for new orders */
const POLL_MS = 5000;
/** An order waiting more than LATE_AFTER_MS beeps again every REMIND_MS, until someone answers it */
const REMIND_MS = 2 * 60_000;

/** Clients to win back change slowly (a day passing, an order): asked for now and then */
const RECOVER_POLL_MS = 10 * 60_000;

/** Today's menu changes only come from this app, so it's asked for less often (another PC, or a new day) */
const MENU_POLL_MS = 60_000;

// One sound context for the whole app, made (and resumed) on a touch: phones keep a context made without one silent
let audioContext: AudioContext | null = null;
const getAudio = (): AudioContext => (audioContext ??= new AudioContext());
document.addEventListener('pointerdown', () => void getAudio().resume(), { passive: true });

/** Two short beeps: a new order came in */
const beep = () => {
  const audio = getAudio();
  [0, 0.25].forEach((start) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.3;
    osc.connect(gain).connect(audio.destination);
    osc.start(audio.currentTime + start);
    osc.stop(audio.currentTime + start + 0.15);
  });
};

/** The shop's spot only moves when the admin fixes it */
const SHOP_MAP_POLL_MS = 5 * 60_000;

const errorText = (data: unknown): string =>
  typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : 'Error del servidor.';

/** "2026-11-21" → "2026-11-20" */
const dayBefore = (day: string): string => new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** "2026-11-20" → "vie 20/11" */
const dayLabel = (day: string): string =>
  `${new Date(`${day}T12:00:00Z`).toLocaleDateString('es-AR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')} ${formatDay(day).slice(0, 5)}`;

type Panel = 'pedidos' | 'cocina' | 'adelantar' | 'mapa' | 'repartir' | 'nuevo' | 'caja' | 'menu' | 'codigos' | 'ventas' | 'costos' | 'stock' | 'clientes' | 'ajustes';

/**
 * `adminOnly`: only the admin's user sees it (the kitchen doesn't see the day's sales). For the admin these are the
 * "Gestión" side of the rail, and the rest are "Local"
 */
const NAV: readonly { panel: Panel; label: string; icon: IconName; adminOnly?: true }[] = [
  { panel: 'pedidos', label: 'Pedidos', icon: 'inbox' },
  { panel: 'cocina', label: 'En cocina', icon: 'pot' },
  { panel: 'adelantar', label: 'Adelantar', icon: 'clock', adminOnly: true },
  { panel: 'mapa', label: 'Mapa', icon: 'map' },
  { panel: 'repartir', label: 'Repartir', icon: 'bike' },
  { panel: 'nuevo', label: 'Nuevo pedido', icon: 'plus' },
  { panel: 'caja', label: 'Caja', icon: 'cash' },
  { panel: 'menu', label: 'Menú de hoy', icon: 'utensils' },
  { panel: 'codigos', label: 'Códigos', icon: 'tag' },
  { panel: 'ventas', label: 'Ventas', icon: 'chart', adminOnly: true },
  { panel: 'costos', label: 'Costos', icon: 'scale', adminOnly: true },
  { panel: 'stock', label: 'Stock', icon: 'box', adminOnly: true },
  { panel: 'clientes', label: 'Clientes', icon: 'users' },
  { panel: 'ajustes', label: 'Ajustes', icon: 'sliders' },
];

type Side = 'local' | 'gestion';

const SIDES: readonly { id: Side; label: string }[] = [
  { id: 'local', label: 'Local' },
  { id: 'gestion', label: 'Gestión' },
];

const sideOf = (panel: Panel): Side => (NAV.find((item) => item.panel === panel)?.adminOnly ? 'gestion' : 'local');

interface OrdersProps {
  settings: Settings;
  onSettingsSaved: (settings: Settings) => void;
  onLoggedOut: () => void;
  /** A downloaded version waiting to be installed */
  updateVersion: string | null;
}

/** The app once logged in: the rail on the left, and the screen on the right. The list keeps polling (and beeping) on every screen. */
export function Orders({ settings, onSettingsSaved, onLoggedOut, updateVersion }: OrdersProps) {
  const [orders, setOrders] = useState<StaffOrder[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Another day's orders, to look back (null = today's, the ones that poll and beep)
  const [pastDay, setPastDay] = useState<string | null>(null);
  const [pastOrders, setPastOrders] = useState<StaffOrder[] | null>(null);
  const [pastError, setPastError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('pedidos');
  // The last screen seen on each side of the rail, to go back to it (however it was left)
  const lastPanel = useRef<Record<Side, Panel>>({ local: 'pedidos', gestion: 'adelantar' });
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    lastPanel.current[sideOf(panel)] = panel;
    // On the phone the rail slides: the open section stays in view, also when changing sides
    rail.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [panel]);
  // A client's page opened from an order (null = the list of clients)
  const [clientId, setClientId] = useState<string | null>(null);
  // Changing it starts the new order over
  const [newOrderKey, setNewOrderKey] = useState(0);
  // An order loaded by hand being changed. While shown it takes the list's place; it stays mounted when another
  // order is opened (from a band or the kitchen), so the changes aren't lost: "Editar" brings them back
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorShown, setEditorShown] = useState(false);
  const [menu, setMenu] = useState<StaffMenu | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [connection, setConnection] = useState<string | null>(null);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  // Who is logged in: null until the server answers (meanwhile nothing admin-only shows)
  const [role, setRole] = useState<StaffRole | null>(null);
  const [username, setUsername] = useState('');
  // Clients to win back, for the rail's count
  const [toRecover, setToRecover] = useState(0);
  // Admin: supplies running low, for the rail's count
  const [lowStock, setLowStock] = useState(0);
  // Something that failed after saving a new order (its client)
  const [createdWarning, setCreatedWarning] = useState<string | null>(null);
  const streets = useStreets();
  // The shop's spot, for the suggested trip when confirming a delivery (it rarely changes: asked now and then)
  const [shopMap, setShopMap] = useState<StaffMap | null>(null);
  useEffect(() => {
    const load = () =>
      void window.ensushi.api('GET', '/api/local/mapa').then((response) => {
        if (response.status === 200) setShopMap(response.data as StaffMap);
      });
    load();
    const timer = window.setInterval(load, SHOP_MAP_POLL_MS);
    return () => window.clearInterval(timer);
  }, []);
  // Drivers used lately, for the order's Delivery block to suggest
  const [usualDrivers, setUsualDrivers] = useState<string[]>([]);
  // Orders already seen, so only really new ones beep (null until the first load: those don't beep)
  const seen = useRef<Set<string> | null>(null);
  // Comandas other PCs sent to this one's ticket printer: one round at a time, and the last error
  const printingQueue = useRef(false);
  const [queueError, setQueueError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await window.ensushi.api('GET', '/api/local/pedidos');
    if (response.status === 401) {
      onLoggedOut();
      return;
    }
    if (response.status !== 200 || !Array.isArray(response.data)) {
      setConnection(errorText(response.data));
      return;
    }
    const list = response.data as StaffOrder[];
    setConnection(null);
    setLastUpdate(new Date());
    setOrders(list);

    // The ones loaded by hand were just loaded here: nobody needs a beep for them
    const fresh = list.filter((order) => order.status === 'nuevo' && !order.manual && !seen.current?.has(order.id));
    if (seen.current && fresh.length > 0) {
      beep();
      document.title = `(${fresh.length}) Pedido nuevo · EnSushi Local`;
      const [first] = fresh;
      void window.ensushi.notifyNewOrders(
        fresh.length === 1 && first ? `Pedido nuevo #${first.number}` : `${fresh.length} pedidos nuevos`,
        fresh.map((order) => `${order.customerName} · ${formatPrice(order.total)}`).join('\n'),
      );
    }
    seen.current = new Set(list.map((order) => order.id));
  }, [onLoggedOut]);

  useEffect(() => {
    void (async () => {
      const response = await window.ensushi.api('GET', '/api/local/sesion');
      if (response.status === 401) onLoggedOut();
      else if (response.status === 200) {
        setRole((response.data as StaffSession).role);
        setUsername((response.data as StaffSession).username);
      }
    })();
  }, [onLoggedOut]);

  useEffect(() => {
    const load = () =>
      void window.ensushi.api('GET', '/api/local/clientes/recuperar').then((response) => {
        if (response.status === 200 && Array.isArray(response.data)) setToRecover(response.data.length);
      });
    load();
    const timer = window.setInterval(load, RECOVER_POLL_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Only the admin hears about the stock
  useEffect(() => {
    if (role !== 'admin') return;
    const load = () =>
      void window.ensushi.api('GET', '/api/local/stock').then((response) => {
        const data = response.data as { supplies?: { low: boolean }[] } | null;
        if (response.status === 200 && Array.isArray(data?.supplies)) setLowStock(data.supplies.filter((supply) => supply.low).length);
      });
    load();
    const timer = window.setInterval(load, MENU_POLL_MS);
    return () => window.clearInterval(timer);
  }, [role]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!pastDay) return;
    let cancelled = false;
    setPastOrders(null);
    setPastError(null);
    void (async () => {
      const response = await window.ensushi.api('GET', `/api/local/pedidos?dia=${pastDay}`);
      if (cancelled) return;
      if (response.status === 200 && Array.isArray(response.data)) setPastOrders(response.data as StaffOrder[]);
      else setPastError(errorText(response.data));
    })();
    return () => {
      cancelled = true;
    };
  }, [pastDay]);

  const showDay = (day: string | null) => {
    setPastDay(day && day !== today() ? day : null);
    setSelectedId(null);
  };

  const loadMenu = useCallback(async () => {
    const response = await window.ensushi.api('GET', '/api/local/menu');
    if (response.status === 200 && typeof response.data === 'object' && response.data !== null) {
      setMenu(response.data as StaffMenu);
      setMenuError(null);
    } else setMenuError(errorText(response.data));
  }, []);

  const loadDrivers = useCallback(async () => {
    const response = await window.ensushi.api('GET', '/api/local/caja');
    if (response.status === 200 && typeof response.data === 'object' && response.data !== null) {
      setUsualDrivers((response.data as StaffCashDay).drivers);
    }
  }, []);

  useEffect(() => {
    void loadMenu();
    void loadDrivers();
    const timer = window.setInterval(() => {
      void loadMenu();
      void loadDrivers();
    }, MENU_POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadMenu, loadDrivers]);

  // Orders nobody answered keep beeping (what to do with them in the end is up to whoever runs the app)
  const ordersRef = useRef(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      const late = ordersRef.current.some(
        (order) => order.status === 'nuevo' && now - new Date(order.createdAt).getTime() > LATE_AFTER_MS,
      );
      if (late) beep();
    }, REMIND_MS);
    return () => window.clearInterval(timer);
  }, []);


  const resumeOrders = async () => {
    const result = await changeMenu({ ordersPaused: false });
    if (result.ok) setMenu(result.menu);
    else setMenuError(result.error);
  };

  /** After confirming, rejecting or printing: the server's version of the order replaces ours */
  const replaceOrder = useCallback((updated: StaffOrder) => {
    setOrders((prev) => prev.map((order) => (order.id === updated.id ? updated : order)));
    setPastOrders((prev) => prev && prev.map((order) => (order.id === updated.id ? updated : order)));
  }, []);

  /** "Salió" / "Listo" and its undo, on the server so every PC sees it; a pickup also tells the customer. The error, or null */
  const markOut = async (order: StaffOrder, out: boolean): Promise<string | null> => {
    const response = await window.ensushi.api('PATCH', `/api/local/pedidos/${order.id}`, {
      action: out ? 'salio' : 'volver-a-cocina',
    });
    if (response.status === 401) {
      onLoggedOut();
      return null;
    }
    if (response.status !== 200) return errorText(response.data);
    replaceOrder(response.data as StaffOrder);
    // Pickups: "ya está listo"; deliveries: "ya salió", with the link to follow the driver on the map
    if (out) await window.ensushi.openWhatsApp(order.phone, order.deliveryMethod === 'pickup' ? readyMessage(order, settings) : onTheWayMessage(order));
    return null;
  };

  // The shop's PC (prints here, printer chosen) prints the comandas sent from other PCs as the list brings them
  const { printMode, printerName, paperWidth } = settings;
  useEffect(() => {
    if (printMode !== 'local' || !printerName || printingQueue.current) return;
    const waiting = orders.filter((order) => order.printRequestedAt !== null);
    if (waiting.length === 0) return;
    printingQueue.current = true;
    void (async () => {
      for (const order of waiting) {
        // Taken first, so another PC with a printer doesn't print it too (409: someone already did)
        const taken = await window.ensushi.api('PATCH', `/api/local/pedidos/${order.id}`, { action: 'tomar-impresion' });
        if (taken.status !== 200) continue;
        const result = await window.ensushi.print(comandaHtml(taken.data as StaffOrder, paperWidth));
        // If it didn't print, it goes back in line for the next round (and the PC that sent it keeps waiting)
        const marked = await window.ensushi.api('PATCH', `/api/local/pedidos/${order.id}`, {
          action: result.ok ? 'impreso' : 'imprimir-en-local',
        });
        if (marked.status === 200) replaceOrder(marked.data as StaffOrder);
        setQueueError(result.ok ? null : `No se pudo imprimir la comanda #${order.number}: ${result.error}`);
      }
      printingQueue.current = false;
    })();
  }, [orders, printMode, printerName, paperWidth, replaceOrder]);

  /** Deleted for good: out of every list, and out of the editor if it was open */
  const removeOrder = (id: string) => {
    setOrders((prev) => prev.filter((order) => order.id !== id));
    setPastOrders((prev) => prev && prev.filter((order) => order.id !== id));
    setSelectedId(null);
    if (editingId === id) {
      setEditingId(null);
      setEditorShown(false);
    }
  };

  /** From a band, the kitchen or a new order: always one of today's */
  const openOrder = (id: string) => {
    setEditorShown(false);
    setPastDay(null);
    setSelectedId(id);
    setPanel('pedidos');
    document.title = 'EnSushi Local';
  };

  /** An edited order was saved: back to it (on the day being looked at), with the new total */
  const orderEdited = (edited: StaffOrder) => {
    replaceOrder(edited);
    setEditingId(null);
    setEditorShown(false);
    setSelectedId(edited.id);
  };

  /** A new order was saved: on to giving it a time, like any other */
  const orderCreated = (created: StaffOrder, warning?: string) => {
    setCreatedWarning(warning ?? null);
    setOrders((prev) => [created, ...prev]);
    openOrder(created.id);
    setNewOrderKey((key) => key + 1);
  };

  const pending = orders.filter((order) => order.status === 'nuevo');
  const confirmed = orders.filter((order) => order.status === 'confirmado');
  const inKitchen = confirmed.filter((order) => !order.outAt).length;
  // What the list shows: today's, or the day picked to look back
  const shown = pastDay ? (pastOrders ?? []) : orders;
  const shownPending = shown.filter((order) => order.status === 'nuevo');
  const shownOthers = shown.filter((order) => order.status !== 'nuevo');
  const sequence = [...shownPending, ...shownOthers];
  const selected = shown.find((order) => order.id === selectedId) ?? null;
  // Only today's, and only while nobody answered it
  // Any day's (to fix one from the list being looked at), while it isn't rejected
  const editing =
    [...orders, ...(pastOrders ?? [])].find((order) => order.id === editingId && order.status !== 'rechazado') ?? null;
  const showEditor = panel === 'pedidos' && editorShown && editing !== null;
  const shownConfirmed = shown.filter((order) => order.status === 'confirmado');
  // The day's sales only for the admin: the kitchen sees how many, not how much
  const confirmedTotal = role === 'admin' ? ` · ${formatPrice(shownConfirmed.reduce((sum, order) => sum + order.total, 0))}` : '';
  const side = sideOf(panel);
  const nav = NAV.filter((item) => (role === 'admin' ? sideOf(item.panel) === side : !item.adminOnly));
  // Tonight's drivers first, then the usual ones
  const drivers = [...new Set([...orders.flatMap((order) => (order.driver ? [order.driver] : [])), ...usualDrivers])];
  // The list re-renders with every poll (5 s), enough to keep "hace N min" current
  const now = lastUpdate?.getTime() ?? Date.now();
  const oldestPending = pending.reduce<StaffOrder | null>(
    (oldest, order) => (!oldest || order.createdAt < oldest.createdAt ? order : oldest),
    null,
  );

  // ↑ ↓ move through the list (pending first, as shown)
  useEffect(() => {
    if (panel !== 'pedidos' || showEditor) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (event.ctrlKey || event.altKey || event.metaKey || isTyping(event.target)) return;
      if (sequence.length === 0) return;
      event.preventDefault();
      const index = sequence.findIndex((order) => order.id === selectedId);
      const nextIndex =
        index === -1 ? 0 : Math.min(sequence.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)));
      const next = sequence[nextIndex];
      if (!next) return;
      setSelectedId(next.id);
      document.title = 'EnSushi Local';
      document.querySelector(`[data-order="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const listItem = (order: StaffOrder) => {
    const goneAt = order.outAt;
    return (
      <button
        key={order.id}
        data-order={order.id}
        className={`order ${order.status}`}
        aria-current={order.id === selectedId}
        onClick={() => {
          setSelectedId(order.id);
          document.title = 'EnSushi Local';
        }}
      >
        <span className="n">#{order.number}</span>
        <span className="who">{order.customerName}</span>
        {order.status === 'nuevo' ? (
          <span className={isLate(order, now) ? 'wait late' : 'wait'}>{waitingFor(order.createdAt, now)}</span>
        ) : order.status === 'confirmado' ? (
          <span className="tag confirmado">
            <Icon name="check" size="xs" />
            {order.deliveredAt
              ? `entregado ${formatTime(order.deliveredAt)}`
              : goneAt
                ? `${order.deliveryMethod === 'pickup' ? 'listo' : 'salió'} ${formatTime(goneAt)}`
                : `sale ${order.eta ?? ''}`}
          </span>
        ) : (
          <span className="tag rechazado">rechazado</span>
        )}
        <span className="meta">
          {order.status === 'rechazado' ? (
            order.rejectReason
          ) : (
            <>
              <Icon name={order.deliveryMethod === 'delivery' ? 'bike' : 'bag'} size="xs" />
              {order.deliveryMethod === 'delivery' ? 'Envío' : 'Retiro'} · {formatPrice(order.total)}
              {order.manual && ' · a mano'}
              {order.notes && <span className="flag">· con observaciones</span>}
              {order.status === 'confirmado' && order.paymentMethod === 'mixed' && order.cashAmount === null && (
                <span className="flag">· falta el cobro</span>
              )}
            </>
          )}
        </span>
      </button>
    );
  };

  const showPendingBand = (panel !== 'pedidos' || showEditor) && pending.length > 0;
  const showPausedBand = panel !== 'menu' && menu?.ordersPaused === true;

  return (
    <div className="shell">
      <aside className="rail" ref={rail}>
        <img className="logo" src="logo.png" alt="EnSushi" />
        {role === 'admin' && (
          <div className="seg sides" role="group" aria-label="Parte">
            {SIDES.map((option) => (
              <button
                key={option.id}
                aria-pressed={side === option.id}
                onClick={() => {
                  if (option.id !== side) setPanel(lastPanel.current[option.id]);
                }}
              >
                {option.label}
                {option.id === 'gestion' && side === 'local' && lowStock > 0 && (
                  <span className="count" aria-label={`${lowStock} insumos con poco stock`}>
                    {lowStock}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <nav aria-label="Secciones">
          {nav.map((item) => (
            <div key={item.panel} style={{ display: 'contents' }}>
              {item.panel === 'caja' && <div className="sep" />}
              <button className="nav" aria-current={panel === item.panel ? 'page' : undefined} onClick={() => {
                  setPanel(item.panel);
                  // From the rail, Clientes always opens on the list
                  if (item.panel === 'clientes') setClientId(null);
                }}
              >
                <Icon name={item.icon} />
                {item.label}
                {item.panel === 'pedidos' && pending.length > 0 && (
                  <span className="count" aria-label={`${pending.length} por responder`}>
                    {pending.length}
                  </span>
                )}
                {item.panel === 'cocina' && inKitchen > 0 && (
                  <span className="count soft" aria-label={`${inKitchen} en cocina`}>
                    {inKitchen}
                  </span>
                )}
                {item.panel === 'stock' && lowStock > 0 && (
                  <span className="count" aria-label={`${lowStock} insumos con poco stock`}>
                    {lowStock}
                  </span>
                )}
                {item.panel === 'clientes' && toRecover > 0 && (
                  <span className="count soft" aria-label={`${toRecover} para recuperar`}>
                    {toRecover}
                  </span>
                )}
              </button>
            </div>
          ))}
        </nav>
        <div className="foot">
          {updateVersion && (
            <div className="note">
              <span>Versión nueva ({updateVersion}). Se instala al cerrar la app.</span>
              <button className="btn sm" onClick={() => void window.ensushi.installUpdate()}>
                <Icon name="download" size="sm" />
                Actualizar ahora
              </button>
            </div>
          )}
          {queueError && (
            <div className="live down" role="alert">
              {queueError}
            </div>
          )}
          <div className={connection ? 'live down' : 'live'} role="status">
            {connection ?? (lastUpdate ? `Actualizado ${formatTime(lastUpdate)}` : 'Conectando…')}
          </div>
          <button
            className="nav"
            onClick={async () => {
              await window.ensushi.logout();
              onLoggedOut();
            }}
          >
            <Icon name="out" size="sm" />
            Salir
          </button>
        </div>
      </aside>

      <div className="content">
        {showPendingBand && oldestPending && (
          <div className="band" role="alert">
            <Icon name="bell" />
            <strong>{pending.length === 1 ? '1 pedido por responder' : `${pending.length} pedidos por responder`}</strong>
            <span className="num">
              {pending.length === 1 ? 'llegó' : 'el más viejo llegó'} {waitingFor(oldestPending.createdAt, now)}
            </span>
            <button className="btn" onClick={() => openOrder(oldestPending.id)}>
              Ver {pending.length === 1 ? 'pedido' : 'pedidos'} <Icon name="arrow" size="sm" />
            </button>
          </div>
        )}
        {createdWarning && (
          <div className="band calm" role="alert">
            <Icon name="note" />
            <span>{createdWarning}</span>
            <button className="btn" onClick={() => setCreatedWarning(null)}>
              Entendido
            </button>
          </div>
        )}
        {showPausedBand && (
          <div className="band calm">
            <Icon name="pause" />
            <strong>Pedidos pausados por hoy</strong>
            <span>La web no deja mandar pedidos.</span>
            <button className="btn" onClick={() => void resumeOrders()}>
              Reanudar
            </button>
          </div>
        )}

        <div className="body">
          <div hidden={panel !== 'nuevo'}>
            <NewOrder key={newOrderKey} visible={panel === 'nuevo'} onCreated={orderCreated} onCancel={() => setNewOrderKey((key) => key + 1)} />
          </div>
          {editing && (
            <div hidden={!showEditor}>
              <NewOrder
                key={`editar-${editing.id}`}
                visible={showEditor}
                editing={editing}
                onCreated={orderEdited}
                onCancel={() => {
                  setEditingId(null);
                  setEditorShown(false);
                }}
              />
            </div>
          )}
          {panel === 'pedidos' && !showEditor && (
            <div className={selected ? 'split has-selected' : 'split'}>
              <section className="list" aria-label="Lista de pedidos">
                <header>
                  <h1>Pedidos</h1>
                  <div className="days" role="group" aria-label="Día">
                    <button className="choice" aria-pressed={!pastDay} onClick={() => showDay(null)}>
                      Hoy
                    </button>
                    <button className="choice" aria-pressed={pastDay === dayBefore(today())} onClick={() => showDay(dayBefore(today()))}>
                      Ayer
                    </button>
                    <input
                      type="date"
                      aria-label="Otro día"
                      max={today()}
                      value={pastDay ?? today()}
                      onChange={(e) => e.target.value && showDay(e.target.value)}
                    />
                  </div>
                  <span className="today num">
                    {pastDay
                      ? `${dayLabel(pastDay)}: ${shownConfirmed.length} ${shownConfirmed.length === 1 ? 'confirmado' : 'confirmados'}${confirmedTotal}`
                      : shownConfirmed.length === 0
                        ? 'Hoy todavía no hay confirmados'
                        : `Hoy: ${shownConfirmed.length} ${shownConfirmed.length === 1 ? 'confirmado' : 'confirmados'}${confirmedTotal}`}
                  </span>
                </header>
                {pastDay && pending.length > 0 && (
                  <button className="back-today" onClick={() => showDay(null)}>
                    {pending.length === 1 ? 'Hoy hay 1 pedido por responder' : `Hoy hay ${pending.length} pedidos por responder`}
                    <Icon name="arrow" size="xs" />
                  </button>
                )}
                {shownPending.length > 0 && (
                  <>
                    <div className="group">
                      <span>Por responder</span>
                      <span className="shortcut-hint">↑ ↓ para moverte</span>
                    </div>
                    <div className="order-list">{shownPending.map(listItem)}</div>
                  </>
                )}
                {shownOthers.length > 0 && (
                  <>
                    <div className="group">
                      <span>Respondidos</span>
                    </div>
                    <div className="order-list">{shownOthers.map(listItem)}</div>
                  </>
                )}
                {pastDay && pastError && <p className="empty error">{pastError}</p>}
                {pastDay && !pastError && !pastOrders && <p className="empty">Cargando…</p>}
                {pastDay && pastOrders?.length === 0 && <p className="empty">Ese día no hubo pedidos.</p>}
                {!pastDay && orders.length === 0 && (
                  <p className="empty">{connection ? 'Sin conexión: la lista vuelve sola cuando haya.' : 'Todavía no hay pedidos hoy.'}</p>
                )}
              </section>
              {selected ? (
                <OrderDetail
                  key={selected.id}
                  order={selected}
                  settings={settings}
                  now={now}
                  trip={suggestionFor(selected, orders, shopMap, streets, new Date(now))}
                  drivers={drivers}
                  onUpdated={replaceOrder}
                  onDeleted={removeOrder}
                  canDelete={role === 'admin'}
                  onBack={() => setSelectedId(null)}
                  onEdit={() => {
                    setEditingId(selected.id);
                    setEditorShown(true);
                  }}
                  onOpenClient={(id) => {
                    setClientId(id);
                    setPanel('clientes');
                  }}
                />
              ) : (
                <div className="center-screen">
                  <p className="muted" style={{ textAlign: 'center' }}>
                    {pending.length > 0 ? 'Elegí un pedido de la lista (o tocá ↓).' : 'Elegí un pedido de la lista.'}
                  </p>
                </div>
              )}
            </div>
          )}
          {panel === 'cocina' && (
            <Kitchen
              orders={orders}
              onGone={(order) => markOut(order, true)}
              onBack={(order) => markOut(order, false)}
              onPacked={async (order, packed) => {
                const response = await window.ensushi.api('PATCH', `/api/local/pedidos/${order.id}`, { action: 'empaque', packed });
                if (response.status !== 200) return errorText(response.data);
                replaceOrder(response.data as StaffOrder);
                return null;
              }}
              onOpen={openOrder}
            />
          )}
          <div hidden={panel !== 'caja'}>
            <Cash visible={panel === 'caja'} />
          </div>
          {panel === 'menu' && <MenuToday menu={menu} loadError={menuError} onChange={setMenu} />}
          {panel === 'codigos' && <DiscountCodes />}
          {panel === 'adelantar' && role === 'admin' && <Prep />}
          {panel === 'ventas' && role === 'admin' && <Sales />}
          {panel === 'stock' && role === 'admin' && <Stock onLow={setLowStock} />}
          {role === 'admin' && (
            <div hidden={panel !== 'costos'}>
              <Costs visible={panel === 'costos'} />
            </div>
          )}
          {panel === 'mapa' && <MapScreen orders={orders} server={settings.serverUrl} onOpen={openOrder} canFixShop={role === 'admin'} />}
          {panel === 'repartir' && username && <DeliveryApp username={username} server={settings.serverUrl} embedded onLoggedOut={onLoggedOut} />}
          {panel === 'clientes' && <Clients openId={clientId} onOpen={setClientId} server={settings.serverUrl} />}
          {panel === 'ajustes' && <SettingsPanel settings={settings} onSaved={onSettingsSaved} />}
        </div>
      </div>
    </div>
  );
}
