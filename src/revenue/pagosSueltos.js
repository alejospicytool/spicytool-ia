// Pagos sueltos de Stripe (lógica pura, sin React ni Supabase): facturas pagadas que NO pertenecen a una suscripción
// (un primer mes cobrado con factura manual, un link de pago). Métricas vive de las suscripciones, así que no los ve solo.
// La lista la arma la Edge Function revenue-sync (ruta "oneoff"); acá se cruza con lo que Métricas ya tiene para saber cuáles faltan cargar.
import { isCobro, coverageEnd, monthsOfCobro, addMonthsISO } from "./cobroManual.js";

const norm = (s) => String(s ?? "").trim().toLowerCase();
const LIVE_STRIPE = ["active", "past_due", "trialing"];
export const SUELTO_ESTADOS = {
  pendiente: { label: "Falta cargarlo", tone: "red" },
  cubierto: { label: "Ya cargado", tone: "green" },
  con_suscripcion: { label: "Ya tiene suscripción activa", tone: "gray" },
};

// ¿Algún cobro manual de estos clientes cubre el día del pago? (desde el día de pago hasta el vencimiento; el día de vencimiento ya no cuenta)
function cubre(sub, paidAt) {
  const end = coverageEnd(sub);
  if (!end) return false;
  const start = addMonthsISO(end, -monthsOfCobro(sub));
  return paidAt >= start && paidAt < end;
}

// Clasifica cada pago suelto: pendiente (hay que cargarlo), cubierto (ya hay un cobro manual de ese período) o con_suscripcion
// (el cliente ya tiene una suscripción activa en Stripe: lo más probable es que sea un pago aparte, por ejemplo el alta, y no haga falta cargarlo).
// `dismissed` = ids de factura que alguien marcó como "no hace falta". Devuelve { items, hidden } con las más recientes primero.
export function clasificarPagosSueltos({ invoices = [], customers = [], subs = [], dismissed = [] } = {}) {
  const ocultos = new Set(dismissed);
  const byEmail = new Map();
  for (const c of customers) if (c.email) { const e = norm(c.email); if (!byEmail.has(e)) byEmail.set(e, []); byEmail.get(e).push(c.key); }
  const subsOf = new Map();
  for (const s of subs) { if (!subsOf.has(s.customer_key)) subsOf.set(s.customer_key, []); subsOf.get(s.customer_key).push(s); }
  const items = [];
  let hidden = 0;
  for (const inv of invoices) {
    if (ocultos.has(inv.invoiceId)) { hidden++; continue; }
    const keys = [...new Set([inv.customerKey, ...(byEmail.get(norm(inv.email)) || [])].filter(Boolean))];
    const mine = keys.flatMap((k) => subsOf.get(k) || []);
    let status = "pendiente";
    if (mine.some((s) => isCobro(s) && cubre(s, inv.paidAt))) status = "cubierto";
    else if (mine.some((s) => s.source === "stripe" && LIVE_STRIPE.includes(s.status))) status = "con_suscripcion";
    items.push({ ...inv, status, known: keys.some((k) => customers.some((c) => c.key === k)) });
  }
  const order = { pendiente: 0, con_suscripcion: 1, cubierto: 2 };
  items.sort((a, b) => order[a.status] - order[b.status] || b.paidAt.localeCompare(a.paidAt));
  return { items, hidden, pendientes: items.filter((i) => i.status === "pendiente").length };
}

// Con qué se abre el formulario de cobro: el cliente de Stripe (así la suscripción que se cree después queda en el mismo cliente), monto, moneda y fecha de pago.
export const prefillDeSuelto = (inv) => ({ customerKey: inv.customerKey || undefined, customerName: inv.name || inv.email || "", email: inv.email || "", amount: String(inv.amount), currency: inv.currency || "usd", paidAt: inv.paidAt, months: "1", mode: "period" });
