import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { placeKey } from '../../../src/lib/places';
import type {
  ClientAddress,
  ClientDetail,
  ClientSummary,
  ManualLineRef,
  ManualOrderInput,
  OrderQuote,
  StaffBoxSize,
  StaffCatalog,
  StaffOrder,
} from '../../../src/types/pedidos';
import type { ApiResponse } from '../shared/bridge';
import { DELIVERY_LABELS, formatPhone, formatPrice, PAYMENT_LABELS } from '../shared/textos';

import { ClientFields } from './ClientFields';
import { Icon } from './ui';

const errorOf = (response: ApiResponse, fallback: string): string => {
  const { data } = response;
  return typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : fallback;
};

interface DraftLine {
  /** Two equal lines add up: this tells them apart */
  key: string;
  name: string;
  detail: string | null;
  /** Only to show it; the amounts that count come from the server's quote */
  unitPrice: number;
  quantity: number;
  ref: ManualLineRef;
}

const BOX_TAB = 'box';
const CUSTOM_TAB = 'custom';

/** Pesos as typed ("12.500", "$ 9000") → integer, or null if there's no number */
const readPesos = (value: string): number | null => {
  const digits = value.replace(/\D/g, '');
  return digits ? Number(digits) : null;
};

/** Same key for the same line, whether it's added now or comes from a saved order */
const lineKey = (ref: ManualLineRef): string => {
  switch (ref.kind) {
    case 'box':
      return `box:${ref.size}:${JSON.stringify(Object.entries(ref.steps).sort(([a], [b]) => a.localeCompare(b)))}`;
    case 'extra':
      return `extra:${ref.itemId}`;
    case 'product':
      return `product:${ref.productId}:${ref.pieces ?? ''}:${ref.optionId ?? ''}`;
    case 'custom':
      return `custom:${ref.name}:${ref.detail ?? ''}:${ref.price}`;
  }
};

/**
 * The lines of a saved order back into the draft: names and prices as they were saved, the server prices them again.
 * Orders saved before lines were kept as references come back as lines typed by hand, as they were printed.
 */
const linesOf = (order: StaffOrder): DraftLine[] => {
  if (!order.items) {
    return order.lines.map((saved) => {
      const even = saved.quantity > 0 && saved.subtotal % saved.quantity === 0;
      const quantity = even ? saved.quantity : 1;
      const name = even ? saved.name : `${saved.quantity}x ${saved.name}`;
      const ref: ManualLineRef = { kind: 'custom', name, detail: saved.detail, price: saved.subtotal / quantity };
      return { key: lineKey(ref), name, detail: saved.detail, unitPrice: ref.price, quantity, ref };
    });
  }
  return order.items.map(({ quantity, ...ref }, index) => {
    const saved = order.lines[index];
    return {
      key: lineKey(ref),
      name: saved?.name ?? 'Producto',
      detail: saved?.detail ?? null,
      unitPrice: saved && saved.quantity > 0 ? Math.round(saved.subtotal / saved.quantity) : 0,
      quantity,
      ref,
    };
  });
};

interface CustomLineFormProps {
  onAdd: (line: Omit<DraftLine, 'quantity' | 'key'>, quantity: number) => void;
}

