// Métricas → Cobros: lo que efectivamente entró en un período (lógica pura, sin React ni Supabase).
// Junta los cobros exitosos que Stripe devuelve en vivo (ruta "payments" de revenue-sync) con los cobros manuales por período cargados en Métricas
// (año o semestre pagado por fuera, transferencias). Un cobro manual se cuenta el día de pago, con el monto que se cargó.
import { baDateISO } from "../timeTracking.js";
import { addMonthsISO } from "./cobroManual.js";

const norm = (s) => String(s ?? "").trim().toLowerCase();
const isoDays = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

export const PERIODOS = [["mes", "Este mes"], ["mes_pasado", "Mes pasado"], ["3m", "Últimos 3 meses"], ["anio", "Este año"], ["custom", "Elegir fechas"]];
export const FUENTES = [["todo", "Todo"], ["stripe", "Stripe"], ["manual", "Manuales"]];
export const TIPOS = {
  suscripcion: { label: "Suscripción", tone: "badge-green" },
  factura: { label: "Factura", tone: "badge-blue" },
  directo: { label: "Cobro directo", tone: "badge-yellow" },
  manual: { label: "Manual", tone: "badge-gray" },
};

// Rango { from, to } (fechas de Buenos Aires) de cada período fijo. "custom" no tiene rango propio.
export function periodoRango(key, now = new Date()) {
  const today = baDateISO(now), ym = today.slice(0, 7), first = ym + "-01";
  if (key === "mes") return { from: first, to: today };
  if (key === "mes_pasado") return { from: addMonthsISO(first, -1), to: new Date(Date.parse(first + "T00:00:00Z") - 86400000).toISOString().slice(0, 10) };
  if (key === "3m") return { from: addMonthsISO(today, -3), to: today };
  if (key === "anio") return { from: today.slice(0, 4) + "-01-01", to: today };
  return null;
}

// Cobros manuales por período (año/semestre pagado por fuera). subs = rev_subscriptions · audit = rev_manual_audit (de la más vieja a la más nueva).
// El estado de cada cobro sale de su última grabación; el día de pago = vencimiento − meses. Los que se renovaron (reemplazados) cuentan igual;
// los que se quitaron del todo (dados de baja a mano) no, porque se quitan cuando estaban mal cargados o el cliente no pagó.
export function cobrosManuales({ subs = [], audit = [], customers = [] } = {}) {
  const st = new Map(); // id → { lastWithEnd, last }
  const note = (id, doc) => {
    if (!id || !String(id).startsWith("manual:") || !doc || doc.source !== "manual") return;
    const cur = st.get(id) || {};
    cur.last = doc;
    if (doc.currentPeriodEnd) cur.lastWithEnd = doc;
    st.set(id, cur);
  };
  for (const a of audit) note(a.subscription_id, a.after);
  for (const s of subs) note(s.id, { id: s.id, source: s.source, status: s.status, currency: s.currency, items: s.items, customerKey: s.customer_key, cancelReason: s.cancel_reason, currentPeriodEnd: s.current_period_end });
  const byKey = new Map((customers || []).map((c) => [c.key, c]));
  const out = [];
  for (const [id, { last, lastWithEnd }] of st) {
    if (!lastWithEnd) continue;
    if (last.status === "canceled" && last.cancelReason !== "reemplazado") continue; // quitado a mano
    const it = lastWithEnd.items && lastWithEnd.items[0];
    if (!it) continue;
    const months = Math.max(1, Number(it.intervalCount) || 1);
    const paidAt = addMonthsISO(baDateISO(new Date(lastWithEnd.currentPeriodEnd)), -months);
    const c = byKey.get(lastWithEnd.customerKey);
    out.push({
      id: "manual:" + id, source: "manual", kind: "manual", paidAt, customerKey: lastWithEnd.customerKey, name: (c && c.name) || null, email: (c && c.email) || null,
      amount: (Number(it.unitAmount) || 0) / 100, refunded: 0, currency: String(lastWithEnd.currency || "usd").toLowerCase(),
      description: `Cobro manual de ${months} ${months === 1 ? "mes" : "meses"}`, receiptUrl: null, disputed: false,
    });
  }
  return out;
}

