// Páginas de la sección Métricas: Overview, MRR & ARR, Churn, Retención, Pagos fallidos, Clientes, Proyección y Planes.
import { useEffect, useMemo, useState } from "react";
import { useAsync } from "../admin/adminHooks.js";
import { listStripeCustomers, listBillingAccounts } from "../admin/adminApi.js";
import { companyOfRevCustomer, revCustomersSummary } from "../cliente360/cliente360Logic.js";
import { conciliarCuentas } from "./conciliacion.js";
import { nextCharge, chargeText, upcomingCharges, groupByDay, dayLabel, fmtDiaCorto } from "./proximoCobro.js";
import { periodKpis, customerMonthly, segmentSummary, matchSegment, projectionMonths, projectionDefaults, computeProjection, failuresSummary, reasonText, liveCustomerKeys, planUsage, movementsFor } from "./revenueMetrics.js";
import { Kpi, PageHeader, Notice, Alerts, Modal, MonthBars, money, signed, pct, monthLabel, monthShort, fmtDate, fmtDateTime, initials } from "./revenueUi.jsx";
import { callFn } from "./revenueApi.js";
import { previewCobro, liveCobros, isCobro, cobroText, coverageEnd, monthsOfCobro, addMonthsISO, fmtDia, COBRO_ATAJOS, COBRO_MESES_MAX } from "./cobroManual.js";
import PagosSueltosCard from "./PagosSueltosCard.jsx";
import { baDateISO } from "../timeTracking.js";
import { bajasProgramadas } from "./avisosMetricas.js";
import { askConfirm } from "../confirmStore.js";

const SEG_LABEL = { inmobiliaria: "🏠 Inmobiliaria", otro: "◎ Otro" };
const CATEGORIES = [["sin_clasificar", "Sin clasificar"], ["saas", "SaaS (suma al MRR)"], ["pass_through", "Pass-through (créditos Ads)"], ["servicio", "Servicio (honorarios, landing, web)"], ["test", "Test (planes de 1 dólar)"]];
const DEFAULT_COUNTS = { saas: true, pass_through: false, servicio: false, test: false, sin_clasificar: false };

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────────
export function Overview({ d, rows, seg, done, alerts, go, sb, reload, ro }) {
  const k = useMemo(() => periodKpis(rows), [rows]);
  const customers = useMemo(() => d.customers.filter((c) => Number(c.mrr) > 0 && matchSegment(c, seg)), [d.customers, seg]);
  const [busy, setBusy] = useState(""), [notice, setNotice] = useState(null);
  const unclassified = d.plans.filter((p) => p.category === "sin_clasificar").length;

  async function run(kind) {
    if (kind === "baseline" && !window.confirm("Se va a registrar el MRR actual de cada cliente como punto de partida. Es de una sola vez y no se puede repetir. ¿Seguimos?")) return;
    setBusy(kind); setNotice(null);
    try {
      const r = await callFn(sb, kind === "pull" ? "pull" : "reconcile", kind === "baseline" ? { baseline: true } : {});
      setNotice({ ok: true, text: kind === "pull" ? `Se trajeron ${r.subscriptions} suscripciones de Stripe. Planes sin clasificar: ${r.unclassified}.` : `Carga inicial hecha: ${r.fixes.length} clientes con MRR.${r.errors.length ? ` ${r.errors.length} con error.` : ""}` });
      await reload();
    } catch (e) { setNotice({ ok: false, text: e.message }); }
    setBusy("");
  }
  const last = k && k.last;
  const lastMov = last && last.source === "nuevo" ? movementsFor(d.events, last.month) : null;
  const net = last ? last.net : 0;

  return (
    <div>
      <PageHeader title="Overview" sub={rows.length ? `${monthLabel(rows[0].month)} → ${monthLabel(rows[rows.length - 1].month)}${seg !== "todos" ? " · segmento: " + (seg === "sin" ? "sin segmento" : SEG_LABEL[seg]) : ""}` : ""} />
      <Alerts alerts={alerts} go={go} />
      <Notice n={notice} />
      {!done && (
        <div className="card" style={{ borderColor: "#CFE0F3" }}>
          <div className="card-title">Puesta en marcha</div>
          <div style={{ fontSize: 13, color: "#555", marginBottom: 14 }}>Tres pasos, en este orden (así la carga inicial no cuenta toda la base como "nuevos").</div>
          <ol style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 12, fontSize: 13 }}>
            <li>Traer las suscripciones de Stripe. {d.plans.length > 0 && <span style={{ color: "#16A34A" }}>Hecho ({d.plans.length} planes).</span>}<div><button className="btn-secondary" style={{ marginTop: 6 }} disabled={!!busy || ro} title={ro ? "Solo lectura: esto lo hacen los admins." : undefined} onClick={() => run("pull")}>{busy === "pull" ? "Trayendo…" : "Traer de Stripe"}</button></div></li>
            <li>Clasificar los planes (SaaS, pass-through, servicio, test) y cargar tipos de cambio si hay cobros que no son en USD. {d.plans.length > 0 && (unclassified ? <span style={{ color: "#D97706" }}>Faltan {unclassified}.</span> : <span style={{ color: "#16A34A" }}>Todos clasificados.</span>)}<div><button className="btn-secondary" style={{ marginTop: 6 }} onClick={() => go("planes")}>Ir a Planes</button></div></li>
            <li>Carga inicial: registra el MRR actual de cada cliente como punto de partida.<div><button className="btn-primary" style={{ marginTop: 6 }} disabled={!!busy || ro || !d.plans.length || unclassified > 0} title={ro ? "Solo lectura: esto lo hacen los admins." : undefined} onClick={() => run("baseline")}>{busy === "baseline" ? "Cargando…" : "Hacer carga inicial"}</button></div></li>
          </ol>
        </div>
      )}
      {done && !ro && (
        <div className="card" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 14px" }}>
          <div style={{ flex: 1, minWidth: 240, fontSize: 12.5, color: "#555" }}>Las suscripciones, incluida la fecha del próximo cobro, se actualizan solas con cada aviso de Stripe. Si querés forzar una actualización ahora (no cambia el MRR ni registra movimientos):</div>
          <button className="btn-secondary" disabled={!!busy} onClick={() => run("pull")}>{busy === "pull" ? "Actualizando…" : "Actualizar desde Stripe"}</button>
        </div>
      )}
      {!k ? <div className="card"><div className="empty">Todavía no hay meses para mostrar. Cargá el histórico (scripts/revenue-import.py) o hacé la carga inicial.</div></div> : (
        <>
          <div className="kpi-grid">
            <Kpi color="green" label={`MRR (${monthLabel(last.month)})`} value={money(last.mrr)} sub={`ARR: ${money(last.mrr * 12)}${last.partial ? " · mes en curso" : ""}`} />
            <Kpi color="blue" label="Clientes activos" value={done ? customers.length : last.customers} sub={done ? `Segmento: ${seg === "todos" ? "todos" : seg === "sin" ? "sin segmento" : seg}` : "según ChartMogul"} />
            <Kpi color="red" label="Churn acumulado" value={money(k.churnTotal)} valueColor="var(--accent)" sub={`${rows.length} ${rows.length === 1 ? "mes" : "meses"}`} />
            <Kpi color="yellow" label="New biz acumulado" value={money(k.newTotal)} valueColor="var(--yellow)" sub="en el período" />
          </div>
          <div className="card">
            <div className="card-title">MRR mensual
              <div className="legend"><span><i style={{ background: "var(--green)" }} />MRR</span><span><i style={{ background: "var(--blue)" }} />New biz</span><span><i style={{ background: "var(--accent)" }} />Churn</span></div>
            </div>
            <MonthBars rows={rows} />
            {rows.some((r) => r.partial) && <div style={{ fontSize: 11, color: "#888", marginTop: 8 }}>* Mes en curso. Hasta octubre de 2026 la historia es de ChartMogul (incluye planes que no son SaaS); desde la carga inicial, del sistema nuevo.</div>}
          </div>
          <div className="card">
            <div className="card-title">Movimientos · {monthLabel(last.month)}</div>
            {[["new", "New business", last.newBiz, "var(--blue)", "+", lastMov && lastMov.new.count], ["expansion", "Expansion", last.expansion, "var(--green)", "+"], ["contraction", "Contraction", last.contraction, "var(--yellow)", "-"], ["churn", "Churn", last.churn, "var(--accent)", "-", lastMov && lastMov.churn.count], ["reactivation", "Reactivación", last.reactivation, "var(--green)", "+"]].map(([key, label, v, color, sign, n]) => (
              <div key={key} className="movement-row">
                <div style={{ display: "flex", alignItems: "center", flex: 1 }}><span className="dot" style={{ background: color }} /><div><div style={{ fontSize: 13, fontWeight: 500 }}>{label}</div>{n != null && <div style={{ fontSize: 11, color: "#888" }}>{n} {n === 1 ? "cliente" : "clientes"}</div>}</div></div>
                <div className="mono" style={{ color, fontWeight: 600, fontSize: 13 }}>{sign}{money(v)}</div>
              </div>
            ))}
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
              <span style={{ fontSize: 13, color: "#888" }}>Net movement</span>
              <span className="mono" style={{ fontSize: 15, fontWeight: 700, color: net >= 0 ? "var(--green)" : "var(--accent)" }}>{signed(net)}</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ── MRR & ARR ────────────────────────────────────────────────────────────────────────────────────────
export function MrrPage({ rows }) {
  const k = useMemo(() => periodKpis(rows), [rows]);
  if (!k) return <div><PageHeader title="MRR & ARR" /><div className="card"><div className="empty">Sin datos en este período.</div></div></div>;
  return (
    <div>
      <PageHeader title="MRR & ARR" sub={`${monthLabel(rows[0].month)} → ${monthLabel(rows[rows.length - 1].month)}`} />
      <div className="kpi-grid">
        <Kpi color="green" label="MRR al cierre" value={money(k.last.mrr)} sub={monthLabel(k.last.month)} />
        <Kpi color="blue" label="Crecimiento" value={k.growthPct == null ? "—" : (k.growthPct >= 0 ? "+" : "") + k.growthPct + "%"} sub={`${monthLabel(k.first.month)} → ${monthLabel(k.last.month)}`} />
        <Kpi color="yellow" label="Mejor new biz" value={money(k.bestNew.newBiz)} valueColor="var(--yellow)" sub={monthLabel(k.bestNew.month)} />
      </div>
      {rows.some((r) => r.source === "chartmogul") && rows.some((r) => r.source === "nuevo") && <div className="notice" style={{ background: "#EEF4FB", color: "#185FA5", border: "1px solid #CFE0F3" }}>Este período cruza de ChartMogul (incluye planes que no son SaaS) al sistema nuevo (solo planes que suman al MRR): el crecimiento y la comparación entre esos meses pueden mostrar un salto que no es real.</div>}
      <div className="card"><div className="card-title">Tabla mensual</div><div className="table-wrap"><table>
        <thead><tr><th>Mes</th><th>MRR</th><th>New biz</th><th>Expansion</th><th>Contraction</th><th>Churn</th><th>Net</th><th>ARR</th><th>Fuente</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.month}>
            <td>{monthLabel(r.month)}{r.partial && <span className="badge badge-yellow" style={{ marginLeft: 6 }}>en curso</span>}</td>
            <td>{money(r.mrr)}</td><td className="pos">+{money(r.newBiz)}</td><td className={r.expansion > 0 ? "pos" : ""}>+{money(r.expansion)}</td>
            <td className={r.contraction > 0 ? "neg" : ""}>-{money(r.contraction)}</td><td className="neg">-{money(r.churn)}</td>
            <td className={"bold " + (r.net >= 0 ? "pos" : "neg")}>{signed(r.net)}</td><td>{money(r.mrr * 12)}</td>
            <td><span className={"badge " + (r.source === "nuevo" ? "badge-red" : "badge-muted")}>{r.source === "nuevo" ? "Nuevo" : "ChartMogul"}</span></td>
          </tr>))}</tbody></table></div></div>
      <div className="card"><div className="card-title">ARPA mensual</div><div className="table-wrap"><table>
        <thead><tr><th>Mes</th><th>ARPA</th><th>Variación</th></tr></thead>
        <tbody>{rows.map((r, i) => { const p = rows[i - 1]; const v = p && p.arpa ? ((r.arpa - p.arpa) / p.arpa) * 100 : null; return (
          <tr key={r.month}><td>{monthLabel(r.month)}</td><td>{money(r.arpa)}</td><td className={v == null ? "" : v >= 0 ? "pos" : "neg"}>{v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%"}</td></tr>); })}</tbody></table></div></div>
    </div>
  );
}

// ── Churn ────────────────────────────────────────────────────────────────────────────────────────────
export function ChurnPage({ rows, d, now }) {
  const k = useMemo(() => periodKpis(rows), [rows]);
  const fs = useMemo(() => failuresSummary({ failures: d.failures, customers: d.customers, liveKeys: liveCustomerKeys(d.subs), involuntaryKeys: d.involuntaryKeys, events: d.events, now }), [d, now]);
  const bp = useMemo(() => bajasProgramadas({ subs: d.subs, customers: d.customers, plans: d.plans, now }), [d, now]);
  if (!k) return <div><PageHeader title="Churn" /><div className="card"><div className="empty">Sin datos en este período.</div></div></div>;
  return (
    <div>
      <PageHeader title="Churn" sub={`${monthLabel(rows[0].month)} → ${monthLabel(rows[rows.length - 1].month)}`} />
      {k.churnMax ? (
        <div className="kpi-grid">
          <Kpi color="red" label="Churn máximo" value={pct(k.churnMax.churnPct)} valueColor="var(--accent)" sub={`${monthLabel(k.churnMax.month)} · ${k.churnMax.churnClients} clientes`} />
          <Kpi color="green" label="Mejor mes" value={pct(k.churnMin.churnPct)} sub={monthLabel(k.churnMin.month)} />
          <Kpi color="yellow" label="Promedio" value={pct(k.churnAvg)} valueColor="var(--yellow)" sub="mensual en el período" />
        </div>
      ) : <div className="card"><div className="empty">Sin base de comparación para calcular el churn % en este período.</div></div>}
      {bp.count > 0 && (
        <div className="card">
          <div className="card-title">Bajas programadas <span className="card-sub">{bp.count} {bp.count === 1 ? "cliente" : "clientes"}{bp.mrr ? ` · ${money(bp.mrr)} de MRR se va` : ""}</span></div>
          <div style={{ fontSize: 12, color: "#888", marginBottom: 8 }}>Pidieron la baja pero siguen pagando hasta el final del período: suman al MRR hasta esa fecha y recién ahí figuran como churn.</div>
          <div className="table-wrap"><table>
            <thead><tr><th>Cliente</th><th>Se cancela el</th><th>Faltan</th><th>MRR</th></tr></thead>
            <tbody>{bp.items.map((b) => (
              <tr key={b.id}><td>{b.name}</td><td>{fmtDiaCorto(b.date)}</td><td>{b.vencida ? <span style={{ color: "var(--accent)" }}>fecha vencida: confirmar en Stripe</span> : b.days === 0 ? "hoy" : b.days === 1 ? "mañana" : `${b.days} días`}</td><td className="neg">{b.mrr == null ? "—" : "-" + money(b.mrr)}</td></tr>))}</tbody></table></div>
        </div>
      )}
      <div className="card"><div className="card-title">Churn mensual</div><div className="table-wrap"><table>
        <thead><tr><th>Mes</th><th>Churn %</th><th>Clientes</th><th>MRR perdido</th><th>Inicio</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.month}><td>{monthLabel(r.month)}</td><td className={r.churnPct > 10 ? "neg bold" : "neg"}>{pct(r.churnPct)}</td><td>{r.churnClients}</td><td className="neg">-{money(r.churn)}</td><td>{r.startCustomers == null ? "—" : r.startCustomers}</td></tr>))}</tbody></table></div></div>
      {d.v2 && (
        <div className="card">
          <div className="card-title">Churn involuntario · {monthLabel(rows[rows.length - 1].month)}</div>
          <div style={{ fontSize: 13 }}>
            {fs.involuntary.of === 0 ? "Este mes no hubo bajas." : <><b className="mono">{fs.involuntary.count}</b> de <b className="mono">{fs.involuntary.of}</b> {fs.involuntary.of === 1 ? "baja fue" : "bajas fueron"} por falta de pago (<span className="mono neg">-{money(fs.involuntary.mrr)}</span> de MRR). Esas son recuperables mejorando el cobro.</>}
          </div>
        </div>
      )}
      <div className="card"><div className="card-title">Registrar una baja</div><div style={{ fontSize: 13, color: "#666" }}>Los clientes de Stripe se dan de baja solos cuando se cancela la suscripción. Para un cliente que paga por fuera, usá <b>Clientes → Dar de baja</b>: queda registrado como churn en el mes y auditado.</div></div>
    </div>
  );
}

