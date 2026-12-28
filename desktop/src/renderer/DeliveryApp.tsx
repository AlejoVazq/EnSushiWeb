import { useCallback, useEffect, useState } from "react";

import type { StaffOrder } from "../../../src/types/pedidos";
import { cashCollected } from "../shared/caja";
import { formatPhone, formatTime } from "../shared/textos";

import { describeCollection } from "./Delivery";
import { errorOf } from "./ui";

const POLL_MS = 10_000;

/** The name the server writes in "Quién lo lleva" for this user ("alejandro" → "Alejandro") */
const driverName = (username: string) =>
  username.charAt(0).toUpperCase() + username.slice(1);

interface CardProps {
  order: StaffOrder;
  mine: boolean;
  busy: boolean;
  onAction: (
    order: StaffOrder,
    action: "tomar-envio" | "entregado" | "no-entregado",
  ) => void;
}

/** One delivery: where it goes, how much to charge, and the driver's buttons */
function DeliveryCard({ order, mine, busy, onAction }: CardProps) {
  const delivered = order.deliveredAt !== null;
  const mapsUrl = order.place?.mapsUrl ?? null;
  return (
    <article
      className="block"
      style={{ gap: 12, opacity: delivered ? 0.7 : 1 }}
    >
      <div
        className="inline"
        style={{ justifyContent: "space-between", alignItems: "baseline" }}
      >
        <h2 style={{ margin: 0 }}>
          #{order.number} {order.customerName}
        </h2>
        {delivered ? (
          <span className="tag out">
            entregado {formatTime(order.deliveredAt ?? "")}
          </span>
        ) : (
          order.eta && (
            <span className="tag confirmado num">sale {order.eta}</span>
          )
        )}
      </div>
      <div style={{ fontSize: 18, fontWeight: 700 }}>{order.address}</div>
      {order.place?.status === "confirmada" && (
        <span className="muted small">Ubicación confirmada</span>
      )}
      {order.notes && <div className="notes">Obs.: {order.notes}</div>}
      <div className="muted small">
        {order.lines
          .map((line) => `${line.quantity}x ${line.name}`)
          .join(" · ")}
      </div>
      <div style={{ fontSize: 20, fontWeight: 800 }}>
        {describeCollection(order)}
      </div>
      {!delivered && (
        <div className="inline" style={{ gap: 8, flexWrap: "wrap" }}>
          {mapsUrl && (
            <button
              className="btn"
              onClick={() => void window.ensushi.openLink(mapsUrl)}
            >
              Ver en el mapa
            </button>
          )}
          <a
            className="btn"
            style={{ textDecoration: "none" }}
            href={`tel:+${order.phone}`}
          >
            Llamar {formatPhone(order.phone)}
          </a>
          <button
            className="btn ghost"
            onClick={() => void window.ensushi.openWhatsApp(order.phone, "")}
          >
            WhatsApp
          </button>
        </div>
      )}
      <div className="inline" style={{ gap: 8 }}>
        {!mine && (
          <button
            className="btn primary"
            style={{ flex: 1, minHeight: 52 }}
            disabled={busy}
            onClick={() => onAction(order, "tomar-envio")}
          >
            Lo llevo yo
          </button>
        )}
        {mine && !delivered && (
          <button
            className="btn primary"
            style={{ flex: 1, minHeight: 52 }}
            disabled={busy}
            onClick={() => onAction(order, "entregado")}
          >
            Entregado
          </button>
        )}
        {mine && delivered && (
          <button
            className="btn ghost sm"
            disabled={busy}
            onClick={() => onAction(order, "no-entregado")}
          >
            No, todavía no lo entregué
          </button>
        )}
      </div>
    </article>
  );
}

/**
 * A driver's whole app (role delivery): tonight's deliveries that are theirs or nobody's, how much to charge each,
 * the map, calling the customer and "Entregado". Nothing else of the shop is reachable from here (the server
 * answers a driver only these).
 */
export function DeliveryApp({
  username,
  onLoggedOut,
}: {
  username: string;
  onLoggedOut: () => void;
}) {
  const [orders, setOrders] = useState<StaffOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const name = driverName(username);

  const refresh = useCallback(async () => {
    const response = await window.ensushi.api("GET", "/api/local/pedidos");
    if (response.status === 401) {
      onLoggedOut();
      return;
    }
    if (response.status === 200 && Array.isArray(response.data)) {
      setOrders(response.data as StaffOrder[]);
      setError(null);
    } else setError(errorOf(response, "No se pudieron cargar los envíos."));
  }, [onLoggedOut]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const act = async (
    order: StaffOrder,
    action: "tomar-envio" | "entregado" | "no-entregado",
  ) => {
    setBusyId(order.id);
    const response = await window.ensushi.api(
      "PATCH",
      `/api/local/pedidos/${order.id}`,
      { action },
    );
    setBusyId(null);
    if (response.status !== 200)
      setError(errorOf(response, "No se pudo guardar."));
    await refresh();
  };

  const isMine = (order: StaffOrder) =>
    (order.driver ?? "").toLowerCase() === username.toLowerCase();
  const mine = (orders ?? []).filter(
    (order) => isMine(order) && order.deliveredAt === null,
  );
  const free = (orders ?? []).filter((order) => order.driver === null);
  const done = (orders ?? []).filter(
    (order) => isMine(order) && order.deliveredAt !== null,
  );
  const toCharge = mine.reduce(
    (sum, order) => sum + (cashCollected(order) ?? 0),
    0,
  );

  const section = (
    title: string,
    list: StaffOrder[],
    empty: string,
    mineList: boolean,
  ) => (
    <section style={{ display: "grid", gap: 12 }}>
      <h2 style={{ margin: 0 }}>
        {title} <span className="muted">{list.length}</span>
      </h2>
      {list.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        list.map((order) => (
          <DeliveryCard
            key={order.id}
            order={order}
            mine={mineList}
            busy={busyId === order.id}
            onAction={(o, a) => void act(o, a)}
          />
        ))
      )}
    </section>
  );

  return (
    <div className="page" style={{ maxWidth: 640, margin: "0 auto" }}>
      <div
        className="page-head"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div>
          <h1>Hola, {name}</h1>
          <p className="muted">
            {mine.length > 0
              ? `Tenés ${mine.length} ${mine.length === 1 ? "envío" : "envíos"} para llevar${toCharge > 0 ? ` · cobrás $ ${toCharge.toLocaleString("es-AR")} en efectivo` : ""}.`
              : "Sin envíos para llevar."}
          </p>
        </div>
        <button
          className="btn ghost sm"
          onClick={async () => {
            await window.ensushi.logout();
            onLoggedOut();
          }}
        >
          Salir
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!orders && !error && <p className="muted">Cargando…</p>}
      {orders && (
        <>
          {section(
            "Para llevar",
            mine,
            "Cuando tomes un envío, aparece acá.",
            true,
          )}
          {section(
            "Sin asignar",
            free,
            "No hay envíos esperando delivery.",
            false,
          )}
          {done.length > 0 && section("Entregados hoy", done, "", true)}
        </>
      )}
    </div>
  );
}