const fromStripe = (p) => ({ id: p.chargeId, source: "stripe", kind: p.kind, paidAt: p.paidAt, customerKey: p.customerKey, name: p.name, email: p.email, amount: p.amount, refunded: p.refunded, currency: p.currency, description: p.description, receiptUrl: p.receiptUrl, disputed: p.disputed });

// ¿El cobro manual es el mismo pago que ya figura en Stripe? Mismo cliente, a ±1 día, y mismo monto (o cargado desde el cliente de Stripe, que es lo que hace "Cargar cobro" en Pagos fuera de suscripción).
const mismoCliente = (a, b) => (a.customerKey && a.customerKey === b.customerKey) || (a.email && b.email && norm(a.email) === norm(b.email));
function yaEstaEnStripe(m, stripeRows) {
  return stripeRows.some((s) => mismoCliente(m, s) && Math.abs(isoDays(m.paidAt, s.paidAt)) <= 1 && (Math.abs(m.amount - s.amount) <= 1 || String(m.customerKey || "").startsWith("stripe:")));
}

// Arma la lista del período: cobros de Stripe + manuales cuya fecha de pago cae en el rango (sin los que ya están en Stripe), filtrada por fuente y búsqueda.
// Devuelve { rows (más reciente primero), duplicados } — duplicados = manuales que no se suman porque ya figuran en Stripe.
export function cobrosDelPeriodo({ stripe = [], manuales = [], from, to, fuente = "todo", q = "" } = {}) {
  const s = (stripe || []).map(fromStripe);
  const enRango = (manuales || []).filter((m) => m.paidAt >= from && m.paidAt <= to);
  const nuevos = enRango.filter((m) => !yaEstaEnStripe(m, s));
  const duplicados = enRango.length - nuevos.length;
  const t = norm(q);
  const rows = [...(fuente === "manual" ? [] : s), ...(fuente === "stripe" ? [] : nuevos)]
    .filter((r) => !t || [r.name, r.email, r.description, r.customerKey].some((x) => norm(x).includes(t)))
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt) || String(a.name || a.email).localeCompare(String(b.name || b.email), "es", { sensitivity: "base" }));
  return { rows, duplicados };
}

// Totales por moneda: bruto, devuelto y neto. La moneda principal (USD) va aparte para el número grande.
export function resumenCobros(rows) {
  const por = {};
  for (const r of rows || []) {
    const c = por[r.currency] || (por[r.currency] = { currency: r.currency, count: 0, gross: 0, refunded: 0, net: 0 });
    c.count++; c.gross += r.amount; c.refunded += r.refunded; c.net += r.amount - r.refunded;
  }
  const list = Object.values(por).map((c) => ({ ...c, gross: round2(c.gross), refunded: round2(c.refunded), net: round2(c.net) })).sort((a, b) => (a.currency === "usd" ? -1 : b.currency === "usd" ? 1 : b.net - a.net));
  const usd = list.find((c) => c.currency === "usd") || { currency: "usd", count: 0, gross: 0, refunded: 0, net: 0 };
  return { count: (rows || []).length, usd, otras: list.filter((c) => c.currency !== "usd") };
}
const round2 = (n) => Math.round(n * 100) / 100;

// Resumen por tipo (cuánto entró por suscripciones, facturas, cobros directos y manuales), solo en USD.
export function resumenPorTipo(rows) {
  const out = {};
  for (const r of rows || []) if (r.currency === "usd") out[r.kind] = round2((out[r.kind] || 0) + r.amount - r.refunded);
  return out;
}

// CSV listo para Excel en español: separador ";", decimales con coma y BOM para que se vean bien los acentos.
const csvCell = (v) => { const t = String(v ?? ""); return /[";\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const num = (n) => String(round2(n)).replace(".", ",");
export function cobrosCsv(rows) {
  const head = ["Fecha", "Cliente", "Email", "Tipo", "Fuente", "Monto", "Devuelto", "Neto", "Moneda", "Detalle"];
  const lines = (rows || []).map((r) => [r.paidAt.split("-").reverse().join("/"), r.name || "", r.email || "", (TIPOS[r.kind] || {}).label || r.kind, r.source === "manual" ? "Manual" : "Stripe", num(r.amount), num(r.refunded), num(r.amount - r.refunded), r.currency.toUpperCase(), r.description || ""].map(csvCell).join(";"));
  return "﻿" + [head.join(";"), ...lines].join("\r\n");
}
