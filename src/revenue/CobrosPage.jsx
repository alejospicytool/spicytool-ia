// Métricas → Cobros: todo lo que efectivamente entró en un período. Stripe se lee en vivo (ruta "payments" de revenue-sync, solo admins) y se le suman
// los cobros manuales por período cargados en Métricas. La lógica vive en cobrosCobrados.js (probada).
import { useMemo, useState } from "react";
import { useAsync } from "../admin/adminHooks.js";
import { callFn } from "./revenueApi.js";
import { baDateISO } from "../timeTracking.js";
import { PERIODOS, FUENTES, TIPOS, periodoRango, cobrosManuales, cobrosDelPeriodo, resumenCobros, resumenPorTipo, cobrosCsv } from "./cobrosCobrados.js";
import { fmtDia } from "./cobroManual.js";
import { Kpi, PageHeader, initials } from "./revenueUi.jsx";

const fmt = (n, cur) => (cur === "usd" ? "USD " : cur.toUpperCase() + " ") + Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });

export default function CobrosPage({ d, sb, now, ro = false }) {
  const [periodo, setPeriodo] = useState("mes");
  const [desde, setDesde] = useState(""), [hasta, setHasta] = useState("");
  const [fuente, setFuente] = useState("todo");
  const [q, setQ] = useState("");
  const [tick, setTick] = useState(0);
  const hoy = baDateISO(now);
  const rango = useMemo(() => (periodo === "custom" ? (desde && hasta ? { from: desde, to: hasta } : null) : periodoRango(periodo, now)), [periodo, desde, hasta, now]);
  const rangoOk = !!rango && rango.from <= rango.to;
  const clave = rangoOk ? rango.from + ":" + rango.to : "";

  // Cobros de Stripe del período (en vivo). Si falla (por ejemplo no es admin) se siguen viendo los manuales.
  const stripe = useAsync(async () => (rangoOk ? callFn(sb, "payments", { from: rango.from, to: rango.to }) : { payments: [], truncated: false }), "cobros:" + clave + ":" + tick);
  // Cobros manuales: salen de las suscripciones por fuera y de su auditoría (ahí quedan también los que se renovaron).
  const audit = useAsync(async () => {
    const r = await sb.from("rev_manual_audit").select("subscription_id,after,at").order("at", { ascending: true }).limit(5000);
    if (r.error) throw new Error(r.error.message);
    return r.data || [];
  }, "cobros-audit:" + tick);

  const manuales = useMemo(() => cobrosManuales({ subs: d.subs, audit: audit.data || [], customers: d.customers }), [d.subs, d.customers, audit.data]);
  const { rows, duplicados } = useMemo(() => cobrosDelPeriodo({ stripe: (stripe.data && stripe.data.payments) || [], manuales, from: rango ? rango.from : "", to: rango ? rango.to : "", fuente, q }), [stripe.data, manuales, rango, fuente, q]);
  const resumen = useMemo(() => resumenCobros(rows), [rows]);
  const porTipo = useMemo(() => resumenPorTipo(rows), [rows]);

  const descargar = () => {
    const blob = new Blob([cobrosCsv(rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `cobros_${rango.from}_a_${rango.to}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const cargando = stripe.loading || audit.loading;
  const aviso = stripe.error ? `No se pudieron leer los cobros de Stripe: ${stripe.error}. Se muestran solo los manuales.` : "";

  return (
    <div>
      <PageHeader title="Cobros" sub="Lo que efectivamente entró: cobros exitosos de Stripe más los cobros manuales" live={false} />
      <div className="card">
        <div className="filter-group" role="group" aria-label="Período" style={{ marginBottom: 12, flexWrap: "wrap" }}>
          {PERIODOS.map(([k, l]) => <button key={k} className={"pill" + (periodo === k ? " on" : "")} aria-pressed={periodo === k} onClick={() => setPeriodo(k)}>{l}</button>)}
        </div>
        {periodo === "custom" && (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            <label style={{ fontSize: 13 }}>Desde <input className="inp" type="date" max={hoy} value={desde} onChange={(e) => setDesde(e.target.value)} style={{ width: 160 }} /></label>
            <label style={{ fontSize: 13 }}>Hasta <input className="inp" type="date" max={hoy} value={hasta} onChange={(e) => setHasta(e.target.value)} style={{ width: 160 }} /></label>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Hasta 400 días.</span>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="filter-group" role="group" aria-label="Fuente">
            {FUENTES.map(([k, l]) => <button key={k} className={"pill" + (fuente === k ? " on" : "")} aria-pressed={fuente === k} onClick={() => setFuente(k)}>{l}</button>)}
          </div>
          <input className="inp" style={{ maxWidth: 260 }} placeholder="Buscar cliente, email o detalle" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn-sm" disabled={cargando} onClick={() => setTick((t) => t + 1)}>{cargando ? "Buscando…" : "Actualizar"}</button>
          <button className="btn-sm" disabled={!rows.length} onClick={descargar} title="Baja la lista de abajo como CSV para abrirla en Excel">Descargar CSV</button>
        </div>
        {rango && rangoOk && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 10 }}>Del {fmtDia(rango.from)} al {fmtDia(rango.to)}.</div>}
        {periodo === "custom" && !rangoOk && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 10 }}>{desde && hasta ? "La fecha “desde” tiene que ser anterior a “hasta”." : "Elegí las dos fechas para ver los cobros."}</div>}
      </div>

      {aviso && <div className="notice" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0" }}>{aviso}</div>}
      {stripe.data && stripe.data.truncated && <div className="notice" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0" }}>Hay más de 3.000 cobros en ese período y se muestran los más recientes. Elegí un período más corto para verlos todos.</div>}

      <div className="kpi-grid">
        <Kpi color="green" label="Cobrado (neto)" value={fmt(resumen.usd.net, "usd")} sub={resumen.usd.refunded ? `${fmt(resumen.usd.gross, "usd")} menos ${fmt(resumen.usd.refunded, "usd")} devueltos` : `${resumen.usd.count} ${resumen.usd.count === 1 ? "cobro" : "cobros"} en USD`} />
        <Kpi color="blue" label="Cobros" value={resumen.count} sub={resumen.otras.length ? "incluye otras monedas (abajo)" : "en el período"} />
        <Kpi color="yellow" label="Suscripciones" value={fmt(porTipo.suscripcion || 0, "usd")} sub="cobros de planes recurrentes" />
        <Kpi color="red" label="Otros cobros" value={fmt((porTipo.factura || 0) + (porTipo.directo || 0) + (porTipo.manual || 0), "usd")} sub={`facturas ${fmt(porTipo.factura || 0, "usd")} · directos ${fmt(porTipo.directo || 0, "usd")} · manuales ${fmt(porTipo.manual || 0, "usd")}`} />
      </div>
      {resumen.otras.length > 0 && <div className="notice" role="status">Otras monedas (no se suman a los USD): {resumen.otras.map((c) => `${fmt(c.net, c.currency)} en ${c.count} ${c.count === 1 ? "cobro" : "cobros"}`).join(" · ")}.</div>}
      {duplicados > 0 && <div style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 10px" }}>{duplicados} {duplicados === 1 ? "cobro manual no se suma" : "cobros manuales no se suman"} porque {duplicados === 1 ? "ya figura" : "ya figuran"} en Stripe.</div>}

      <div className="card">
        <div className="card-title">Cobros del período <span className="card-sub">{rows.length} {rows.length === 1 ? "cobro" : "cobros"}</span></div>
        {cargando && <div className="empty">Buscando los cobros…</div>}
        {!cargando && !rows.length && <div className="empty">{rangoOk ? "No hay cobros en este período con esos filtros." : "Elegí un período."}</div>}
        {!cargando && rows.map((r) => {
          const t = TIPOS[r.kind] || TIPOS.directo, neto = r.amount - r.refunded;
          return (
            <div key={r.id} className="customer-row">
              <div className="customer-top">
                <div className="avatar" style={{ borderColor: r.refunded ? "var(--yellow)" : "var(--green)" }}>{initials(r.name || r.email)}</div>
                <div className="customer-info">
                  <div className="customer-name">{r.name || r.email || r.customerKey || "Sin cliente"} <span className={"badge " + t.tone} style={{ marginLeft: 6 }}>{t.label}</span>
                    {r.refunded > 0 && <span className="badge badge-yellow" style={{ marginLeft: 6 }}>Devuelto {fmt(r.refunded, r.currency)}</span>}
                    {r.disputed && <span className="badge badge-red" style={{ marginLeft: 6 }}>En disputa</span>}</div>
                  <div className="customer-plan">{fmtDia(r.paidAt)}{r.email && r.name ? " · " + r.email : ""}{r.description ? " · " + r.description : ""}</div>
                </div>
                <div className="customer-mrr">{fmt(neto, r.currency)}</div>
                <div style={{ display: "flex", gap: 6 }}>{r.receiptUrl && <a className="btn-sm" href={r.receiptUrl} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>Ver recibo</a>}</div>
              </div>
            </div>
          );
        })}
      </div>
      {ro && <div style={{ fontSize: 12, color: "var(--muted)" }}>Los cobros de Stripe se leen con permiso de admin.</div>}
    </div>
  );
}
