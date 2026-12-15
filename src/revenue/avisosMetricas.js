// Dos avisos de Métricas que también se ven en el Inicio. Lógica pura (sin red ni React) para poder probarla:
//  · Bajas programadas: suscripciones vivas que se cancelan al final del período (siguen sumando MRR hasta esa fecha y recién ahí cae como churn).
//  · Precios sin clasificar en uso: un precio nuevo que ya tiene clientes pero no suma al MRR hasta que lo clasifiquen en Métricas → Planes.
import { nextCharge, LIVE_STATUSES } from "./proximoCobro.js";

const MONTHS = { day: 1 / 30, week: 12 / 52, month: 1, year: 12 };
const round2 = (n) => Math.round(n * 100) / 100;
const monthsOf = (it) => (MONTHS[it.interval] || 1) * (Number(it.intervalCount) || 1);

// MRR mensual de UNA suscripción (misma cuenta que la Edge Function: solo suman los planes que cuentan, con su descuento). Solo en dólares: en otra moneda devuelve null.
export function subMrr(sub, plansByPrice, now = new Date()) {
  if (String(sub.currency || "usd").toLowerCase() !== "usd") return null;
  let mrr = 0;
  for (const it of sub.items || []) {
    const p = plansByPrice.get(it.priceId);
    if (!p || !p.counts_in_mrr) continue;
    mrr += ((Number(it.unitAmount) || 0) * (Number(it.quantity) || 1)) / 100 / monthsOf(it);
  }
  const d = sub.discount;
  if (d && (!d.endsAt || new Date(d.endsAt) > now)) {
    if (d.percentOff) mrr *= 1 - d.percentOff / 100;
    if (d.amountOff && sub.items && sub.items[0]) mrr = Math.max(0, mrr - d.amountOff / 100 / monthsOf(sub.items[0]));
  }
  return round2(mrr);
}

// subs: filas de rev_subscriptions · customers: rev_customers · plans: rev_plans. Devuelve { count, mrr, items } con lo que vence antes primero.
// items: { id, customerKey, name, date (YYYY-MM-DD), days, vencida, mrr (USD o null), currency }
export function bajasProgramadas({ subs = [], customers = [], plans = [], now = new Date() } = {}) {
  const byKey = new Map(customers.map((c) => [c.key, c]));
  const byPrice = new Map(plans.map((p) => [p.price_id, p]));
  const items = [];
  for (const s of subs) {
    if (!s.cancel_at_period_end) continue;
    const nc = nextCharge(s, now);
    if (!nc || nc.kind !== "cancela") continue;
    const c = byKey.get(s.customer_key);
    items.push({ id: s.id, customerKey: s.customer_key, name: (c && (c.name || c.email)) || s.customer_key, date: nc.iso, days: nc.days, vencida: nc.vencida, mrr: subMrr(s, byPrice, now), currency: nc.currency });
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { count: items.length, mrr: round2(items.reduce((t, x) => t + (x.mrr || 0), 0)), items };
}

// Precios sin clasificar que ya usa alguna suscripción viva. Devuelve [{ priceId, name, customers, monthly, currency }], el que más clientes tiene primero.
// monthly = lo que sumaría por mes si se clasificara como SaaS (sin descuentos: es una referencia).
export function preciosSinClasificarEnUso({ plans = [], subs = [] } = {}) {
  return preciosEnUso({ plans, subs, sirve: (p) => p.category === "sin_clasificar" });
}

// Precios nuevos que entraron SUMANDO como SaaS y nadie confirmó todavía (rev_plans.por_revisar). monthly = lo que suman por mes (sin descuentos).
export function preciosARevisarEnUso({ plans = [], subs = [] } = {}) {
  return preciosEnUso({ plans, subs, sirve: (p) => p.por_revisar === true && p.category !== "sin_clasificar" });
}

function preciosEnUso({ plans, subs, sirve }) {
  const sin = new Map(plans.filter(sirve).map((p) => [p.price_id, p]));
  const out = new Map();
  for (const s of subs) {
    if (!LIVE_STATUSES.includes(s.status)) continue;
    for (const it of s.items || []) {
      const p = sin.get(it.priceId);
      if (!p) continue;
      const cur = String(s.currency || "usd").toUpperCase();
      const row = out.get(it.priceId) || { priceId: it.priceId, name: p.name || it.priceId, customers: new Set(), monthly: 0, currency: cur };
      row.customers.add(s.customer_key);
      row.monthly += ((Number(it.unitAmount) || 0) * (Number(it.quantity) || 1)) / 100 / monthsOf(it);
      out.set(it.priceId, row);
    }
  }
  return [...out.values()].map((r) => ({ priceId: r.priceId, name: r.name, customers: r.customers.size, monthly: round2(r.monthly), currency: r.currency }))
    .sort((a, b) => b.customers - a.customers || (a.name < b.name ? -1 : 1));
}

// Todo junto para el Inicio. subsVivas = rev_subscriptions con estado vivo.
export function avisosMetricas({ subs = [], customers = [], plans = [], now = new Date() } = {}) {
  const bajas = bajasProgramadas({ subs, customers, plans, now });
  const precios = preciosSinClasificarEnUso({ plans, subs });
  const revisar = preciosARevisarEnUso({ plans, subs });
  return { bajas, precios, revisar, total: bajas.count + precios.length + revisar.length };
}