/** Anything that isn't on the menu (or a menu thing with another price): name, detail and price as typed */
function CustomLineForm({ onAdd }: CustomLineFormProps) {
  const [name, setName] = useState('');
  const [detail, setDetail] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState(1);
  const pesos = readPesos(price);
  const ready = name.trim().length > 0 && pesos !== null;

  const add = () => {
    if (!ready || pesos === null) return;
    const ref: ManualLineRef = { kind: 'custom', name: name.trim(), detail: detail.trim() || null, price: pesos };
    onAdd({ name: ref.name, detail: ref.detail, unitPrice: pesos, ref }, quantity);
    setName('');
    setDetail('');
    setPrice('');
    setQuantity(1);
  };

  return (
    <form
      style={{ display: 'grid', gap: 12 }}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <p className="muted small">
        Lo que no está en el menú, o algo del menú con otro precio: piezas sueltas, un roll fuera de la caja, un cambio que pidió el
        cliente. Va tal cual a la comanda y al total (sin descuentos).
      </p>
      <div className="field">
        <label htmlFor="custom-name">Qué es</label>
        <input id="custom-name" maxLength={80} placeholder="Roll New York 5 piezas" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="custom-detail">Detalle (opcional)</label>
        <input id="custom-detail" maxLength={160} placeholder="sin queso" value={detail} onChange={(e) => setDetail(e.target.value)} />
      </div>
      <div className="inline">
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="custom-price">Precio de cada uno</label>
          <input id="custom-price" inputMode="numeric" className="num" placeholder="$ 0" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div className="field">
          <span className="label">Cantidad</span>
          <span className="stepper">
            <button type="button" className="btn sm icon-only" aria-label="Uno menos" disabled={quantity <= 1} onClick={() => setQuantity((q) => q - 1)}>
              <Icon name="minus" size="sm" />
            </button>
            <span className="value">{quantity}</span>
            <button type="button" className="btn sm icon-only" aria-label="Uno más" onClick={() => setQuantity((q) => q + 1)}>
              <Icon name="plus" size="sm" />
            </button>
          </span>
        </div>
      </div>
      <div className="inline">
        <span className="num" style={{ flex: 1 }}>
          {pesos !== null && quantity > 1 ? `${quantity} × ${formatPrice(pesos)} = ${formatPrice(pesos * quantity)}` : ''}
        </span>
        <button type="submit" className="btn primary" disabled={!ready}>
          <Icon name="plus" size="sm" />
          Sumar al pedido
        </button>
      </div>
    </form>
  );
}

const sold = (
  <span className="tag out" style={{ marginLeft: 10 }}>
    Agotado hoy
  </span>
);

interface BoxBuilderProps {
  catalog: StaffCatalog;
  onAdd: (line: Omit<DraftLine, 'quantity' | 'key'>) => void;
}

/** Arma tu combo: the same sizes and combinations as the web, which the server checks again */
function BoxBuilder({ catalog, onAdd }: BoxBuilderProps) {
  const { sizes, items, name: boxName } = catalog.box;
  const [sizeId, setSizeId] = useState(sizes[0]?.id ?? '');
  const [steps, setSteps] = useState<Record<string, number>>({});
  const size: StaffBoxSize | undefined = sizes.find((candidate) => candidate.id === sizeId);

  const count = (group: 'rolls' | 'nigiris') =>
    items.filter((item) => item.group === group).reduce((sum, item) => sum + item.step * (steps[item.id] ?? 0), 0);
  const rollPieces = count('rolls');
  const nigiris = count('nigiris');
  const valid = size?.combinations.some(
    (combination) => combination.rollPieces === rollPieces && nigiris >= combination.nigiris.min && nigiris <= combination.nigiris.max,
  );
  const chosen = items.filter((item) => (steps[item.id] ?? 0) > 0);
  const hasSoldOut = chosen.some((item) => item.soldOut);

  const change = (id: string, delta: number) =>
    setSteps((prev) => {
      const next = Math.max(0, (prev[id] ?? 0) + delta);
      const { [id]: _removed, ...rest } = prev;
      return next === 0 ? rest : { ...rest, [id]: next };
    });

  const add = () => {
    if (!size) return;
    const orderedSteps = Object.fromEntries(chosen.map((item) => [item.id, steps[item.id] ?? 0]));
    onAdd({
      name: `${boxName} · ${size.name}`,
      detail: chosen.map((item) => `${item.name} ${item.step * (steps[item.id] ?? 0)}`).join(', '),
      unitPrice: chosen.reduce((sum, item) => sum + item.price * (steps[item.id] ?? 0), 0),
      ref: { kind: 'box', size: size.id, steps: orderedSteps },
    });
    setSteps({});
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {catalog.cutoffPassed && (
        <div className="notice soft">
          Ya pasaron las {catalog.cutoffPassed}: en la web los rolls y nigiris están cortados. Sumalos solo si la cocina llega.
        </div>
      )}
      <div className="inline">
        <div className="choices" role="group" aria-label="Tamaño de la caja">
          {sizes.map((candidate) => (
            <button key={candidate.id} className="choice" aria-pressed={candidate.id === sizeId} onClick={() => setSizeId(candidate.id)}>
              {candidate.name}
            </button>
          ))}
        </div>
        {size && <span className="muted small">Entra: {size.fits.join(' · ')}</span>}
      </div>
      <table>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className={item.soldOut ? 'off' : undefined}>
              <td>
                <span className="name">{item.name}</span>
                {item.soldOut && sold}
                <span className="detail-line num">
                  {formatPrice(item.price)} {item.step > 1 ? `cada ${item.step}` : 'c/u'}
                </span>
              </td>
              <td className="actions">
                <span className="stepper">
                  <button className="btn sm icon-only" aria-label={`Sacar ${item.name}`} disabled={!steps[item.id]} onClick={() => change(item.id, -1)}>
                    <Icon name="minus" size="sm" />
                  </button>
                  <span className="value">{item.step * (steps[item.id] ?? 0)}</span>
                  <button className="btn sm icon-only" aria-label={`Sumar ${item.name}`} disabled={item.soldOut} onClick={() => change(item.id, 1)}>
                    <Icon name="plus" size="sm" />
                  </button>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="inline">
        <span className="num" style={{ flex: 1 }}>
          {rollPieces} piezas + {nigiris} nigiris
          {chosen.length > 0 && !valid && <span className="error"> · no es una combinación de esta caja</span>}
        </span>
        <button className="btn primary" disabled={!valid || hasSoldOut} onClick={add}>
          <Icon name="plus" size="sm" />
          Sumar caja
        </button>
      </div>
    </div>
  );
}