// ── Retención ────────────────────────────────────────────────────────────────────────────────────────
export function RetentionPage({ rows }) {
  const k = useMemo(() => periodKpis(rows), [rows]);
  const withNrr = rows.filter((r) => r.nrr != null);
  if (!k || !withNrr.length) return <div><PageHeader title="Retención" /><div className="card"><div className="empty">Sin base de comparación para calcular la retención en este período.</div></div></div>;
  const color = (v) => (v >= 100 ? "var(--green)" : v >= 97 ? "var(--blue)" : "var(--accent)");
  return (
    <div>
      <PageHeader title="Retención" sub={`${monthLabel(rows[0].month)} → ${monthLabel(rows[rows.length - 1].month)}`} />
      <div className="kpi-grid">
        <Kpi color="green" label="Mejor net retention" value={pct(k.nrrBest.nrr)} sub={monthLabel(k.nrrBest.month)} />
        <Kpi color="blue" label="Promedio período" value={pct(k.nrrAvg)} sub="net MRR retention" />
      </div>
      <div className="card"><div className="card-title">Net MRR Retention mensual <span className="card-sub">(MRR de inicio + expansión − contracción − churn) / MRR de inicio</span></div>
        {withNrr.map((r) => (
          <div key={r.month} className="ret-meter"><div className="ret-label">{monthLabel(r.month)}</div><div className="ret-bar-wrap"><div className="ret-bar" style={{ width: (Math.min(r.nrr, 105) / 105) * 100 + "%", background: color(r.nrr) }} /></div><div className="ret-value" style={{ color: color(r.nrr) }}>{pct(r.nrr)}</div></div>))}
      </div>
      <div className="card"><div className="card-title">Tabla completa</div><div className="table-wrap"><table>
        <thead><tr><th>Mes</th><th>MRR inicio</th><th>Expansión neta</th><th>Churn MRR</th><th>Net ret.</th></tr></thead>
        <tbody>{withNrr.map((r) => (
          <tr key={r.month}><td>{monthLabel(r.month)}</td><td>{money(r.startMrr)}</td><td className={r.expansion - r.contraction > 0 ? "pos" : ""}>{signed(r.expansion - r.contraction)}</td><td className="neg">-{money(r.churn)}</td><td className={r.nrr >= 100 ? "pos bold" : r.nrr < 95 ? "neg bold" : ""}>{pct(r.nrr)}</td></tr>))}</tbody></table></div></div>
    </div>
  );
}

