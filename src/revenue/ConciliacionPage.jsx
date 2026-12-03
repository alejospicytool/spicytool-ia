// Métricas → Conciliación: cruza las cuentas de Admin que figuran con un plan que cobra con los clientes de Métricas.
// Muestra cuáles no están, cuáles están pero no suman MRR y cuáles pagan en Métricas sin tener cuenta; y permite vincular o cargar el cobro a mano.
// La lógica del cruce vive en conciliacion.js (probada); los datos de las cuentas salen de Spicytool (permiso "Admin Spicy").
import { useMemo, useState } from "react";
import { useAsync } from "../admin/adminHooks.js";
import { listBillingAccounts, listStripeCustomers } from "../admin/adminApi.js";
import { suggestRevCustomers } from "../cliente360/cliente360Logic.js";
import { conciliarCuentas, resumenConciliacion, pagosSinCuenta, filtrarConciliacion, KINDS } from "./conciliacion.js";
import { Kpi, Notice, PageHeader, money, initials } from "./revenueUi.jsx";

const TONE = { red: "badge-red", amber: "badge-yellow", green: "badge-green" };
const FILTERS = [["revisar", "Para revisar"], ["stripe_ausente", "Con Stripe, no está en Métricas"], ["sin_stripe", "Sin pago registrado"], ["sin_mrr", "No suma MRR"], ["ok", "Todo en orden"], ["todas", "Todas"]];
const rid = () => "lk_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);