interface NewOrderProps {
  /** Kept mounted while hidden, so answering another order doesn't lose what was being loaded */
  visible: boolean;
  /** A saved order loaded by hand, to change it while it's still "nuevo"; without it, a new one */
  editing?: StaffOrder;
  /** Saved: the new order, or the edited one */
  /** `warning`: the order was saved but something after it failed (saving the client) */
  onCreated: (order: StaffOrder, warning?: string) => void;
  onCancel: () => void;
}

/** An order that came by WhatsApp, loaded by hand. It's saved as "nuevo": time, message and comanda follow as with any other. */
export function NewOrder({ visible, editing, onCreated, onCancel }: NewOrderProps) {
  const [catalog, setCatalog] = useState<StaffCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [tab, setTab] = useState<string>(BOX_TAB);
  const [lines, setLines] = useState<DraftLine[]>(() => (editing ? linesOf(editing) : []));

  const [name, setName] = useState(editing?.customerName ?? '');
  const [phone, setPhone] = useState(editing ? formatPhone(editing.phone) : '');
  // The saved client whose phone this is; "Guardar como cliente" for one that isn't anyone's
  const [client, setClient] = useState<ClientSummary | null>(null);
  const [saveClient, setSaveClient] = useState(false);
  // A phone that's a saved client's also brings their name, if none was typed
  const recognizeClient = useCallback((found: ClientSummary | null) => {
    setClient(found);
    if (found) setName((current) => (current.trim() ? current : found.name));
  }, []);
  // Emptying the name of a saved client lets go of them: the phone goes too (and with it the address it filled), so
  // another client can be chosen without clearing each field
  const changeName = (value: string) => {
    setName(value);
    if (value.trim() === '' && client) {
      setPhone('');
      setSaveClient(false);
    }
  };
  const [delivery, setDelivery] = useState<ManualOrderInput['deliveryMethod']>(editing?.deliveryMethod ?? null);
  const deliveryRef = useRef(delivery);
  deliveryRef.current = delivery;
  const [address, setAddress] = useState(editing?.address ?? '');
  // The saved client's addresses (their usual one first), and the one this screen filled in by itself: that one is
  // replaced if the client changes, a typed one never is
  const [clientAddresses, setClientAddresses] = useState<ClientAddress[]>([]);
  const autoAddress = useRef<string | null>(null);
  const fillAddress = (candidates: ClientAddress[]) => {
    const usual = candidates[0]?.address;
    if (!usual) return;
    const filled = autoAddress.current;
    setAddress((current) => {
      if (current.trim() !== '' && current !== filled) return current;
      autoAddress.current = usual;
      return usual;
    });
  };
  // The client's addresses, once their phone is recognized; for a delivery, the usual one goes in by itself
  const clientId = client?.id ?? null;
  useEffect(() => {
    if (!clientId) {
      setClientAddresses([]);
      // A phone that's nobody's (or another client's): the address filled for the previous one goes away
      const filled = autoAddress.current;
      autoAddress.current = null;
      if (filled) setAddress((current) => (current === filled ? '' : current));
      return;
    }
    let stale = false;
    void window.ensushi.api('GET', `/api/local/clientes/${clientId}`).then((response) => {
      if (stale || response.status !== 200) return;
      const detail = response.data as ClientDetail;
      const candidates = Array.isArray(detail.addresses) ? detail.addresses : [];
      // Their four most asked are enough to choose from here (Clientes has all of them)
      setClientAddresses(candidates.slice(0, 4));
      if (deliveryRef.current === 'delivery') fillAddress(candidates);
    });
    return () => {
      stale = true;
    };
    // fillAddress only touches state setters and refs
  }, [clientId]);
  const [payment, setPayment] = useState<ManualOrderInput['paymentMethod']>(editing?.paymentMethod ?? null);
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [codeInput, setCodeInput] = useState(editing?.discountCode ?? '');
  const [code, setCode] = useState(editing?.discountCode ?? '');
  // A total typed by hand (a deal, a fix): replaces the computed one; null = the computed one
  const [totalOverride, setTotalOverride] = useState<number | null>(editing && editing.adjustment !== 0 ? editing.total : null);
  const [totalInput, setTotalInput] = useState<string | null>(null);
  // Confirmed orders: their time can change too
  const [eta, setEta] = useState(editing?.eta ?? '');

  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Asked again each time the panel opens: sold-out marks may have changed
  useEffect(() => {
    if (!visible) return;
    void window.ensushi.api('GET', '/api/local/catalogo').then((response) => {
      if (response.status === 200) {
        setCatalog(response.data as StaffCatalog);
        setCatalogError(null);
      } else setCatalogError(errorOf(response, 'No se pudo cargar el menú.'));
    });
  }, [visible]);

  const items = useMemo(() => lines.map((line) => ({ ...line.ref, quantity: line.quantity })), [lines]);

  // The total comes from the server, with the same discounts and delivery fee the order will have
  useEffect(() => {
    if (items.length === 0) {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      const body = { items, deliveryMethod: delivery, discountCode: code, ...(editing && { orderId: editing.id }) };
      void window.ensushi.api('POST', '/api/local/pedidos/presupuesto', body).then((response) => {
        if (stale) return;
        if (response.status === 200) {
          setQuote(response.data as OrderQuote);
          setQuoteError(null);
        } else {
          setQuote(null);
          setQuoteError(errorOf(response, 'No se pudo calcular el total.'));
        }
      });
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [items, delivery, code, editing]);

  const addLine = (added: Omit<DraftLine, 'quantity' | 'key'>, quantity = 1) => {
    const line = { ...added, key: lineKey(added.ref) };
    setLines((prev) =>
      prev.some((other) => other.key === line.key)
        ? prev.map((other) => (other.key === line.key ? { ...other, quantity: other.quantity + quantity } : other))
        : [...prev, { ...line, quantity }],
    );
  };

  const changeQuantity = (key: string, delta: number) =>
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, quantity: line.quantity + delta } : line)).filter((line) => line.quantity > 0));

  const missing = [
    lines.length === 0 && 'algo para pedir',
    name.trim().length < 2 && 'nombre',
    !phone.trim() && 'celular',
    !delivery && 'entrega',
    delivery === 'delivery' && address.trim().length < 5 && 'dirección',
    !payment && 'pago',
    editing?.status === 'confirmado' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(eta) && 'hora (HH:MM)',
  ].filter((part): part is string => Boolean(part));

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    const input: ManualOrderInput = {
      name,
      phone,
      deliveryMethod: delivery,
      address,
      paymentMethod: payment,
      notes,
      discountCode: code,
      items,
      totalOverride,
      ...(editing?.status === 'confirmado' && { eta }),
    };
    const response = editing
      ? await window.ensushi.api('PUT', `/api/local/pedidos/${editing.id}`, input)
      : await window.ensushi.api('POST', '/api/local/pedidos', input);
    setSaving(false);
    if (response.status !== (editing ? 200 : 201)) {
      setSaveError(errorOf(response, 'No se pudo guardar el pedido.'));
      return;
    }
    const order = response.data as StaffOrder;
    if (saveClient && !client) {
      // Saving the client also makes this order theirs (it has their phone)
      const saved = await window.ensushi.api('POST', '/api/local/clientes', { name, phone });
      if (saved.status === 201) {
        const created = saved.data as ClientSummary;
        onCreated({ ...order, clientId: created.id, clientName: created.name });
        return;
      }
      onCreated(order, `El pedido #${order.number} se guardó, pero no el cliente: ${errorOf(saved, 'error del servidor')}. Probá con "Guardar como cliente" en el pedido.`);
      return;
    }
    onCreated(order);
  };

  if (!catalog) {
    return (
      <div className="page">
        <p className={catalogError ? 'error' : 'muted'}>{catalogError ?? 'Cargando…'}</p>
      </div>
    );
  }

  const group = catalog.groups.find((candidate) => candidate.name === tab);

  return (
    <div className="page" style={{ maxWidth: 1240 }}>
      <div className="page-head">
        <div>
          <h1>{editing ? `Editar pedido #${editing.number}` : 'Nuevo pedido'}</h1>
          <p className="muted">
            {editing
              ? editing.status === 'confirmado'
                ? 'Ya está confirmado: después de guardar, volvé a imprimir la comanda y avisale al cliente con "Volver a abrir WhatsApp".'
                : 'Cambiá lo que te pida el cliente y guardá: el total se calcula de nuevo. Lo podés editar las veces que quieras.'
              : 'Para los que piden por WhatsApp. Después de guardarlo le ponés la hora y se confirma como cualquier otro. Lo podés editar cuando quieras.'}
          </p>
        </div>
      </div>
      <div className="new-order">
        <section className="block">
          <div className="choices" role="group" aria-label="Sección del menú">
            <button className="choice" aria-pressed={tab === BOX_TAB} onClick={() => setTab(BOX_TAB)}>
              {catalog.box.name}
            </button>
            {catalog.groups.map((candidate) => (
              <button key={candidate.name} className="choice" aria-pressed={tab === candidate.name} onClick={() => setTab(candidate.name)}>
                {candidate.name}
              </button>
            ))}
            <button className="choice" aria-pressed={tab === CUSTOM_TAB} onClick={() => setTab(CUSTOM_TAB)}>
              <Icon name="plus" size="sm" />
              Otra cosa
            </button>
          </div>

          {tab === BOX_TAB && <BoxBuilder catalog={catalog} onAdd={(line) => addLine(line)} />}
          {tab === CUSTOM_TAB && <CustomLineForm onAdd={addLine} />}
          {group && (
            <table>
              <tbody>
                {group.items.map((item) => (
                  <tr key={item.id} className={item.soldOut ? 'off' : undefined}>
                    <td>
                      <span className="name">{item.name}</span>
                      {item.soldOut && sold}
                    </td>
                    <td className="actions">
                      <span className="inline">
                        {item.choices.map((choice) => (
                          <button
                            key={choice.label ?? 'unica'}
                            className="btn sm num"
                            disabled={item.soldOut}
                            onClick={() =>
                              addLine({
                                name: choice.label ? `${item.name} · ${choice.label}` : item.name,
                                detail: null,
                                unitPrice: choice.price,
                                ref: choice.line,
                              })
                            }
                          >
                            {choice.label ? `${choice.label} · ` : <Icon name="plus" size="xs" />}
                            {formatPrice(choice.price)}
                          </button>
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <div style={{ display: 'grid', gap: 20 }}>
          <section className="block">
            <h2>Pedido</h2>
            {lines.length === 0 ? (
              <p className="muted">Todavía no sumaste nada.</p>
            ) : (
              <table className="lines">
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.key}>
                      <td className="name">
                        {line.name}
                        {line.detail && <span className="detail-line">{line.detail}</span>}
                        <span className="stepper" style={{ marginTop: 6 }}>
                          <button className="btn sm icon-only" aria-label={`Sacar uno de ${line.name}`} onClick={() => changeQuantity(line.key, -1)}>
                            <Icon name="minus" size="sm" />
                          </button>
                          <span className="value">{line.quantity}</span>
                          <button className="btn sm icon-only" aria-label={`Sumar uno de ${line.name}`} onClick={() => changeQuantity(line.key, 1)}>
                            <Icon name="plus" size="sm" />
                          </button>
                        </span>
                      </td>
                      <td className="amt">{formatPrice(line.unitPrice * line.quantity)}</td>
                    </tr>
                  ))}
                  {quote && quote.discountAmount > 0 && (
                    <tr className="sub">
                      <td>Descuento ({quote.discountLabel})</td>
                      <td className="amt kin">−{formatPrice(quote.discountAmount)}</td>
                    </tr>
                  )}
                  {quote && quote.deliveryFee > 0 && (
                    <tr className="sub">
                      <td>Envío</td>
                      <td className="amt">{formatPrice(quote.deliveryFee)}</td>
                    </tr>
                  )}
                  {totalOverride !== null && quote && (
                    <tr className="sub">
                      <td>Calculado {formatPrice(quote.total)} · ajuste a mano</td>
                      <td className="amt">
                        {totalOverride - quote.total >= 0 ? '+' : '−'}
                        {formatPrice(Math.abs(totalOverride - quote.total))}
                      </td>
                    </tr>
                  )}
                  <tr className="total">
                    <td>Total{totalOverride !== null ? ' (a mano)' : ''}</td>
                    <td className="amt">{totalOverride !== null ? formatPrice(totalOverride) : quote ? formatPrice(quote.total) : '—'}</td>
                  </tr>
                </tbody>
              </table>
            )}
            {quoteError && <p className="error">{quoteError}</p>}
            {lines.length > 0 &&
              (totalInput !== null ? (
                <form
                  className="inline nowrap"
                  style={{ marginTop: 10 }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const pesos = readPesos(totalInput);
                    if (pesos === null) return;
                    setTotalOverride(pesos);
                    setTotalInput(null);
                  }}
                >
                  <input
                    aria-label="Total a mano"
                    className="num"
                    inputMode="numeric"
                    autoFocus
                    placeholder="$ 0"
                    value={totalInput}
                    onChange={(e) => setTotalInput(e.target.value)}
                  />
                  <button type="submit" className="btn primary" disabled={readPesos(totalInput) === null}>
                    Usar este total
                  </button>
                  <button type="button" className="btn ghost" onClick={() => setTotalInput(null)}>
                    Cancelar
                  </button>
                </form>
              ) : (
                <div className="inline" style={{ marginTop: 10 }}>
                  <button className="btn sm" onClick={() => setTotalInput(String(totalOverride ?? quote?.total ?? ''))}>
                    Cambiar el total
                  </button>
                  {totalOverride !== null && (
                    <button className="btn sm ghost" onClick={() => setTotalOverride(null)}>
                      Volver al calculado
                    </button>
                  )}
                </div>
              ))}
          </section>

          <section className="block">
            <h2>Cliente</h2>
            <ClientFields
              name={name}
              phone={phone}
              onName={changeName}
              onPhone={setPhone}
              client={client}
              onClient={recognizeClient}
              saveClient={saveClient}
              onSaveClient={setSaveClient}
            />
            <div className="field">
              <span className="label">Entrega</span>
              <div className="choices" role="group" aria-label="Entrega">
                {(['pickup', 'delivery'] as const).map((method) => (
                  <button
                    key={method}
                    className="choice"
                    aria-pressed={delivery === method}
                    onClick={() => {
                      setDelivery(method);
                      if (method === 'delivery') fillAddress(clientAddresses);
                    }}
                  >
                    <Icon name={method === 'delivery' ? 'bike' : 'bag'} size="sm" />
                    {DELIVERY_LABELS[method]}
                  </button>
                ))}
              </div>
            </div>
            {delivery === 'delivery' && (
              <div className="field">
                <label htmlFor="manual-address">Dirección</label>
                <input id="manual-address" maxLength={160} value={address} onChange={(e) => setAddress(e.target.value)} />
                {(() => {
                  const current = clientAddresses.find((entry) => placeKey(entry.address) === placeKey(address));
                  const others = clientAddresses.filter((entry) => entry !== current);
                  if (!client || clientAddresses.length === 0) return null;
                  const where =
                    current?.place?.status === 'confirmada'
                      ? 'ubicación confirmada'
                      : current?.place?.status === 'aproximada'
                        ? 'ubicación aproximada'
                        : 'sin ubicar en el mapa';
                  return (
                    <span className="hint">
                      {current && (
                        <>
                          {current === clientAddresses[0] ? 'La de siempre' : 'Una de las'} de {client.name} ·{' '}
                          {current.count === 0 ? 'cargada a mano' : current.count === 1 ? '1 envío' : `${current.count} envíos`} · {where}.
                          {current === clientAddresses[0] && ' Si hoy es otra, cambiala.'}
                        </>
                      )}
                      {others.length > 0 && (
                        <span className="inline" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                          {current ? 'Otras suyas:' : `Las de ${client.name}:`}
                          {others.map((entry) => (
                            <button
                              key={entry.address}
                              type="button"
                              className="btn sm"
                              onClick={() => {
                                autoAddress.current = entry.address;
                                setAddress(entry.address);
                              }}
                            >
                              {entry.address}
                            </button>
                          ))}
                        </span>
                      )}
                    </span>
                  );
                })()}
              </div>
            )}
            <div className="field">
              <span className="label">Pago</span>
              <div className="choices" role="group" aria-label="Pago">
                {(['cash', 'transfer', 'mixed'] as const).map((method) => (
                  <button key={method} className="choice" aria-pressed={payment === method} onClick={() => setPayment(method)}>
                    {PAYMENT_LABELS[method]}
                  </button>
                ))}
              </div>
            </div>
            {editing?.status === 'confirmado' && (
              <div className="field">
                <label htmlFor="manual-eta">Sale aprox. a las</label>
                <input id="manual-eta" className="num" placeholder="21:30" maxLength={5} value={eta} onChange={(e) => setEta(e.target.value)} />
              </div>
            )}
            <div className="field">
              <label htmlFor="manual-notes">Observaciones (opcional)</label>
              <input id="manual-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="manual-code">Código de descuento (opcional)</label>
              {code ? (
                <div className="inline">
                  <span className="tag confirmado">{code}</span>
                  <button
                    className="btn sm"
                    onClick={() => {
                      setCode('');
                      setCodeInput('');
                    }}
                  >
                    Quitar
                  </button>
                </div>
              ) : (
                <div className="inline nowrap">
                  <input id="manual-code" value={codeInput} onChange={(e) => setCodeInput(e.target.value)} />
                  <button className="btn" disabled={!codeInput.trim()} onClick={() => setCode(codeInput.trim())}>
                    Aplicar
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              <button className="btn primary" style={{ minHeight: 52 }} disabled={missing.length > 0 || !quote || saving} onClick={() => void save()}>
                {saving
                  ? 'Guardando…'
                  : `${editing ? 'Guardar cambios' : 'Guardar pedido'}${
                      totalOverride !== null ? ` · ${formatPrice(totalOverride)}` : quote ? ` · ${formatPrice(quote.total)}` : ''
                    }`}
              </button>
              {missing.length > 0 && <p className="muted small">Falta: {missing.join(', ')}.</p>}
              {saveError && <p className="error">{saveError}</p>}
              <button className="btn ghost" onClick={onCancel}>
                {editing ? 'Volver sin guardar' : 'Empezar de nuevo'}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