// ── Pagos fallidos ───────────────────────────────────────────────────────────────────────────────────
export function FailedPage({ d, now, sb, reload, ro = false }) {
  const fs = useMemo(() => failuresSummary({ failures: d.failures, customers: d.customers, liveKeys: liveCustomerKeys(d.subs), involuntaryKeys: d.involuntaryKeys, events: d.events, now }), [d, now]);
  const resolved = useMemo(() => d.failures.filter((f) => f.status !== "open" && f.resolved_at && now - new Date(f.resolved_at) < 30 * 864e5).sort((a, b) => (a.resolved_at < b.resolved_at ? 1 : -1)), [d.failures, now]);
  const [showResolved, setShowResolved] = useState(false), [showLegacy, setShowLegacy] = useState(false);
  const names = useMemo(() => Object.fromEntries(d.customers.map((c) => [c.key, c])), [d.customers]);
  const [busyId, setBusyId] = useState(""), [err, setErr] = useState("");
  // Un cobro rechazado sin factura se cierra solo cuando el cliente paga; si ya no hay que perseguirlo, un admin lo descarta.
  async function descartar(f) {
    const c = names[f.customer_key];
    if (!(await askConfirm({ title: "Descartar el cobro rechazado", message: `Se deja de perseguir el cobro de ${(c && (c.name || c.email)) || f.customer_key} (${Number(f.amount_due).toLocaleString("es-AR")} ${String(f.currency).toUpperCase()}). Queda en "Resueltos" como descartado.`, confirmLabel: "Descartar", danger: false }))) return;
    setBusyId(f.invoice_id); setErr("");
    const { error } = await sb.from("rev_payment_failures").update({ status: "void", resolved_at: new Date().toISOString() }).eq("invoice_id", f.invoice_id).eq("kind", "charge");
    if (error) setErr("No se pudo descartar: " + error.message); else await reload();
    setBusyId("");
  }
  if (!d.v2) return <div><PageHeader title="Pagos fallidos" /><div className="card"><div className="empty">Falta aplicar <b>supabase_revenue_v2.sql</b> en Supabase para registrar los pagos fallidos.</div></div></div>;
  const STATUS = { recovered: ["badge-green", "Recuperado"], void: ["badge-muted", "Anulada"], uncollectible: ["badge-red", "Incobrable"] };
  const label = (f) => f.kind === "charge" ? (f.status === "void" ? ["badge-muted", "Descartado"] : STATUS[f.status]) : STATUS[f.status];
  return (
    <div>
      <PageHeader title="Pagos fallidos" sub="Facturas de Stripe con intentos de cobro rechazados (Stripe reintenta solo; si se agotan los reintentos, la suscripción se cancela) y cobros directos que el banco no aprobó, como un alta de plan desde Cliente 360." />
      <div className="kpi-grid">
        <Kpi color="red" label="MRR en riesgo" value={money(fs.mrrAtRisk)} valueColor={fs.mrrAtRisk ? "var(--accent)" : undefined} sub={`${fs.customersAtRisk} ${fs.customersAtRisk === 1 ? "cliente" : "clientes"} con una factura impaga`} />
        <Kpi color="yellow" label="Cobros abiertos" value={fs.openCount} sub={fs.openCount ? `${money(fs.openAmount)} por cobrar` : "nada pendiente"} />
        <Kpi color="green" label="Recuperados este mes" value={fs.recoveredCount} sub={fs.recoveredCount ? `${money(fs.recoveredAmount)} cobrados` : "—"} />
        <Kpi color="blue" label="Tasa de recuperación" value={fs.recoveryRate == null ? "—" : pct(fs.recoveryRate)} sub="recuperadas / cerradas del mes" />
      </div>
      <div className="card">
        <div className="card-title">Para cobrar <span className="card-sub">{fs.openCount} {fs.openCount === 1 ? "cobro" : "cobros"}</span></div>
        {err && <div className="notice" role="alert" style={{ background: "#FEE2E2", color: "#991B1B" }}>{err}</div>}
        {fs.open.length === 0 && <div className="empty">No hay pagos fallidos abiertos. 🎉</div>}
        {fs.open.map((f) => {
          const c = f.customer, charge = f.kind === "charge", hot = charge || f.attempt_count >= 3 || !f.next_attempt_at;
          return (
            <div key={f.invoice_id} className="customer-row">
              <div className="customer-top">
                <div className="avatar" style={{ borderColor: hot ? "var(--accent)" : "var(--yellow)" }}>{initials(c && (c.name || c.email))}</div>
                <div className="customer-info">
                  <div className="customer-name">{(c && (c.name || c.email)) || f.customer_key}
                    <span className={"badge " + (hot ? "badge-red" : "badge-yellow")} style={{ marginLeft: 8 }}>{charge ? "Cobro sin factura" : "Intento " + f.attempt_count}</span></div>
                  <div className="customer-plan">{reasonText(f)} · {f.daysOpen === 0 ? "hoy" : `hace ${f.daysOpen} ${f.daysOpen === 1 ? "día" : "días"}`} · {charge ? "no se reintenta solo: hay que cobrarle de nuevo" : f.next_attempt_at ? "reintenta el " + fmtDate(f.next_attempt_at) : <span style={{ color: "var(--accent)" }}>sin más reintentos</span>}</div>
                </div>
                <div style={{ textAlign: "right" }}><div className="customer-mrr" style={{ color: "var(--accent)" }}>{Number(f.amount_due).toLocaleString("es-AR", { maximumFractionDigits: 2 })} <span style={{ fontSize: 10, color: "#888", fontWeight: 400 }}>{String(f.currency).toUpperCase()}</span></div></div>
                {f.hosted_invoice_url && <a className="btn-sm" href={f.hosted_invoice_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>Ver factura</a>}
                {charge && !ro && <button className="btn-sm" disabled={busyId === f.invoice_id} onClick={() => descartar(f)}>{busyId === f.invoice_id ? "Descartando…" : "Descartar"}</button>}
              </div>
              {c && c.email && <div style={{ fontSize: 11, color: "#888", paddingLeft: 46, marginTop: 4 }}>{c.email}</div>}
            </div>
          );
        })}
      </div>
      {fs.legacyCount > 0 && (
        <div className="card">
          <div className="card-title">Deuda histórica <span className="card-sub">{fs.legacyCount} {fs.legacyCount === 1 ? "cobro" : "cobros"} · {money(fs.legacyAmount)} · de clientes sin suscripción activa o de más de 30 días</span>
            <button className="btn-sm" onClick={() => setShowLegacy(!showLegacy)}>{showLegacy ? "Ocultar" : "Ver"}</button></div>
          <div style={{ fontSize: 12, color: "#888" }}>Facturas que quedaron abiertas en Stripe de clientes que ya no tienen suscripción. No cuentan en el MRR en riesgo ni en la tasa de cobro. Si ya no se van a cobrar, conviene anularlas o marcarlas incobrables en Stripe.</div>
          {showLegacy && (
            <div className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Cliente</th><th>Monto</th><th>Intentos</th><th>Desde</th><th></th></tr></thead>
              <tbody>{[...fs.legacy].reverse().map((f) => (
                <tr key={f.invoice_id}><td>{(f.customer && (f.customer.name || f.customer.email)) || f.customer_key}</td><td>{Number(f.amount_due).toLocaleString("es-AR", { maximumFractionDigits: 2 })} {String(f.currency).toUpperCase()}</td><td>{f.attempt_count}</td><td>{fmtDate(f.first_failed_at)}</td>
                  <td>{f.hosted_invoice_url && <a className="btn-sm" href={f.hosted_invoice_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>Ver factura</a>}</td></tr>))}</tbody></table></div>)}
        </div>
      )}
      <div className="card">
        <div className="card-title">Resueltos en los últimos 30 días <button className="btn-sm" onClick={() => setShowResolved(!showResolved)}>{showResolved ? "Ocultar" : `Ver (${resolved.length})`}</button></div>
        {showResolved && (resolved.length === 0 ? <div className="empty">Nada resuelto en el último mes.</div> : (
          <div className="table-wrap"><table><thead><tr><th>Cliente</th><th>Monto</th><th>Intentos</th><th>Resultado</th><th>Fecha</th></tr></thead>
            <tbody>{resolved.map((f) => { const c = names[f.customer_key]; const [cls, text] = label(f) || ["badge-muted", f.status]; return (
              <tr key={f.invoice_id}><td>{(c && (c.name || c.email)) || f.customer_key}</td><td>{Number(f.amount_due).toLocaleString("es-AR")} {String(f.currency).toUpperCase()}</td><td>{f.attempt_count}</td><td><span className={"badge " + cls}>{text}</span></td><td>{fmtDateTime(f.resolved_at)}</td></tr>); })}</tbody></table></div>))}
      </div>
    </div>
  );
}

// Qué cuenta de Spicytool es de cada cliente de Métricas (para ir a su Ficha 360): por el cliente de Stripe de sus usuarios y, si no, por los vínculos confirmados a mano.
// Solo con permiso de Admin Spicy (el dato sale de Spicytool); si algo falla, las pantallas se ven igual, sin el botón.
function useAccountLinks(sb, canSpicy) {
  const spicy = useAsync(async () => {
    if (!canSpicy) return null;
    const [stripeLinks, manual, accounts] = await Promise.all([listStripeCustomers().catch(() => null), sb.from("client_links").select("kind,ref,company_id").eq("kind", "rev_customer").then((r) => r.data || [], () => []), listBillingAccounts().catch(() => [])]);
    return stripeLinks ? { stripeLinks, manual, accounts } : null;
  }, "revlinks:" + canSpicy);
  const spicyData = spicy.data || null;
  return { spicyData, accountOf: (key) => (spicyData ? companyOfRevCustomer(key, spicyData.stripeLinks, spicyData.manual) : null) };
}

// ── Cobros que vienen ───────────────────────────────────────────────────────────────────────
const RANGES = [[7, "7 días"], [30, "30 días"], [60, "60 días"]];
const KIND_BADGE = { cobro: ["badge-green", "Se renueva"], prueba: ["badge-blue", "Termina la prueba"], cancela: ["badge-red", "Se cancela"], atrasado: ["badge-yellow", "Pago atrasado"] };
export function UpcomingPage({ d, now, sb, canSpicy = false, onOpenFicha = null }) {
  const [days, setDays] = useState(30);
  const { accountOf } = useAccountLinks(sb, canSpicy);
  const { rows, totals: t } = useMemo(() => upcomingCharges(d.subs, d.customers, { now, days }), [d.subs, d.customers, now, days]);
  const groups = useMemo(() => groupByDay(rows), [rows]);
  const planName = useMemo(() => Object.fromEntries(d.plans.map((p) => [p.price_id, p.name || p.price_id])), [d.plans]);
  const hasDates = d.subs.some((s) => s.current_period_end);
  const usd = (n) => "USD " + Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
  return (
    <div>
      <PageHeader title="Cobros que vienen" sub="La fecha en que Stripe va a renovar cada suscripción y cuánto se espera cobrar. Es la fecha de renovación: no garantiza que el cobro salga, y el monto es una estimación (sin impuestos ni ajustes)." />
      {!hasDates && <div className="notice" role="status">Todavía no hay fechas de próximo cobro guardadas. En Métricas → Overview, “Actualizar desde Stripe” las trae.</div>}
      <div className="filter-bar"><div className="filter-group" role="group" aria-label="Rango">{RANGES.map(([n, label]) => <button key={n} className={"pill" + (days === n ? " on" : "")} aria-pressed={days === n} onClick={() => setDays(n)}>Próximos {label}</button>)}</div></div>
      <div className="kpi-grid">
        <Kpi color="green" label="Cobros esperados" value={usd(t.expected)} sub={`${t.expectedCount} ${t.expectedCount === 1 ? "suscripción se renueva" : "suscripciones se renuevan"}`} />
        <Kpi color="red" label="Se cancelan (no renuevan)" value={usd(t.cancel)} valueColor={t.cancelCount ? "var(--accent)" : undefined} sub={t.cancelCount ? `${t.cancelCount} ${t.cancelCount === 1 ? "cliente" : "clientes"}: no entra esta plata` : "ninguna cancelación programada"} />
        <Kpi color="yellow" label="Con pago atrasado" value={usd(t.late)} sub={t.lateCount ? `${t.lateCount} ${t.lateCount === 1 ? "cliente" : "clientes"}: no es plata segura` : "ninguno"} />
        <Kpi color="blue" label="Fecha a confirmar" value={t.vencidas} sub={t.vencidas ? "la fecha ya pasó y no se actualizó" : "todas al día"} />
      </div>
      {t.otherCurrency > 0 && <div className="notice" role="status">{t.otherCurrency} {t.otherCurrency === 1 ? "cobro está" : "cobros están"} en otra moneda y no se suma en los totales.</div>}
      {groups.length === 0 && <div className="card"><div className="empty">No hay cobros en los próximos {days} días.</div></div>}
      {groups.map((g) => (
        <div key={g.key} className="card">
          <div className="card-title">{dayLabel(g)}{!g.vencida && <span className="card-sub">{g.rows.length} {g.rows.length === 1 ? "cobro" : "cobros"}{g.total ? ` · ${usd(g.total)} esperados` : ""}</span>}</div>
          {g.rows.map((r) => {
            const c = r.customer, acc = c ? accountOf(c.key) : null, it = (r.sub.items && r.sub.items[0]) || {}, [badge, label] = KIND_BADGE[r.kind] || KIND_BADGE.cobro;
            return (
              <div key={r.sub.id} className="customer-row">
                <div className="customer-top">
                  <div className="avatar" style={{ borderColor: r.kind === "cancela" ? "var(--accent)" : r.kind === "atrasado" || r.vencida ? "var(--yellow)" : "var(--green)" }}>{initials(c && (c.name || c.email))}</div>
                  <div className="customer-info">
                    <div className="customer-name">{(c && (c.name || c.email)) || r.sub.customer_key} <span className={"badge " + (r.vencida ? "badge-yellow" : badge)} style={{ marginLeft: 6 }}>{r.vencida ? "A confirmar" : label}</span></div>
                    <div className="customer-plan">{(it.priceId && planName[it.priceId]) || "—"}{c && c.email && c.name ? " · " + c.email : ""}{r.vencida ? " · venció el " + fmtDiaCorto(r.iso) : ""}{acc && acc.companyName ? " · cuenta: " + acc.companyName : ""}</div>
                  </div>
                  <div className="customer-mrr" style={{ color: r.kind === "cancela" ? "var(--accent)" : undefined }}>{r.currency === "usd" ? usd(r.amount) : `${r.amount.toLocaleString("es-AR")} ${r.currency.toUpperCase()}`}</div>
                  <div style={{ display: "flex", gap: 6 }}>{onOpenFicha && acc && <button className="btn-sm" onClick={() => onOpenFicha(acc.companyId)}>Ver ficha 360</button>}</div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ── Clientes ─────────────────────────────────────────────────────────────────────────────────────────
const EMPTY = { customerKey: "", customerName: "", email: "", planPriceId: "", newPlanName: "", amount: "", currency: "usd", interval: "month", status: "active", subscriptionId: "", segment: "", paidAt: "", months: "1" };
// Formulario de cliente nuevo abierto desde otra pantalla (Conciliación o Pagos fuera de suscripción) con datos ya completados.
const formFromPrefill = (p) => ({ ...EMPTY, customerKey: p.customerKey || "", customerName: p.customerName || "", email: p.email || "", ...(p.mode === "period" ? { interval: "period", amount: p.amount || "", currency: p.currency || "usd", paidAt: p.paidAt || "", months: p.months || "1" } : {}) });
export function CustomersPage({ d, rows, seg, now, sb, reload, ro, roSeg = ro, canSpicy = false, onOpenFicha = null, prefill = null, onPrefillUsed = null, go = null }) {
  const [q, setQ] = useState(""), [onlyActive, setOnlyActive] = useState(true), [form, setForm] = useState(() => (prefill && !ro ? formFromPrefill(prefill) : null)), [busy, setBusy] = useState(false), [notice, setNotice] = useState(null), [cobro, setCobro] = useState(null);
  // Si vino de Conciliación con datos, el formulario ya se abrió con ellos: se avisa para que no se repita.
  useEffect(() => { if (prefill && onPrefillUsed) onPrefillUsed(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const customers = useMemo(() => d.customers.filter((c) => matchSegment(c, seg) && (!onlyActive || Number(c.mrr) > 0) && (!q || ((c.name || "") + " " + (c.email || "") + " " + c.key).toLowerCase().includes(q.toLowerCase()))).sort((a, b) => Number(b.mrr) - Number(a.mrr) || String(a.name).localeCompare(String(b.name))), [d.customers, seg, onlyActive, q]);
  const summary = useMemo(() => segmentSummary(d.customers), [d.customers]);
  const { accountOf, spicyData } = useAccountLinks(sb, canSpicy);
  // Cuentas de Admin con plan que cobra y que no están en esta lista (ni por Stripe ni vinculadas): se muestran abajo para no perderlas de vista.
  const soloAdmin = useMemo(() => {
    if (!spicyData) return [];
    const t = q.trim().toLowerCase();
    return conciliarCuentas({ accounts: spicyData.accounts || [], customers: d.customers, subs: d.subs, manualLinks: spicyData.manual, stripeLinks: spicyData.stripeLinks })
      .filter((r) => (r.kind === "stripe_ausente" || r.kind === "sin_stripe") && r.account.status !== "paused" && (!t || [r.account.name, r.account.ownerEmail, r.account.plan].some((x) => String(x || "").toLowerCase().includes(t))));
  }, [spicyData, d.customers, d.subs, q]);
  const accountSummary = spicyData ? revCustomersSummary(customers.map((c) => c.key), spicyData.stripeLinks, spicyData.manual) : null;
  const liveMonths = useMemo(() => rows.filter((r) => r.source === "nuevo").map((r) => r.month), [rows]);
  const monthly = useMemo(() => customerMonthly(d.customers, d.events, liveMonths, now), [d.customers, d.events, liveMonths, now]);
  const planName = useMemo(() => Object.fromEntries(d.plans.map((p) => [p.price_id, p.name || p.price_id])), [d.plans]);
  const subOf = useMemo(() => { const m = {}; for (const s of d.subs) { const cur = m[s.customer_key]; const live = ["active", "past_due", "trialing"].includes(s.status); if (!cur || (live && !cur.live)) m[s.customer_key] = { ...s, live }; } return m; }, [d.subs]);
  const counted = d.plans.filter((p) => p.counts_in_mrr);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setC = (k) => (e) => setCobro({ ...cobro, [k]: e.target.value });
  const cobros = useMemo(() => liveCobros(d.subs, now), [d.subs, now]);
  const liveStripeOf = (key) => d.subs.some((x) => x.customer_key === key && x.source === "stripe" && ["active", "past_due"].includes(x.status));

  // Cobro manual por período: el cliente pagó N meses por adelantado fuera de la suscripción (ej. un año con descuento). MRR = monto ÷ meses; vence solo.
  function openCobro(c, sub = null) {
    setNotice(null);
    const live = cobros[c.key], last = subOf[c.key], lastItem = (last && last.items && last.items[0]) || {};
    const planPriceId = sub ? sub.items[0].priceId : (counted.some((p) => p.price_id === lastItem.priceId) ? lastItem.priceId : (counted[0] ? counted[0].price_id : ""));
    if (sub) { const m = monthsOfCobro(sub); setCobro({ customerKey: c.key, customerName: c.name || c.email || c.key, subscriptionId: sub.id, amount: String(sub.items[0].unitAmount / 100), currency: sub.currency, months: String(m), paidAt: addMonthsISO(coverageEnd(sub), -m), planPriceId, replaceId: "" }); return; }
    setCobro({ customerKey: c.key, customerName: c.name || c.email || c.key, subscriptionId: "", amount: "", currency: "usd", months: live ? String(monthsOfCobro(live)) : "12", paidAt: baDateISO(now), planPriceId, replaceId: live ? live.id : "" });
  }
  async function saveCobro() {
    const pv = previewCobro(cobro, now);
    if (!pv.ok) { setNotice({ ok: false, text: pv.error }); return; }
    if (!cobro.planPriceId) { setNotice({ ok: false, text: "Elegí el plan del cobro." }); return; }
    setBusy(true); setNotice(null);
    try {
      const body = { customerKey: cobro.customerKey, amount: pv.amount, currency: cobro.currency, months: pv.months, paidAt: pv.paidAt, planPriceId: cobro.planPriceId };
      if (cobro.subscriptionId) body.subscriptionId = cobro.subscriptionId; else if (cobro.replaceId) body.replaceSubscriptionId = cobro.replaceId;
      await callFn(sb, "manual", body);
      setNotice({ ok: true, text: `Cobro cargado: ${cobro.customerName} suma ${money(pv.mrr)}/mes hasta el ${fmtDia(pv.end)}.` });
      setCobro(null); await reload();
    } catch (err) { setNotice({ ok: false, text: err.message }); }
    setBusy(false);
  }
  async function quitarCobro(c, sub) {
    if (!(await askConfirm({ title: "Quitar el cobro manual", message: `Se quita el cobro manual de ${c.name || c.key}. Su MRR baja y queda registrado como baja.`, confirmLabel: "Quitar el cobro" }))) return;
    setBusy(true); setNotice(null);
    try {
      const it = sub.items[0];
      await callFn(sb, "manual", { customerKey: c.key, subscriptionId: sub.id, planPriceId: it.priceId, amount: it.unitAmount / 100, currency: sub.currency, months: monthsOfCobro(sub), paidAt: addMonthsISO(coverageEnd(sub), -monthsOfCobro(sub)), status: "canceled" });
      setNotice({ ok: true, text: "Cobro manual quitado." }); await reload();
    } catch (err) { setNotice({ ok: false, text: err.message }); }
    setBusy(false);
  }

  async function setSegment(c, segment) {
    setNotice(null);
    const { data: saved, error } = await sb.from("rev_customers").update({ segment: segment || null }).eq("key", c.key).select("key");
    if (error) { setNotice({ ok: false, text: "No se pudo guardar el segmento: " + error.message }); return; }
    if (!saved || !saved.length) { setNotice({ ok: false, text: "No se guardó el segmento: tu usuario no tiene permiso para cambiarlo. Pedile a un admin que revise tus permisos." }); await reload(); return; }
    await reload();
  }
  function edit(c) {
    const s = subOf[c.key], it = (s && s.items[0]) || {};
    if (isCobro(s)) { openCobro(c, s); return; } // un cobro por período se edita con su propio formulario (si no, se guardaría como mensual)
    setNotice(null);
    setForm({ customerKey: c.key, customerName: c.name || "", email: c.email || "", planPriceId: it.priceId || "", newPlanName: "", amount: s ? String((it.unitAmount || 0) / 100) : "", currency: s ? s.currency : "usd", interval: it.interval || "month", status: s ? s.status : "active", subscriptionId: s ? s.id : "", segment: c.segment || "" });
  }
  const formPeriod = !!form && form.interval === "period" && !form.subscriptionId;
  async function save(override) {
    const f = override || form;
    const period = f.interval === "period" && !f.subscriptionId;
    const pv = period ? previewCobro(f, now) : null;
    if (period && !pv.ok) { setNotice({ ok: false, text: pv.error }); return; }
    if (period && !f.planPriceId && !String(f.newPlanName).trim()) { setNotice({ ok: false, text: "Elegí el plan del cobro." }); return; }
    setBusy(true); setNotice(null);
    try {
      const body = { customerKey: f.customerKey || undefined, customerName: f.customerName, email: f.email || undefined, amount: Number(f.amount), currency: f.currency, interval: f.interval, status: f.status, subscriptionId: f.subscriptionId || undefined };
      // Pagó por adelantado: se guarda como cobro por período (fecha de pago + meses que cubre) y vence solo
      if (period) { body.amount = pv.amount; body.months = pv.months; body.paidAt = pv.paidAt; body.interval = undefined; body.status = "active"; }
      if (f.planPriceId) body.planPriceId = f.planPriceId; else if (String(f.newPlanName).trim()) body.newPlan = { name: String(f.newPlanName).trim(), category: "saas", countsInMrr: true };
      const r = await callFn(sb, "manual", body);
      if (d.v2 && f.segment !== undefined && r && r.customerKey) await sb.from("rev_customers").update({ segment: f.segment || null }).eq("key", r.customerKey);
      setNotice({ ok: true, text: period ? `Cobro cargado: ${f.customerName || "el cliente"} suma ${money(pv.mrr)}/mes hasta el ${fmtDia(pv.end)}.` : f.subscriptionId ? "Cliente actualizado." : "Cliente creado." });
      setForm(null); await reload();
    } catch (err) { setNotice({ ok: false, text: err.message }); }
    setBusy(false);
  }
  function toggleStatus(c, status) {
    const s = subOf[c.key]; if (!s) return;
    if (isCobro(s)) { if (status === "canceled") quitarCobro(c, s); else openCobro(c); return; }
    if (status === "canceled" && !window.confirm("¿Dar de baja a " + (c.name || c.key) + "? Queda registrado como churn.")) return;
    const it = s.items[0] || {};
    save({ customerKey: c.key, customerName: c.name || "", email: c.email || "", planPriceId: it.priceId, amount: (it.unitAmount || 0) / 100, currency: s.currency, interval: it.interval || "month", status, subscriptionId: s.id, segment: undefined });
  }

  return (
    <div>
      <div className="page-header">
        <div><div className="page-title">Clientes</div><div className="page-sub">{customers.length} {customers.length === 1 ? "cliente" : "clientes"} · filtro: {seg === "todos" ? "todos" : seg === "sin" ? "sin segmento" : seg}</div></div>
        <button className="btn-primary" disabled={ro} title={ro ? "Solo lectura: esto lo hacen los admins." : undefined} onClick={() => { setNotice(null); setForm({ ...EMPTY }); }}>+ Agregar cliente</button>
      </div>
      <Notice n={notice} />
      <div className="kpi-grid">
        {[["inmobiliaria", "🏠 Inmobiliarias", "var(--green)"], ["otro", "◎ Otros", "var(--blue)"], ["sin", "Sin segmento", "var(--muted)"]].filter(([k]) => k !== "sin" || summary.sin.customers > 0).map(([k, l, c]) => (
          <div key={k} className="kpi" style={{ borderTop: `2px solid ${c}` }}><div className="kpi-label">{l}</div><div className="kpi-value" style={{ fontSize: 22, color: c }}>{money(summary[k].mrr)}</div><div className="kpi-sub">{summary[k].customers} {summary[k].customers === 1 ? "cliente activo" : "clientes activos"} · MRR hoy</div></div>))}
      </div>
      {!d.v2 && <div className="notice" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0" }}>Para asignar segmento falta aplicar <b>supabase_revenue_v2.sql</b> en Supabase.</div>}
      <div className="card">
        <div className="card-title">Lista <span className="card-sub">{customers.length} encontrados</span></div>
        <div style={{ display: "flex", gap: 12, marginBottom: 12, alignItems: "center", flexWrap: "wrap" }}>
          <input className="inp" style={{ maxWidth: 280 }} placeholder="Buscar por nombre o email" aria-label="Buscar cliente" value={q} onChange={(e) => setQ(e.target.value)} />
          <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />Solo los que pagan hoy</label>
        </div>
        {accountSummary && customers.length > 0 && <div style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 8px" }}>Con cuenta de Spicytool: <b style={{ color: "var(--text)" }}>{accountSummary.auto + accountSummary.manual} de {customers.length}</b> ({accountSummary.auto} {accountSummary.auto === 1 ? "unido solo" : "unidos solos"} por Stripe{accountSummary.manual ? `, ${accountSummary.manual} ${accountSummary.manual === 1 ? "vinculado" : "vinculados"} a mano` : ""}). {accountSummary.sin ? `${accountSummary.sin} sin cuenta encontrada (clientes manuales o que pagan con otro Stripe).` : ""}</div>}
        {customers.length === 0 && <div className="empty">Sin clientes para mostrar.</div>}
        {customers.map((c) => {
          const s = subOf[c.key], it = (s && s.items[0]) || {}, active = Number(c.mrr) > 0, m = monthly[c.key] || {}, acc = accountOf(c.key), liveCobro = cobros[c.key] || null;
          const nc = isCobro(liveCobro || s) ? cobroText(liveCobro || s, now) : chargeText(nextCharge(s, now));
          const chips = liveMonths.filter((k) => m[k]);
          return (
            <div key={c.key} className="customer-row">
              <div className="customer-top">
                <div className="avatar" style={{ borderColor: c.segment === "inmobiliaria" ? "var(--green)" : c.segment === "otro" ? "var(--blue)" : "var(--border)" }}>{initials(c.name || c.email)}</div>
                <div className="customer-info">
                  <div className="customer-name">{c.name || c.email || c.key} <span className={"badge " + (active ? "badge-green" : "badge-red")} style={{ marginLeft: 6 }}>{active ? "Activo" : "Churneado"}</span></div>
                  <div className="customer-plan">{(it.priceId && planName[it.priceId]) || "—"} · <span style={{ color: c.source === "stripe" ? "var(--blue)" : "var(--yellow)" }}>{c.source === "stripe" ? "Stripe" : "Por fuera"}</span>{c.email && c.name ? " · " + c.email : ""}{acc && acc.companyName ? " · cuenta: " + acc.companyName : ""}</div>
                  {nc && <div style={{ fontSize: 11, marginTop: 2, color: { ok: "var(--green)", warn: "#B45309", bad: "var(--accent)", muted: "var(--muted)" }[nc.tone] }}>{nc.text}</div>}
                </div>
                {d.v2 && <select className="seg-select" disabled={roSeg} aria-label={"Segmento de " + (c.name || c.key)} value={c.segment || ""} onChange={(e) => setSegment(c, e.target.value)}><option value="">Sin segmento</option><option value="inmobiliaria">🏠 Inmobiliaria</option><option value="otro">◎ Otro</option></select>}
                <div className="customer-mrr">{money(c.mrr)}<span style={{ fontSize: 10, color: "#888", fontWeight: 400 }}>/mes</span></div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  {onOpenFicha && acc && <button className="btn-sm" title={acc.via === "auto" ? "Cuenta unida por el cliente de Stripe" : "Cuenta vinculada a mano"} onClick={() => onOpenFicha(acc.companyId)}>Ver ficha 360</button>}
                  {c.source === "manual" ? (<>
                    <button className="btn-sm" disabled={ro} onClick={() => edit(c)}>{isCobro(s) ? "Editar cobro" : "Editar"}</button>
                    {isCobro(s) && <button className="btn-sm" disabled={busy || ro} title="Cargar el cobro del próximo período (reemplaza al anterior)" onClick={() => openCobro(c)}>Renovar cobro</button>}
                    {active ? <button className="btn-sm danger" disabled={busy || ro} onClick={() => toggleStatus(c, "canceled")}>Dar de baja</button> : <button className="btn-sm" disabled={busy || ro} onClick={() => toggleStatus(c, "active")}>Reactivar</button>}
                  </>) : (<>
                    <button className="btn-sm" disabled={busy || ro} title="El cliente pagó varios meses por adelantado fuera de la suscripción (ej. un año con descuento): cargalo acá para que su MRR no desaparezca" onClick={() => openCobro(c)}>{liveCobro ? "Renovar cobro" : "Agregar cobro"}</button>
                    {liveCobro && <button className="btn-sm" disabled={ro} onClick={() => openCobro(c, liveCobro)}>Editar cobro</button>}
                    {liveCobro && <button className="btn-sm danger" disabled={busy || ro} onClick={() => quitarCobro(c, liveCobro)}>Quitar cobro</button>}
                    {!liveCobro && <span style={{ fontSize: 11, color: "#aaa" }}>suscripción en Stripe</span>}
                  </>)}
                </div>
              </div>
              {chips.length > 1 && <div className="chips">{chips.map((k) => <span key={k} className="chip">{monthShort(k)}: <b>{money(m[k])}</b></span>)}</div>}
            </div>
          );
        })}
      </div>
      <PagosSueltosCard sb={sb} d={d} ro={ro} onCargar={(p) => { setNotice(null); setForm(formFromPrefill(p)); }} />
      {soloAdmin.length > 0 && (
        <div className="card">
          <div className="card-title">Solo en Admin <span className="card-sub">{soloAdmin.length} {soloAdmin.length === 1 ? "cuenta" : "cuentas"} con plan pago que no {soloAdmin.length === 1 ? "está" : "están"} en esta lista</span></div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>Figuran con plan en Admin pero Métricas no tiene su cobro: no pasaron por este Stripe o todavía no se cargaron. Cargá su cobro a mano o vinculalos a un cliente existente (en Conciliación).</div>
          {soloAdmin.map((r) => (
            <div key={r.account.companyId} className="customer-row">
              <div className="customer-top">
                <div className="avatar" style={{ borderColor: "var(--accent)" }}>{initials(r.account.name || r.account.ownerEmail)}</div>
                <div className="customer-info">
                  <div className="customer-name">{r.account.name || r.account.ownerEmail} <span className="badge badge-red" style={{ marginLeft: 6 }}>Solo en Admin</span></div>
                  <div className="customer-plan">Plan en Admin: <b>{r.account.plan}</b> · {r.account.ownerEmail}</div>
                  <div style={{ fontSize: 12, marginTop: 3, color: "var(--muted)" }}>{r.kind === "stripe_ausente" ? "Tiene cliente en Stripe, pero Métricas no lo trae." : "No hay ningún pago registrado."}</div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  {onOpenFicha && <button className="btn-sm" onClick={() => onOpenFicha(r.account.companyId)}>Ver ficha 360</button>}
                  <button className="btn-sm" disabled={ro} title="Abre el formulario con el nombre y el email ya cargados" onClick={() => { setNotice(null); setForm({ ...EMPTY, customerName: r.account.name || "", email: r.account.ownerEmail || "" }); }}>Cargar cobro a mano</button>
                  {go && <button className="btn-sm" onClick={() => go("conciliacion")}>Vincular…</button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="card"><div className="card-title">Últimos cambios en clientes por fuera</div>
        {d.audit.length === 0 && <div className="empty">Sin cambios registrados.</div>}
        {d.audit.map((a) => { const b = a.before && a.before.items && a.before.items[0], n = a.after && a.after.items && a.after.items[0], c = a.after && d.customers.find((x) => x.key === a.after.customerKey); return (
          <div key={a.id} className="movement-row" style={{ fontSize: 12 }}><span style={{ width: 110, color: "#888" }}>{fmtDateTime(a.at)}</span><span style={{ flex: 1 }}>{(c && (c.name || c.email)) || (a.after && a.after.customerKey)}</span><span className="mono">{b ? `${(b.unitAmount / 100).toLocaleString("es-AR")} → ` : "Alta: "}{n ? (n.unitAmount / 100).toLocaleString("es-AR") : "—"} · {a.after && a.after.status}</span></div>); })}
      </div>

      {cobro && (() => {
        const pv = previewCobro(cobro, now), edit = !!cobro.subscriptionId, live = cobros[cobro.customerKey];
        return (
          <Modal title={(edit ? "Editar cobro: " : "Agregar cobro: ") + cobro.customerName} onClose={() => setCobro(null)}
            footer={<><button className="btn-secondary" onClick={() => setCobro(null)}>Cancelar</button><button className="btn-primary" disabled={busy || !pv.ok} onClick={saveCobro}>{busy ? "Guardando…" : "Guardar cobro"}</button></>}>
            <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>Para cuando el cliente <b>pagó varios meses por adelantado</b> fuera de su suscripción (por ejemplo un año o un semestre, con descuento). Cargá lo que pagó <b>en total</b> y cuántos meses cubre: el MRR es el monto dividido esos meses, y <b>vence solo</b> cuando termina el período.</div>
            <div className="grid2">
              <div className="field"><label className="field-label" htmlFor="c-amount">Monto pagado (total)</label><input id="c-amount" className="inp" inputMode="decimal" autoFocus value={cobro.amount} onChange={setC("amount")} placeholder="Ej: 720" /></div>
              <div className="field"><label className="field-label" htmlFor="c-cur">Moneda</label><input id="c-cur" className="inp" maxLength={3} value={cobro.currency} onChange={setC("currency")} /></div>
              <div className="field"><label className="field-label" htmlFor="c-paid">Fecha de pago</label><input id="c-paid" className="inp" type="date" max={baDateISO(now)} value={cobro.paidAt} onChange={setC("paidAt")} /></div>
              <div className="field"><label className="field-label" htmlFor="c-months">Meses que cubre (1 a {COBRO_MESES_MAX})</label><input id="c-months" className="inp" inputMode="numeric" value={cobro.months} onChange={setC("months")} />
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>{COBRO_ATAJOS.map(([m, l]) => <button key={m} type="button" className={"pill" + (String(cobro.months) === String(m) ? " on" : "")} onClick={() => setCobro({ ...cobro, months: String(m) })}>{l}</button>)}</div></div>
              <div className="field" style={{ gridColumn: "1 / -1" }}><label className="field-label" htmlFor="c-plan">Plan</label>
                <select id="c-plan" className="inp" value={cobro.planPriceId} onChange={setC("planPriceId")}><option value="">Elegí un plan…</option>{counted.map((p) => <option key={p.price_id} value={p.price_id}>{p.name || p.price_id}</option>)}</select></div>
            </div>
            <div role="status" style={{ fontSize: 13, borderRadius: 10, padding: "9px 12px", margin: "4px 0 8px", background: pv.ok ? "var(--green-bg, #EDFAF3)" : "#F4F4F5", color: pv.ok ? "var(--green, #166534)" : "var(--muted)" }}>
              {pv.ok ? <>Va a sumar <b>{money(pv.mrr)}/mes</b> de MRR, desde hoy hasta el <b>{fmtDia(pv.end)}</b> (después baja solo, salvo que cargues la renovación).</> : pv.error}
            </div>
            {!edit && live && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginBottom: 8 }}><input type="checkbox" checked={!!cobro.replaceId} onChange={(e) => setCobro({ ...cobro, replaceId: e.target.checked ? live.id : "" })} />Reemplaza al cobro anterior (que cubría hasta el {fmtDia(coverageEnd(live))}), para no sumar dos veces</label>}
            {liveStripeOf(cobro.customerKey) && <div className="notice" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0" }}>Este cliente <b>todavía tiene una suscripción activa en Stripe</b>: si cargás también este cobro, su MRR se suma dos veces. Cargalo solo si esa suscripción ya no cobra.</div>}
          </Modal>
        );
      })()}
      {form && (
        <Modal title={form.subscriptionId ? "Editar: " + (form.customerName || "cliente") : "Nuevo cliente por fuera"} onClose={() => setForm(null)}
          footer={<><button className="btn-secondary" onClick={() => setForm(null)}>Cancelar</button><button className="btn-primary" disabled={busy} onClick={() => save()}>{busy ? "Guardando…" : "Guardar"}</button></>}>
          <div className="grid2">
            <div className="field"><label className="field-label" htmlFor="f-name">Nombre</label><input id="f-name" className="inp" value={form.customerName} onChange={set("customerName")} disabled={!!form.customerKey} placeholder="Inmobiliaria..." /></div>
            <div className="field"><label className="field-label" htmlFor="f-email">Email (opcional)</label><input id="f-email" className="inp" type="email" value={form.email} onChange={set("email")} /></div>
            <div className="field"><label className="field-label" htmlFor="f-plan">Plan</label>
              <select id="f-plan" className="inp" value={form.planPriceId} onChange={set("planPriceId")}><option value="">Crear un plan nuevo…</option>{counted.map((p) => <option key={p.price_id} value={p.price_id}>{p.name || p.price_id}</option>)}</select></div>
            {!form.planPriceId && <div className="field"><label className="field-label" htmlFor="f-newplan">Nombre del plan nuevo</label><input id="f-newplan" className="inp" value={form.newPlanName} onChange={set("newPlanName")} placeholder="Ej: Plan Pro (directo)" /></div>}
            {d.v2 && <div className="field"><label className="field-label" htmlFor="f-seg">Segmento</label><select id="f-seg" className="inp" value={form.segment} onChange={set("segment")}><option value="">Sin segmento</option><option value="inmobiliaria">🏠 Inmobiliaria</option><option value="otro">◎ Otro</option></select></div>}
            <div className="field"><label className="field-label" htmlFor="f-amount">{formPeriod ? "Monto pagado (total)" : "Monto"}</label><input id="f-amount" className="inp" inputMode="decimal" value={form.amount} onChange={set("amount")} placeholder="250" /></div>
            <div className="field"><label className="field-label" htmlFor="f-cur">Moneda</label><input id="f-cur" className="inp" maxLength={3} value={form.currency} onChange={set("currency")} /></div>
            <div className="field"><label className="field-label" htmlFor="f-int">Cobro</label><select id="f-int" className="inp" value={form.interval} onChange={set("interval")}><option value="month">Mensual</option><option value="year">Anual</option>{!form.subscriptionId && <option value="period">Pagó por adelantado (vence solo)</option>}</select></div>
            {formPeriod && <div className="field"><label className="field-label" htmlFor="f-paid">Fecha de pago</label><input id="f-paid" className="inp" type="date" max={baDateISO(now)} value={form.paidAt || baDateISO(now)} onChange={set("paidAt")} /></div>}
            {formPeriod && <div className="field"><label className="field-label" htmlFor="f-months">Meses que cubre (1 a {COBRO_MESES_MAX})</label><input id="f-months" className="inp" inputMode="numeric" value={form.months} onChange={set("months")} />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>{COBRO_ATAJOS.map(([m, l]) => <button key={m} type="button" className={"pill" + (String(form.months) === String(m) ? " on" : "")} onClick={() => setForm({ ...form, months: String(m) })}>{l}</button>)}</div></div>}
            {!formPeriod && <div className="field"><label className="field-label" htmlFor="f-st">Estado</label><select id="f-st" className="inp" value={form.status} onChange={set("status")}><option value="active">Activo</option><option value="canceled">Dado de baja</option></select></div>}
          </div>
          {formPeriod ? (() => { const pv = previewCobro({ ...form, paidAt: form.paidAt || baDateISO(now) }, now); return (
            <div role="status" style={{ fontSize: 13, borderRadius: 10, padding: "9px 12px", margin: "4px 0 8px", background: pv.ok ? "var(--green-bg, #EDFAF3)" : "#F4F4F5", color: pv.ok ? "var(--green, #166534)" : "var(--muted)" }}>
              {pv.ok ? <>Va a sumar <b>{money(pv.mrr)}/mes</b> de MRR desde el {fmtDia(pv.paidAt)} hasta el <b>{fmtDia(pv.end)}</b> (después baja solo, salvo que cargues la renovación).</> : pv.error}
            </div>); })() : <div style={{ fontSize: 11, color: "#888" }}>El MRR se registra desde hoy: cada cambio queda como alta, expansión, contracción o baja del mes y se audita.</div>}
        </Modal>
      )}
    </div>
  );
}

// ── Proyección ───────────────────────────────────────────────────────────────────────────────────────
const toNum = (x) => parseFloat(x) || 0;
export function ProjectionPage({ d, allRows, now }) {
  const keys = useMemo(() => projectionMonths(now), [now]);
  const init = () => {
    const dft = projectionDefaults(allRows);
    return { dft, churnPct: keys.map(() => String(dft.churnPct)), newBiz: keys.map(() => String(dft.newBiz)), expansion: keys.map(() => String(dft.expansion)),
      extra: d.customers.filter((c) => c.source === "manual" && Number(c.mrr) > 0).map((c) => ({ name: c.name || c.key, base: Number(c.mrr), projected: false, mrr: keys.map(() => String(Number(c.mrr))) })) };
  };
  const [proj, setProj] = useState(init);
  const baseTotal = allRows.length ? allRows[allRows.length - 1].mrr : 0;
  const calc = useMemo(() => computeProjection(baseTotal, { churnPct: proj.churnPct.map(toNum), newBiz: proj.newBiz.map(toNum), expansion: proj.expansion.map(toNum), extra: proj.extra.map((c) => ({ base: c.base, mrr: c.mrr.map(toNum) })) }, keys), [proj, baseTotal, keys]);
  const setArr = (kind, i, v) => setProj({ ...proj, [kind]: proj[kind].map((x, j) => (j === i ? v : x)) });
  const setClient = (idx, i, v) => setProj({ ...proj, extra: proj.extra.map((c, j) => (j === idx ? { ...c, mrr: c.mrr.map((x, n) => (n === i ? v : x)) } : c)) });
  const last = calc.rows[calc.rows.length - 1];
  const growth = baseTotal > 0 ? ((last.total - baseTotal) / baseTotal) * 100 : 0;
  const real = allRows.slice(-4).map((r) => ({ key: r.month, v: r.mrr, proj: false }));
  const all = [...real, ...calc.rows.map((r) => ({ key: r.key, v: r.total, proj: true }))];
  const max = Math.max(...all.map((x) => x.v), 1);
  const head = keys.map((k) => <th key={k}>{monthLabel(k)}</th>);
  const baseLabel = allRows.length ? monthLabel(allRows[allRows.length - 1].month) : "";

  return (
    <div>
      <div className="page-header">
        <div><div className="page-title">Proyección</div><div className="page-sub">Próximos 4 meses · base: MRR de {baseLabel}{allRows.length && allRows[allRows.length - 1].partial ? " (a hoy)" : ""}</div></div>
        <button className="btn-secondary" onClick={() => setProj(init())}>Resetear supuestos</button>
      </div>
      <div className="kpi-grid">
        <Kpi color="blue" label={`MRR proyectado (${monthLabel(last.key)})`} value={money(last.total)} sub={`${growth >= 0 ? "+" : ""}${growth.toFixed(1)}% vs hoy (${money(baseTotal)})`} />
        <Kpi color="green" label="ARR proyectado" value={money(last.total * 12)} sub={`hoy ${money(baseTotal * 12)}`} />
        <Kpi color="yellow" label="Net new MRR (4 meses)" value={signed(last.total - baseTotal)} valueColor="var(--yellow)" sub="acumulado" />
        <Kpi color="green" label={`Por fuera (${monthLabel(last.key)})`} value={money(last.manual)} sub={`hoy ${money(calc.manualBase)}`} />
      </div>
      <div className="card">
        <div className="card-title">MRR real y proyectado<div className="legend"><span><i style={{ background: "var(--green)" }} />Real</span><span><i className="bar-proj" />Proyectado</span></div></div>
        <div className="chart-wrap">{all.map((x) => (<div key={x.key} className="bar-group"><div className="bars"><div className={"bar " + (x.proj ? "bar-proj" : "bar-mrr")} style={{ height: Math.round((x.v / max) * 120) }} title={`${monthLabel(x.key)}: ${money(x.v)}`} /></div><div className="bar-label">{monthShort(x.key)}</div></div>))}</div>
      </div>
      <div className="card">
        <div className="card-title">Supuestos <span className="card-sub">editá cualquier celda y se recalcula al instante</span></div>
        <div className="table-wrap"><table>
          <thead><tr><th></th>{head}</tr></thead>
          <tbody>
            {[["churnPct", "Churn mensual (% del MRR sin \"por fuera\")", "0.1"], ["newBiz", "New biz (USD)", "10"], ["expansion", "Expansion (USD)", "10"]].map(([kind, label, step]) => (
              <tr key={kind}><td>{label}</td>{proj[kind].map((v, i) => <td key={i}><input type="number" step={step} className="proj-inp" aria-label={`${label} ${monthLabel(keys[i])}`} value={v} onChange={(e) => setArr(kind, i, e.target.value)} /></td>)}</tr>))}
          </tbody></table></div>
        <div style={{ fontSize: 11, color: "#888", marginTop: 10 }}>Valores iniciales = promedio de los últimos 6 meses reales (churn {proj.dft.churnPct}%, new biz {money(proj.dft.newBiz)}, expansion {money(proj.dft.expansion)}).</div>
      </div>
      <div className="card">
        <div className="card-title">Clientes por fuera <button className="btn-sm" onClick={() => setProj({ ...proj, extra: [...proj.extra, { name: "Cliente nuevo", base: 0, projected: true, mrr: keys.map(() => "0") }] })}>+ Cliente proyectado</button></div>
        {proj.extra.length === 0 ? <div className="empty">No hay clientes por fuera. Agregá uno proyectado con el botón de arriba.</div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Cliente</th><th>Hoy</th>{head}<th></th></tr></thead>
            <tbody>{proj.extra.map((c, idx) => (
              <tr key={idx}>
                <td>{c.projected ? <input className="proj-name" aria-label="Nombre del cliente proyectado" value={c.name} onChange={(e) => setProj({ ...proj, extra: proj.extra.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)) })} /> : <><span style={{ color: "var(--text)" }}>{c.name}</span> <span className="badge badge-muted" style={{ marginLeft: 6 }}>en la base</span></>}</td>
                <td>{c.projected ? "-" : money(c.base)}</td>
                {c.mrr.map((v, i) => <td key={i}><input type="number" className="proj-inp" aria-label={`${c.name} ${monthLabel(keys[i])}`} value={v} onChange={(e) => setClient(idx, i, e.target.value)} /></td>)}
                <td>{c.projected && <button className="btn-sm danger" onClick={() => setProj({ ...proj, extra: proj.extra.filter((_, j) => j !== idx) })}>Quitar</button>}</td>
              </tr>))}</tbody></table></div>)}
        <div style={{ fontSize: 11, color: "#888", marginTop: 10 }}>Los clientes "en la base" ya están sumados en el MRR de hoy. Poné 0 para simular una baja o subí el monto para simular un upgrade. Los proyectados suman MRR nuevo.</div>
      </div>
      <div className="card"><div className="card-title">Detalle mes a mes</div><div className="table-wrap"><table>
        <thead><tr><th>Mes</th><th>MRR inicio</th><th>New biz</th><th>Expansion</th><th>Churn</th><th>Por fuera (var.)</th><th>MRR cierre</th><th>ARR</th></tr></thead>
        <tbody>{calc.rows.map((r) => (
          <tr key={r.key}><td>{monthLabel(r.key)}</td><td>{money(r.start)}</td><td className="pos">+{money(r.nb)}</td><td className="pos">+{money(r.ex)}</td><td className="neg">-{money(r.churn)}</td><td className={r.dManual >= 0 ? "pos" : "neg"}>{signed(r.dManual)}</td><td className="bold">{money(r.total)}</td><td>{money(r.total * 12)}</td></tr>))}</tbody></table></div></div>
    </div>
  );
}

// ── Planes y tipos de cambio ─────────────────────────────────────────────────────────────────────────
export function PlansPage({ d, done, sb, reload, ro }) {
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState(null);
  const [fxForm, setFxForm] = useState({ currency: "", rate: "" });
  const usage = useMemo(() => planUsage(d.subs), [d.subs]);
  const urgente = (p) => (p.category === "sin_clasificar" ? 0 : p.por_revisar ? 1 : 2);
  const sorted = useMemo(() => [...d.plans].sort((a, b) => urgente(a) - urgente(b) || ((usage[b.price_id] || {}).live || 0) - ((usage[a.price_id] || {}).live || 0) || String(a.name || a.price_id).localeCompare(String(b.name || b.price_id))), [d.plans, usage]);
  const usageText = (id) => {
    const u = usage[id];
    if (!u) return "sin suscripciones activas";
    const price = u.min === u.max ? Number(u.min).toLocaleString("es-AR") : `${Number(u.min).toLocaleString("es-AR")}–${Number(u.max).toLocaleString("es-AR")}`;
    const every = u.intervals.length === 1 && u.intervals[0] === "year" ? "año" : "mes";
    const n = [u.live ? `${u.live} ${u.live === 1 ? "activa" : "activas"}` : "", u.trial ? `${u.trial} en prueba` : ""].filter(Boolean).join(" · ");
    return `${u.currencies.join("/")} ${price}/${every} · ${n}`;
  };

  async function update(p, patch) {
    setNotice(null);
    const { error } = await sb.from("rev_plans").update(patch).eq("price_id", p.price_id);
    if (error) { setNotice({ ok: false, text: "No se pudo guardar: " + error.message }); return; }
    setDirty(true); await reload();
    if (done) await recompute(); // clasificar un plan cambia el MRR: se recalcula solo (antes había que apretar "Aplicar y recalcular")
  }
  async function recompute() {
    setBusy(true); setNotice(null);
    try { const r = await callFn(sb, "recompute"); setNotice({ ok: true, text: `MRR recalculado: ${r.fixes.length} ${r.fixes.length === 1 ? "cliente cambió" : "clientes cambiaron"}.${r.errors.length ? " " + r.errors.length + " con error (¿falta un tipo de cambio?)." : ""}` }); setDirty(false); await reload(); }
    catch (e) { setNotice({ ok: false, text: e.message }); }
    setBusy(false);
  }
  async function saveFx(e) {
    e.preventDefault();
    const currency = fxForm.currency.trim().toLowerCase(), rate = Number(fxForm.rate);
    if (!/^[a-z]{3}$/.test(currency) || !(rate > 0)) { setNotice({ ok: false, text: "Poné la moneda (3 letras, ej. ARS) y una tasa mayor a 0 (cuántos USD vale 1 unidad)." }); return; }
    const { error } = await sb.from("rev_fx_rates").upsert({ currency, rate, updated_at: new Date().toISOString() }, { onConflict: "currency" });
    if (error) { setNotice({ ok: false, text: "No se pudo guardar: " + error.message }); return; }
    setFxForm({ currency: "", rate: "" }); setDirty(true); await reload();
    if (done) await recompute();
  }
  async function delFx(currency) { if (!(await askConfirm({ title: "Quitar tipo de cambio", message: `Se va a quitar el tipo de cambio de ${String(currency).toUpperCase()}. Puede cambiar el MRR de los clientes que pagan en esa moneda.`, confirmLabel: "Quitar" }))) return; await sb.from("rev_fx_rates").delete().eq("currency", currency); setDirty(true); await reload(); if (done) await recompute(); }

  return (
    <div>
      <PageHeader title="Planes" sub="Los precios nuevos de Stripe entran sumando como SaaS y quedan «a revisar»: confirmalos o cambiales la categoría. Los que no son un precio fijo mensual o anual entran sin clasificar y no suman." live={false} />
      <Notice n={notice} />
      {dirty && done && (
        <div className="alert" style={{ background: "#FEF3C7", border: "1px solid #FCE4A0", color: "#92400E" }}>
          <span style={{ flex: 1 }}>Hay cambios sin aplicar al MRR (el recálculo automático no se pudo hacer).</span>
          <button className="btn-primary" disabled={busy || ro} title={ro ? "Solo lectura: esto lo hacen los admins." : undefined} onClick={recompute}>{busy ? "Recalculando…" : "Aplicar y recalcular"}</button>
        </div>
      )}
      <div className="card" style={{ padding: "8px 22px" }}>
        {sorted.length === 0 && <div className="empty">Todavía no hay planes. Se cargan al traer los datos de Stripe (Overview → Puesta en marcha).</div>}
        {sorted.map((p) => (
          <div key={p.price_id} className="movement-row" style={{ gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600 }}>{p.name || "(sin nombre)"}{p.por_revisar && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, background: "#FEF3C7", color: "#92400E", borderRadius: 6, padding: "1px 7px" }}>A revisar · ya suma como SaaS</span>}</div><div style={{ fontSize: 12, color: "#555" }}>{usageText(p.price_id)}</div><div className="mono" style={{ fontSize: 10, color: "#aaa" }}>{p.price_id}</div></div>
            <select className="inp" disabled={ro} style={{ width: 240 }} aria-label={"Categoría de " + (p.name || p.price_id)} value={p.category} onChange={(e) => update(p, { category: e.target.value, counts_in_mrr: DEFAULT_COUNTS[e.target.value], por_revisar: false })}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center", width: 120 }}><input type="checkbox" checked={p.counts_in_mrr} disabled={ro || p.category === "sin_clasificar"} onChange={(e) => update(p, { counts_in_mrr: e.target.checked, por_revisar: false })} />Suma al MRR</label>
            {p.por_revisar && <button className="btn-sm" disabled={ro || busy} title="Dejarlo como está: SaaS que suma al MRR" onClick={() => update(p, { por_revisar: false })}>Confirmar</button>}
          </div>))}
      </div>
      <div className="card">
        <div className="card-title">Tipos de cambio</div>
        <div style={{ fontSize: 12, color: "#888", marginBottom: 12 }}>Solo hace falta si algún cobro no es en USD. Sin tasa cargada el cálculo da error en vez de inventar un número.</div>
        {d.fx.map((f) => (<div key={f.currency} className="movement-row"><div style={{ flex: 1, fontSize: 13 }}>1 {String(f.currency).toUpperCase()} = {Number(f.rate)} USD</div><button className="btn-sm" disabled={ro} onClick={() => delFx(f.currency)}>Quitar</button></div>))}
        <form onSubmit={saveFx} style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
          <input className="inp" style={{ width: 90 }} placeholder="ARS" aria-label="Moneda" maxLength={3} value={fxForm.currency} onChange={(e) => setFxForm({ ...fxForm, currency: e.target.value })} />
          <input className="inp" style={{ width: 140 }} placeholder="0.0009" aria-label="USD por unidad" inputMode="decimal" value={fxForm.rate} onChange={(e) => setFxForm({ ...fxForm, rate: e.target.value })} />
          <button className="btn-secondary" type="submit" disabled={ro}>Guardar tasa</button>
        </form>
      </div>
    </div>
  );
}