// Desplegable "Vincular a…": elige de una lista y avisa; vuelve a su lugar para poder usarse otra vez.
function LinkSelect({ label, options, onPick, disabled }) {
  return (
    <select className="seg-select" aria-label={label} disabled={disabled || !options.length} value="" onChange={(e) => { if (e.target.value) onPick(e.target.value); }}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export default function ConciliacionPage({ d, sb, ro = false, canSpicy = false, onOpenFicha = null, onNewManual = null }) {
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState("cuentas");
  const [kind, setKind] = useState("revisar");
  const [q, setQ] = useState("");
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const data = useAsync(async () => {
    if (!canSpicy) return null;
    const [accounts, stripeLinks, manual] = await Promise.all([
      listBillingAccounts(), listStripeCustomers(),
      sb.from("client_links").select("id,kind,ref,company_id").eq("kind", "rev_customer").then((r) => { if (r.error) throw r.error; return r.data || []; }),
    ]);
    return { accounts, stripeLinks, manual };
  }, "conciliacion:" + canSpicy + ":" + tick + ":" + d.customers.length);

  const rows = useMemo(() => (data.data ? conciliarCuentas({ accounts: data.data.accounts, customers: d.customers, subs: d.subs, manualLinks: data.data.manual, stripeLinks: data.data.stripeLinks }) : []), [data.data, d.customers, d.subs]);
  const sinCuenta = useMemo(() => (data.data ? pagosSinCuenta({ customers: d.customers, stripeLinks: data.data.stripeLinks, manualLinks: data.data.manual }) : []), [data.data, d.customers]);
  const resumen = useMemo(() => resumenConciliacion(rows.filter((r) => paused || r.account.status !== "paused")), [rows, paused]);
  const shown = useMemo(() => filtrarConciliacion(rows, { kind, q, paused }), [rows, kind, q, paused]);
  const shownSinCuenta = useMemo(() => { const s = q.trim().toLowerCase(); return sinCuenta.filter((c) => !s || [c.name, c.email, c.key].some((x) => String(x || "").toLowerCase().includes(s))); }, [sinCuenta, q]);

  // Clientes de Métricas que todavía no pertenecen a ninguna cuenta (candidatos a vincular).
  const free = useMemo(() => {
    if (!data.data) return [];
    const taken = new Set([...data.data.manual.map((l) => l.ref), ...data.data.stripeLinks.map((l) => "stripe:" + l.customerId)]);
    return d.customers.filter((c) => !taken.has(c.key)).sort((a, b) => String(a.name || a.email || a.key).localeCompare(String(b.name || b.email || b.key), "es", { sensitivity: "base" }));
  }, [data.data, d.customers]);

  async function link(companyId, companyName, customer) {
    const label = customer.name || customer.email || customer.key;
    if (!window.confirm(`¿Vincular a "${label}" (Métricas) con la cuenta "${companyName}" de Admin? Queda guardado y se ve en la Ficha 360.`)) return;
    setBusy(true); setNotice(null);
    const { data: s } = await sb.auth.getSession();
    const { error } = await sb.from("client_links").insert({ id: rid(), company_id: companyId, kind: "rev_customer", ref: customer.key, created_by: s && s.session && s.session.user.id });
    setBusy(false);
    if (error) { setNotice({ ok: false, text: error.code === "23505" ? "Ese cliente ya está vinculado a otra cuenta." : "No se pudo vincular: " + error.message }); return; }
    setNotice({ ok: true, text: `Listo: "${label}" quedó vinculado a ${companyName}.` });
    setTick((t) => t + 1);
  }

  if (!canSpicy) return (
    <div><PageHeader title="Conciliación" sub="Admin ↔ Métricas" live={false} />
      <div className="card"><div className="empty">Esta pantalla usa los datos de las cuentas de Spicytool, así que necesita el permiso de Admin Spicy. Pedíselo a un admin.</div></div></div>
  );
  if (data.loading) return <div><PageHeader title="Conciliación" sub="Admin ↔ Métricas" live={false} /><div className="card"><div className="empty">Cargando cuentas de Admin…</div></div></div>;
  if (data.error) return <div><PageHeader title="Conciliación" sub="Admin ↔ Métricas" live={false} /><div className="card"><div className="empty">No se pudieron leer las cuentas de Admin: {data.error}</div></div></div>;

  const accountOptions = data.data.accounts.filter((a) => paused || a.status !== "paused").map((a) => ({ value: a.companyId, label: a.name || a.ownerEmail }));

  return (
    <div>
      <PageHeader title="Conciliación" sub="Cuentas de Admin con plan pago contra los clientes de Métricas" live={false} />
      <Notice n={notice} />
      <div className="kpi-grid">
        <Kpi color="blue" label="Cuentas con plan pago" value={resumen.total} sub="en Admin (sin Freemium ni free trial)" />
        <Kpi color="green" label="En orden" value={resumen.ok} sub="están en Métricas y suman MRR" />
        <Kpi color="red" label="Para revisar" value={resumen.revisar} valueColor={resumen.revisar ? "var(--accent)" : undefined} sub={`${resumen.stripe_ausente} con Stripe sin traer · ${resumen.sin_stripe} sin pago · ${resumen.sin_mrr} sin MRR`} />
        <Kpi color="yellow" label="Pagan y no tienen cuenta" value={sinCuenta.length} sub="clientes de Métricas sin cuenta en Admin" />
      </div>

      <div className="card">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
          <div className="filter-group" role="group" aria-label="Qué mirar">
            <button className={"pill" + (mode === "cuentas" ? " on" : "")} aria-pressed={mode === "cuentas"} onClick={() => setMode("cuentas")}>Cuentas de Admin ({rows.filter((r) => paused || r.account.status !== "paused").length})</button>
            <button className={"pill" + (mode === "pagos" ? " on" : "")} aria-pressed={mode === "pagos"} onClick={() => setMode("pagos")}>Pagos sin cuenta ({sinCuenta.length})</button>
          </div>
          <input className="inp" style={{ maxWidth: 260 }} placeholder="Buscar cuenta, email o cliente" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
          {mode === "cuentas" && <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />Incluir cuentas pausadas</label>}
        </div>
        {mode === "cuentas" && (
          <div className="filter-group" role="group" aria-label="Filtrar por situación" style={{ marginBottom: 12, flexWrap: "wrap" }}>
            {FILTERS.map(([k, l]) => <button key={k} className={"pill" + (kind === k ? " on" : "")} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
          </div>
        )}

        {mode === "cuentas" && shown.length === 0 && <div className="empty">{rows.length === 0 ? "Ninguna cuenta de Admin tiene un plan que cobre." : kind === "revisar" ? "No hay nada para revisar: todas las cuentas con plan pago están en Métricas y suman MRR. 🎉" : "No hay cuentas en esta situación."}</div>}
        {mode === "cuentas" && shown.map((r) => {
          const a = r.account, k = KINDS[r.kind], sug = r.suggestions;
          return (
            <div key={a.companyId} className="customer-row">
              <div className="customer-top">
                <div className="avatar" style={{ borderColor: r.kind === "ok" ? "var(--green)" : r.kind === "sin_mrr" ? "var(--yellow)" : "var(--accent)" }}>{initials(a.name || a.ownerEmail)}</div>
                <div className="customer-info">
                  <div className="customer-name">{a.name || a.ownerEmail} <span className={"badge " + TONE[k.tone]} style={{ marginLeft: 6 }}>{k.label}</span>{a.status === "paused" && <span className="badge badge-blue" style={{ marginLeft: 6 }}>Pausada</span>}</div>
                  <div className="customer-plan">Plan en Admin: <b>{a.plan}</b> · {a.ownerEmail}</div>
                  <div style={{ fontSize: 12, marginTop: 3, color: "var(--muted)" }}>{r.reason}</div>
                  {r.customers.length > 0 && <div style={{ fontSize: 12, marginTop: 3 }}>En Métricas: {r.customers.map((c) => `${c.name || c.email || c.key} (${money(c.mrr)}/mes)`).join(" · ")}</div>}
                  {sug.length > 0 && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>¿Será alguno de estos?</span>
                      {sug.map((s) => <button key={s.item.key} className="btn-sm" disabled={busy || ro} title={s.reason} onClick={() => link(a.companyId, a.name, s.item)}>{s.item.name || s.item.email || s.item.key} · {s.reason.toLowerCase()} → vincular</button>)}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  {onOpenFicha && <button className="btn-sm" onClick={() => onOpenFicha(a.companyId)}>Ver ficha 360</button>}
                  {r.kind !== "ok" && <LinkSelect label="Vincular a un cliente…" disabled={busy || ro} options={free.map((c) => ({ value: c.key, label: (c.name || c.email || c.key) + (c.mrr > 0 ? ` · ${money(c.mrr)}` : "") }))}
                    onPick={(key) => { const c = d.customers.find((x) => x.key === key); if (c) link(a.companyId, a.name, c); }} />}
                  {(r.kind === "sin_stripe" || r.kind === "stripe_ausente") && onNewManual && <button className="btn-sm" disabled={ro} title="Abre el formulario de cliente por fuera con el nombre y el email ya cargados" onClick={() => onNewManual({ customerName: a.name, email: a.ownerEmail })}>Cargar cobro a mano</button>}
                </div>
              </div>
            </div>
          );
        })}

        {mode === "pagos" && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>Clientes que hoy pagan en Métricas y no están unidos a ninguna cuenta de Admin (ni por Stripe ni a mano). Si los vinculás, aparecen en la Ficha 360 de su cuenta.</div>}
        {mode === "pagos" && shownSinCuenta.length === 0 && <div className="empty">{sinCuenta.length === 0 ? "Todos los clientes que pagan tienen su cuenta en Admin. 🎉" : "Ningún cliente coincide con la búsqueda."}</div>}
        {mode === "pagos" && shownSinCuenta.map((c) => {
          const sugAcc = data.data.accounts.map((a) => ({ a, s: suggestRevCustomers({ company_name: a.name, contact_email: a.ownerEmail }, [c], [], [a.ownerEmail]) })).filter((x) => x.s.length).slice(0, 3);
          return (
            <div key={c.key} className="customer-row">
              <div className="customer-top">
                <div className="avatar" style={{ borderColor: "var(--yellow)" }}>{initials(c.name || c.email)}</div>
                <div className="customer-info">
                  <div className="customer-name">{c.name || c.email || c.key}</div>
                  <div className="customer-plan"><span style={{ color: c.source === "stripe" ? "var(--blue)" : "var(--yellow)" }}>{c.source === "stripe" ? "Stripe" : "Por fuera"}</span>{c.email && c.name ? " · " + c.email : ""}</div>
                  {sugAcc.length > 0 && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>¿Será de alguna de estas cuentas?</span>
                      {sugAcc.map(({ a }) => <button key={a.companyId} className="btn-sm" disabled={busy || ro} onClick={() => link(a.companyId, a.name, c)}>{a.name} → vincular</button>)}
                    </div>
                  )}
                </div>
                <div className="customer-mrr">{money(c.mrr)}<span style={{ fontSize: 10, color: "#888", fontWeight: 400 }}>/mes</span></div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <LinkSelect label="Vincular a una cuenta…" disabled={busy || ro} options={accountOptions} onPick={(id) => { const a = data.data.accounts.find((x) => x.companyId === id); if (a) link(a.companyId, a.name, c); }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {ro && <div className="notice" role="status">Vincular y cargar cobros lo hacen admin, dev y editor. Vos podés mirar la conciliación.</div>}
    </div>
  );
}
