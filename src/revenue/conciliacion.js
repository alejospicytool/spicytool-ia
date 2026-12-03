// Conciliación entre Admin y Métricas (lógica pura, sin React ni Supabase).
// Pregunta que contesta: "¿las cuentas que en Admin tienen un plan que cobra están en Métricas y suman MRR?" y, al revés,
// "¿los clientes que pagan en Métricas tienen una cuenta en Admin?".
// Entradas: accounts = cuentas con plan que cobra (server → billingAccounts), customers = rev_customers, subs = rev_subscriptions,
// manualLinks = client_links de tipo rev_customer, stripeLinks = [{ customerId, companyId }] de TODAS las cuentas (para saber qué clientes ya tienen dueño).
import { suggestRevCustomers } from "../cliente360/cliente360Logic.js";
import { companyOfRevCustomer, stripeKeyOf } from "../cliente360/cliente360Logic.js";

// ok = está en Métricas y paga; sin_mrr = está pero no suma; stripe_ausente = tiene cliente de Stripe que Métricas no trae; sin_stripe = no hay rastro de pago.
export const KINDS = {
  stripe_ausente: { label: "Con Stripe, no está en Métricas", tone: "red", order: 0 },
  sin_stripe: { label: "Sin pago registrado", tone: "red", order: 1 },
  sin_mrr: { label: "Está pero no suma MRR", tone: "amber", order: 2 },
  ok: { label: "Todo en orden", tone: "green", order: 3 },
};
export const LIVE_SUB = ["active", "past_due", "trialing"];

const norm = (s) => String(s ?? "").trim().toLowerCase();

// Qué pasa con los clientes de Métricas de una cuenta que figura con plan pero con MRR 0: lo explica según el estado de sus suscripciones.
export function sinMrrReason(customerKeys, subs, plan) {
  const mine = (subs || []).filter((s) => customerKeys.includes(s.customer_key));
  if (!mine.length) return `Está en Métricas pero sin ninguna suscripción. En Admin figura con plan ${plan}.`;
  const st = new Set(mine.map((s) => s.status));
  if (st.has("past_due")) return "Tiene un pago atrasado en Stripe, por eso no suma al MRR.";
  if (st.has("active") || st.has("trialing")) return "Su suscripción está activa pero no suma al MRR: revisá que su plan esté clasificado en Métricas → Planes.";
  return `Su suscripción figura cancelada en Stripe, pero en Admin sigue con plan ${plan}. Puede ser una baja que no se reflejó en Admin.`;
}

export function conciliarCuentas({ accounts = [], customers = [], subs = [], manualLinks = [], stripeLinks = [] } = {}) {
  const byKey = new Map((customers || []).map((c) => [c.key, c]));
  const manualByCompany = new Map();
  for (const l of manualLinks || []) { if (!manualByCompany.has(l.company_id)) manualByCompany.set(l.company_id, []); manualByCompany.get(l.company_id).push(l.ref); }
  // Clientes que ya pertenecen a alguna cuenta (no se sugieren de nuevo).
  const taken = [...(manualLinks || []).map((l) => ({ kind: "rev_customer", ref: l.ref })), ...(stripeLinks || []).map((l) => ({ kind: "rev_customer", ref: stripeKeyOf(l.customerId) }))];
  const out = [];
  for (const a of accounts || []) {
    const keys = [...new Set([...(a.stripeCustomerIds || []).map(stripeKeyOf), ...(manualByCompany.get(a.companyId) || [])])];
    const found = keys.map((k) => byKey.get(k)).filter(Boolean);
    const mrr = found.reduce((s, c) => s + (Number(c.mrr) || 0), 0);
    let kind, reason;
    if (found.length && mrr > 0) { kind = "ok"; reason = "Paga y suma al MRR."; }
    else if (found.length) { kind = "sin_mrr"; reason = sinMrrReason(found.map((c) => c.key), subs, a.plan); }
    else if ((a.stripeCustomerIds || []).length) { kind = "stripe_ausente"; reason = "Tiene cliente en Stripe (" + a.stripeCustomerIds.join(", ") + ") pero Métricas no lo trae. Puede ser otra cuenta de Stripe o que falte sincronizar."; }
    else { kind = "sin_stripe"; reason = `En Admin figura con plan ${a.plan} pero no hay ningún pago registrado: puede pagar por fuera de Stripe (transferencia) o el plan se asignó a mano.`; }
    const suggestions = kind === "ok" ? [] : suggestRevCustomers({ company_name: a.name, contact_email: a.ownerEmail }, customers, taken, [a.ownerEmail]).filter((s) => !found.includes(s.item));
    out.push({ account: a, kind, reason, customers: found, mrr, suggestions });
  }
  return out.sort((x, y) => KINDS[x.kind].order - KINDS[y.kind].order || String(x.account.name).localeCompare(String(y.account.name), "es", { sensitivity: "base" }));
}

export function resumenConciliacion(rows) {
  const out = { total: 0, ok: 0, sin_mrr: 0, stripe_ausente: 0, sin_stripe: 0, revisar: 0 };
  for (const r of rows || []) { out.total++; out[r.kind]++; if (r.kind !== "ok") out.revisar++; }
  return out;
}

// Clientes que pagan en Métricas (MRR > 0) y no tienen cuenta en Admin: ni por Stripe ni vinculados a mano. Mayor MRR primero.
export function pagosSinCuenta({ customers = [], stripeLinks = [], manualLinks = [] } = {}) {
  return (customers || []).filter((c) => Number(c.mrr) > 0 && !companyOfRevCustomer(c.key, stripeLinks, manualLinks)).sort((a, b) => Number(b.mrr) - Number(a.mrr));
}

export function filtrarConciliacion(rows, { kind = "revisar", q = "", paused = false } = {}) {
  const s = norm(q);
  return (rows || []).filter((r) => {
    if (!paused && r.account.status === "paused") return false;
    if (kind === "revisar" ? r.kind === "ok" : kind !== "todas" && r.kind !== kind) return false;
    return !s || [r.account.name, r.account.ownerEmail, r.account.plan, ...r.customers.map((c) => c.name), ...r.customers.map((c) => c.email)].some((x) => norm(x).includes(s));
  });
}
