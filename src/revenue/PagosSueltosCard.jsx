// Métricas → Clientes: pagos de Stripe que no pertenecen a una suscripción (por ejemplo un primer mes cobrado con factura manual).
// Métricas solo cuenta suscripciones, así que estos pagos no aparecen solos: acá se listan con un botón para cargarlos como cobro por período.
// Lee de Stripe a través de la Edge Function revenue-sync (ruta "oneoff", solo admins). La lógica del cruce vive en pagosSueltos.js (probada).
import { useMemo, useState } from "react";
import { useAsync } from "../admin/adminHooks.js";
import { callFn } from "./revenueApi.js";
import { clasificarPagosSueltos, prefillDeSuelto, SUELTO_ESTADOS } from "./pagosSueltos.js";
import { fmtDia } from "./cobroManual.js";
import { initials } from "./revenueUi.jsx";

const KEY = "rev_pagos_sueltos_ocultos";
const readHidden = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const BADGE = { red: "badge-red", green: "badge-green", gray: "badge-yellow" };
const fmtAmount = (n, cur) => (cur === "usd" ? "USD " : cur.toUpperCase() + " ") + Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });

export default function PagosSueltosCard({ sb, d, ro = false, onCargar }) {
  const [hidden, setHidden] = useState(readHidden);
  const [showDone, setShowDone] = useState(false);
  const [tick, setTick] = useState(0);

  const res = useAsync(async () => (ro ? { invoices: [] } : callFn(sb, "oneoff", { days: 90 })), "pagos-sueltos:" + ro + ":" + tick);
  const state = { loading: res.loading, error: res.error ? String(res.error.message || res.error) : "", invoices: (res.data && res.data.invoices) || [] };

  const { items, hidden: nHidden, pendientes } = useMemo(() => clasificarPagosSueltos({ invoices: state.invoices, customers: d.customers, subs: d.subs, dismissed: hidden }), [state.invoices, d.customers, d.subs, hidden]);
  if (ro) return null;
  const shown = items.filter((i) => showDone || i.status !== "cubierto");
  const nDone = items.length - items.filter((i) => i.status !== "cubierto").length;
  const hide = (id) => { const next = [...new Set([...hidden, id])]; setHidden(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* sin almacenamiento */ } };
  const restore = () => { setHidden([]); try { localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ } };

  return (
    <div className="card">
      <div className="card-title">Pagos fuera de suscripción <span className="card-sub">últimos 90 días{pendientes ? ` · ${pendientes} sin cargar` : ""}</span>
        <button className="btn-sm" style={{ marginLeft: "auto" }} disabled={state.loading} onClick={() => setTick((t) => t + 1)}>{state.loading ? "Buscando…" : "Actualizar"}</button></div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>Facturas de Stripe que se pagaron sin ser parte de una suscripción (por ejemplo el primer mes cobrado con factura manual). Métricas solo cuenta suscripciones, así que estos pagos no suman MRR hasta que los cargues como cobro por período.</div>
      {state.error && <div className="empty">No se pudieron leer los pagos de Stripe: {state.error}</div>}
      {!state.error && !state.loading && shown.length === 0 && <div className="empty">{items.length ? "Todos los pagos sueltos ya están cargados." : "No hay pagos sueltos en los últimos 90 días."}</div>}
      {shown.map((i) => {
        const st = SUELTO_ESTADOS[i.status];
        return (
          <div key={i.invoiceId} className="customer-row">
            <div className="customer-top">
              <div className="avatar" style={{ borderColor: i.status === "pendiente" ? "var(--accent)" : "var(--green)" }}>{initials(i.name || i.email)}</div>
              <div className="customer-info">
                <div className="customer-name">{i.name || i.email || i.customerId} <span className={"badge " + BADGE[st.tone]} style={{ marginLeft: 6 }}>{st.label}</span></div>
                <div className="customer-plan">Pagó el {fmtDia(i.paidAt)}{i.email && i.name ? " · " + i.email : ""}{i.description ? " · " + i.description : ""}</div>
              </div>
              <div className="customer-mrr">{fmtAmount(i.amount, i.currency)}</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {i.status !== "cubierto" && <button className={i.status === "pendiente" ? "btn-primary" : "btn-sm"} title="Abre el formulario con el cliente, el monto y la fecha de pago ya cargados; vos elegís el plan y cuántos meses cubre" onClick={() => onCargar(prefillDeSuelto(i))}>{i.status === "pendiente" ? "Cargar cobro" : "Cargar igual"}</button>}
                {i.url && <a className="btn-sm" href={i.url} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>Ver factura</a>}
                {i.status !== "cubierto" && <button className="btn-sm" title="Este pago no es de suscripción (por ejemplo un alta o un servicio): no hace falta cargarlo. Se guarda en este navegador." onClick={() => hide(i.invoiceId)}>No hace falta</button>}
              </div>
            </div>
          </div>
        );
      })}
      {(nDone > 0 || nHidden > 0) && (
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8, display: "flex", gap: 12, flexWrap: "wrap" }}>
          {nDone > 0 && <button className="btn-sm" onClick={() => setShowDone((v) => !v)}>{showDone ? "Ocultar los ya cargados" : `Ver los ya cargados (${nDone})`}</button>}
          {nHidden > 0 && <button className="btn-sm" onClick={restore}>Mostrar de nuevo los {nHidden} que marqué como “no hace falta”</button>}
        </div>
      )}
    </div>
  );
}
