// Métricas de revenue (reemplazo de ChartMogul). Una sola Edge Function con 7 rutas:
//
//   POST …/revenue-sync/stripe     Webhook de Stripe (verifica la firma, ignora duplicados, relee la suscripción o la factura).
//                                  Suscripciones: customer.subscription.created/updated/deleted.
//                                  Pagos fallidos: invoice.payment_failed / invoice.paid / invoice.voided / invoice.marked_uncollectible.
//                                  Cobros rechazados SIN factura (alta de plan desde el backoffice): charge.failed (se guarda) y charge.succeeded (marca como recuperados
//                                  los rechazos anteriores de ese cliente).
//   POST …/revenue-sync/reconcile  Carga inicial ({"baseline":true}, una sola vez, y solo con todos los planes clasificados)
//                                  y chequeo nocturno de respaldo.
//                                  Lo llama pg_cron con el header x-revenue-cron-secret (o un admin logueado).
//   POST …/revenue-sync/pull       Trae las suscripciones de Stripe a la base SIN calcular MRR (primer paso de la puesta en marcha).
//   POST …/revenue-sync/recompute  Recalcula el MRR de todos con lo que ya hay en la base (sin llamar a Stripe).
//                                  Se usa después de clasificar planes o cargar tipos de cambio. Solo admin o cron.
//   POST …/revenue-sync/oneoff     Pagos sueltos: facturas de Stripe pagadas SIN suscripción (ej. un primer mes cobrado con factura manual). Solo lee; no guarda nada.
//                                  Devuelve { invoices: [...] } de los últimos `days` días (90 por defecto). Solo admin.
//   POST …/revenue-sync/payments   Cobros exitosos de Stripe en un período (body { from, to } en fechas de Buenos Aires, hasta 400 días): suscripciones, facturas
//                                  manuales y cobros directos sin factura (alta de plan desde el backoffice). Solo lee; no guarda nada. Solo admin.
//   POST …/revenue-sync/manual     Alta / edición de suscripciones de clientes que pagan por fuera de Stripe, y cobros por período
//                                  (ej. un año pagado aparte: months + paidAt, para cualquier cliente, también los de Stripe; vencen solos). Solo admin.
//
// DEPLOY (Supabase Dashboard → Edge Functions → Create function → "revenue-sync" → pegar este archivo):
//   1. En los Settings de la función, DESACTIVAR "Enforce JWT Verification": Stripe y pg_cron no mandan un JWT de
//      usuario. La seguridad la dan la firma del webhook, el secret del cron y la verificación de admin (rpc is_admin).
//   2. Edge Functions → Secrets:
//        STRIPE_API_KEY          clave RESTRINGIDA de solo lectura (Customers, Subscriptions, Prices, Products, Coupons, Invoices, PaymentIntents, Charges)
//        STRIPE_WEBHOOK_SECRET   whsec_… (lo da Stripe al crear el endpoint)
//        REVENUE_CRON_SECRET     un texto largo al azar (el mismo que se usa en el cron de la base)
//      (SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY ya los pone Supabase.)
//   3. Stripe → Developers → Webhooks → Add endpoint → https://<proyecto>.supabase.co/functions/v1/revenue-sync/stripe
//      con los eventos customer.subscription.created / updated / deleted, invoice.payment_failed / paid / voided / marked_uncollectible y charge.failed / charge.succeeded.
// Las tablas y la función rev_apply_mrr están en supabase_revenue.sql; segmento y pagos fallidos en supabase_revenue_v2.sql.

// ── Cálculo de MRR (todo en USD) ────────────────────────────────────────────────────────────────────────
export const COUNTED_STATUSES = ["active", "past_due"]; // sin auto-churn por pago vencido; trialing no suma
export const LIVE_STATUSES = ["active", "past_due", "trialing"];

export type Item = { priceId: string; unitAmount: number; quantity: number; interval: string; intervalCount: number };
export type Discount = { percentOff?: number | null; amountOff?: number | null; endsAt?: string | Date | null } | null;
export type SubDoc = {
  id: string; customerKey: string; source: "stripe" | "manual"; status: string; currency: string;
  items: Item[]; discount: Discount; canceledAt?: string | null; cancelReason?: string | null;
  // Próximo cobro: cuándo vence el período actual (en prueba, cuando termina la prueba) y si se cancela al final. Solo de suscripciones vivas.
  currentPeriodEnd?: string | null; cancelAtPeriodEnd?: boolean;
};
export type PlanInfo = { countsInMrr: boolean };

const MONTHS: Record<string, number> = { day: 1 / 30, week: 12 / 52, month: 1, year: 12 };
export function monthsOf(interval: string, count = 1): number {
  const m = MONTHS[interval];
  if (!m) throw new Error(`Intervalo desconocido: ${interval}`);
  return m * (count || 1);
}
const round2 = (n: number) => Math.round(n * 100) / 100;

export function subscriptionMrr(sub: Pick<SubDoc, "status" | "currency" | "items" | "discount"> & Partial<Pick<SubDoc, "source" | "currentPeriodEnd">>,
  plans: Map<string, PlanInfo>, fx: Map<string, number>, now = new Date()): number {
  if (!COUNTED_STATUSES.includes(sub.status)) return 0;
  // Cobro manual por período (ej. un año pagado por fuera de la suscripción): suma hasta que vence la cobertura. Los manuales sin fecha (mensuales) no vencen.
  if (sub.source === "manual" && sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) <= now) return 0;
  let mrr = 0;
  for (const it of sub.items) {
    const plan = plans.get(it.priceId);
    if (!plan || !plan.countsInMrr) continue; // sin clasificar o no SaaS: no suma
    mrr += (it.unitAmount * it.quantity) / 100 / monthsOf(it.interval, it.intervalCount);
  }
  // Descuento a nivel suscripción (cupón de Stripe o descuento manual)
  const d = sub.discount;
  if (d && (!d.endsAt || new Date(d.endsAt) > now)) {
    if (d.percentOff) mrr *= 1 - d.percentOff / 100;
    if (d.amountOff) {
      // El monto de un cupón es por factura: se lleva a mensual con el intervalo de cobro (todos los ítems de una
      // suscripción de Stripe comparten intervalo). Mejora respecto del módulo de referencia, que restaba el monto entero.
      const first = sub.items[0];
      const perMonth = first ? d.amountOff / 100 / monthsOf(first.interval, first.intervalCount) : 0;
      mrr = Math.max(0, mrr - perMonth);
    }
  }
  const cur = (sub.currency || "usd").toLowerCase();
  if (cur !== "usd") {
    const rate = fx.get(cur);
    if (!rate) throw new Error(`Falta tipo de cambio para ${cur}`);
    mrr *= rate;
  }
  return round2(mrr);
}

// ── Normalización de una suscripción de Stripe ─────────────────────────────────────────────────────────
// Soporta las dos formas de descuento de la API de Stripe: discount.coupon (clásica) y discount.source.coupon (nueva).
export function couponRefOf(sub: any): { coupon: any; end: number | null } | null {
  const list: any[] = Array.isArray(sub.discounts) ? sub.discounts : [];
  const d = list.find((x) => x && typeof x === "object" && (x.coupon || x.source?.coupon)) || (sub.discount && typeof sub.discount === "object" ? sub.discount : null);
  if (!d) return null;
  const coupon = d.coupon || d.source?.coupon;
  return coupon ? { coupon, end: d.end ?? null } : null;
}

// Cuándo vence el período actual. Stripe lo cambió de lugar según la versión de la API: antes estaba en la suscripción y ahora en cada ítem
// (se toma el más próximo). En prueba, el próximo cobro es cuando termina la prueba. Solo para suscripciones vivas: canceladas e impagas no cobran más.
export function periodEndOf(sub: any): string | null {
  if (!LIVE_STATUSES.includes(sub.status)) return null;
  const fromItems = (sub.items?.data || []).map((it: any) => it.current_period_end).filter((n: unknown) => typeof n === "number" && Number.isFinite(n));
  const own = typeof sub.current_period_end === "number" && Number.isFinite(sub.current_period_end) ? sub.current_period_end : (fromItems.length ? Math.min(...fromItems) : null);
  const end = sub.status === "trialing" && typeof sub.trial_end === "number" ? sub.trial_end : own;
  return end ? new Date(end * 1000).toISOString() : null;
}

export function customerKeyOf(sub: any): string {
  return `stripe:${typeof sub.customer === "string" ? sub.customer : sub.customer.id}`;
}

// coupons: cupones ya resueltos por id (cuando Stripe devuelve solo el id)
export function normalizeStripeSub(sub: any, coupons: Map<string, any> = new Map()): SubDoc {
  const ref = couponRefOf(sub);
  const coupon = ref ? (typeof ref.coupon === "string" ? coupons.get(ref.coupon) : ref.coupon) : null;
  return {
    id: `stripe:${sub.id}`,
    customerKey: customerKeyOf(sub),
    source: "stripe",
    status: sub.status,
    currency: sub.currency,
    items: (sub.items?.data || []).map((it: any) => ({
      priceId: it.price.id,
      // Precios medidos o escalonados no tienen unit_amount fijo: no se inventa un número (suma 0 y queda a la vista en Planes)
      unitAmount: it.price.unit_amount ?? (it.price.unit_amount_decimal ? Math.round(Number(it.price.unit_amount_decimal)) : 0),
      quantity: it.quantity || 1,
      interval: it.price.recurring?.interval || "month",
      intervalCount: it.price.recurring?.interval_count || 1,
    })),
    discount: coupon ? {
      percentOff: coupon.percent_off ?? null, amountOff: coupon.amount_off ?? null,
      endsAt: ref!.end ? new Date(ref!.end * 1000).toISOString() : null,
    } : null,
    canceledAt: sub.canceled_at ? new Date(sub.canceled_at * 1000).toISOString() : null,
    cancelReason: sub.cancellation_details?.reason ?? null, // 'payment_failed' = baja involuntaria
    currentPeriodEnd: periodEndOf(sub),
    cancelAtPeriodEnd: LIVE_STATUSES.includes(sub.status) && !!(sub.cancel_at_period_end || sub.cancel_at),
  };
}

// ── Firma del webhook de Stripe (HMAC-SHA256 con WebCrypto) ────────────────────────────────────────────
export async function verifyStripeSignature(payload: string, header: string | null, secret: string,
  nowMs = Date.now(), toleranceSec = 300): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = parts.find((p) => p[0] === "t")?.[1];
  const sigs = parts.filter((p) => p[0] === "v1").map((p) => p[1]);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSec) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`)));
  const expected = Array.from(mac).map((b) => b.toString(16).padStart(2, "0")).join("");
  return sigs.some((s) => s.length === expected.length && timingSafeEqual(s, expected));
}
function timingSafeEqual(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ── Pagos fallidos (facturas) ──────────────────────────────────────────────────────────────────────────
export type FailureStatus = "open" | "recovered" | "void" | "uncollectible";
// kind 'invoice' = factura de Stripe (invoiceId = in_…); 'charge' = cobro directo sin factura (invoiceId guarda el id del cargo, ch_…)
export type FailureKind = "invoice" | "charge";
export type FailureRow = {
  invoiceId: string; kind: FailureKind; customerKey: string; subscriptionId: string | null; amountDue: number; currency: string;
  attemptCount: number; nextAttemptAt: string | null; failureCode: string | null; failureMessage: string | null;
  hostedInvoiceUrl: string | null; status: FailureStatus; firstFailedAt: string; lastFailedAt: string; resolvedAt: string | null;
};
const isoOf = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toISOString() : null);
export function invoiceStatus(inv: any): FailureStatus {
  return inv.status === "paid" ? "recovered" : inv.status === "void" ? "void" : inv.status === "uncollectible" ? "uncollectible" : "open";
}
// El motivo del rechazo viene en payment_intent.last_payment_error (si la factura se leyó con ese campo expandido)
export function failureReason(inv: any): { code: string | null; message: string | null } {
  const e = inv.payment_intent && typeof inv.payment_intent === "object" ? inv.payment_intent.last_payment_error : null;
  if (!e) return { code: null, message: null };
  return { code: e.decline_code || e.code || null, message: e.message || null };
}
export function invoiceCustomerKey(inv: any): string | null {
  const c = typeof inv.customer === "string" ? inv.customer : inv.customer?.id;
  return c ? `stripe:${c}` : null;
}
export function invoiceSubscriptionId(inv: any): string | null {
  const sub = inv.subscription || inv.parent?.subscription_details?.subscription || null; // API clásica / API nueva
  const id = typeof sub === "string" ? sub : sub?.id;
  return id ? `stripe:${id}` : null;
}
// Une lo que acaba de llegar con lo que ya teníamos de esa factura (se conserva la primera falla y el último motivo conocido)
export function mergeFailure(prev: FailureRow | null, inv: any, nowIso: string): FailureRow | null {
  const customerKey = invoiceCustomerKey(inv);
  if (!customerKey || !inv.id) return null;
  const reason = failureReason(inv);
  const status = invoiceStatus(inv);
  return {
    invoiceId: inv.id, kind: "invoice", customerKey,
    subscriptionId: invoiceSubscriptionId(inv) ?? prev?.subscriptionId ?? null,
    amountDue: (inv.amount_remaining ?? inv.amount_due ?? 0) / 100,
    currency: String(inv.currency || prev?.currency || "usd").toLowerCase(),
    attemptCount: Math.max(inv.attempt_count || 0, prev?.attemptCount || 0, 1),
    nextAttemptAt: status === "open" ? isoOf(inv.next_payment_attempt) : null,
    failureCode: reason.code ?? prev?.failureCode ?? null,
    failureMessage: reason.message ?? prev?.failureMessage ?? null,
    hostedInvoiceUrl: inv.hosted_invoice_url ?? prev?.hostedInvoiceUrl ?? null,
    status,
    // La primera falla no puede ser posterior a la creación de la factura (al traer facturas viejas, "ahora" sería mentira)
    firstFailedAt: [prev?.firstFailedAt, isoOf(inv.created)].filter(Boolean).sort()[0] ?? nowIso,
    lastFailedAt: status === "open" ? nowIso : prev?.lastFailedAt ?? nowIso,
    resolvedAt: status === "open" ? null : prev?.resolvedAt ?? nowIso,
  };
}

// Cobro rechazado SIN factura (charge.failed con invoice = null). Si el cargo pertenece a una factura ya lo cubre invoice.payment_failed.
// Cada intento es un cargo distinto (id propio), así que no hay nada que "unir": si ya lo teníamos (evento repetido) se devuelve tal cual.
export function mergeChargeFailure(prev: FailureRow | null, ch: any, nowIso: string): FailureRow | null {
  if (!ch || !ch.id || ch.invoice) return null;
  const cus = typeof ch.customer === "string" ? ch.customer : ch.customer?.id;
  if (!cus) return null;
  if (prev) return prev;
  const at = isoOf(ch.created) ?? nowIso;
  return {
    invoiceId: ch.id, kind: "charge", customerKey: `stripe:${cus}`, subscriptionId: null,
    amountDue: (ch.amount ?? 0) / 100, currency: String(ch.currency || "usd").toLowerCase(),
    attemptCount: 1, nextAttemptAt: null,
    // outcome.reason es el motivo del banco (insufficient_funds, do_not_honor…); failure_code suele ser solo "card_declined"
    failureCode: ch.outcome?.reason || ch.failure_code || null, failureMessage: ch.failure_message || null,
    hostedInvoiceUrl: null, status: "open", firstFailedAt: at, lastFailedAt: at, resolvedAt: null,
  };
}

// ── Interfaces (la base y Stripe se inyectan: así la lógica se prueba sin red) ─────────────────────────
export interface Store {
  loadPlans(): Promise<Map<string, PlanInfo>>;
  loadFx(): Promise<Map<string, number>>;
  knownPlanIds(): Promise<Set<string>>;
  // auto = precio recurrente nuevo: entra como SaaS, suma al MRR y queda "a revisar". Sin auto entra sin clasificar (no suma).
  registerPlan(priceId: string, name: string | null, auto?: boolean): Promise<void>;
  upsertCustomer(c: { key: string; source: "stripe" | "manual"; name?: string | null; email?: string | null; country?: string | null; companyId?: string | null }): Promise<void>;
  upsertSubscription(doc: SubDoc): Promise<void>;
  getSubscription(id: string): Promise<SubDoc | null>;
  listSubscriptions(customerKey: string): Promise<SubDoc[]>;
  liveStripeSubscriptionIds(): Promise<string[]>;
  customerKeys(): Promise<string[]>;
  claimEvent(id: string, type: string): Promise<boolean>;
  finishEvent(id: string, result: unknown): Promise<void>;
  releaseEvent(id: string): Promise<void>;
  applyMrr(key: string, after: number, cause: string, baseline: boolean): Promise<{ customerKey: string; before: number; after: number } | null>;
  countUnclassified(): Promise<number>;
  baselineDone(): Promise<boolean>; // ya se hizo la carga inicial
  audit(row: { subscriptionId: string; before: SubDoc | null; after: SubDoc; userId: string | null }): Promise<void>;
  getFailure(invoiceId: string): Promise<FailureRow | null>;
  saveFailure(row: FailureRow): Promise<void>;
  openFailureIds(): Promise<string[]>; // solo de facturas (los cobros sin factura no se vuelven a consultar en Stripe)
  resolveChargeFailures(customerKey: string, beforeIso: string): Promise<number>; // cobros rechazados abiertos de ese cliente, anteriores a un cobro exitoso → recuperados
  logRun(run: { kind: string; fixes: number; stale: number; unclassified: number; errors: unknown[] }): Promise<void>;
  createManualPlan(name: string, category: string, countsInMrr: boolean): Promise<string>;
  planExists(priceId: string): Promise<boolean>;
}
export interface StripeApi {
  getSubscription(id: string): Promise<any | null>; // null si no existe (404)
  listSubscriptions(status: string): AsyncIterable<any>;
  getCoupon(id: string): Promise<any>;
  getProduct(id: string): Promise<any>;
  getInvoice(id: string): Promise<any | null>; // con el payment_intent expandido para leer el motivo del rechazo
  listOpenInvoices(): AsyncIterable<any>;
  listPaidInvoices?(sinceUnix: number): AsyncIterable<any>; // facturas pagadas creadas desde esa fecha (para los pagos sueltos)
  listCharges?(fromUnix: number, toUnixExclusive: number): AsyncIterable<any>; // cobros de Stripe creados en ese rango (con cliente y factura expandidos)
  getCustomer?(id: string): Promise<any | null>; // opcional: para ponerle nombre y mail a un cliente que solo conocemos por un cobro rechazado
}

type Ctx = { store: Store; stripe: StripeApi; now: () => Date; coupons: Map<string, any>; known: Set<string> | null; autoPlans?: boolean };
const newCtx = (store: Store, stripe: StripeApi, now: () => Date): Ctx => ({ store, stripe, now, coupons: new Map(), known: null });

// Lee una suscripción de Stripe, registra cliente y planes nuevos y la guarda normalizada
export async function saveStripeSubscription(ctx: Ctx, sub: any): Promise<SubDoc> {
  const customer = typeof sub.customer === "object" ? sub.customer : null;
  await ctx.store.upsertCustomer({
    key: customerKeyOf(sub), source: "stripe",
    name: customer?.name ?? undefined, email: customer?.email ?? undefined, country: customer?.address?.country ?? undefined,
  });
  // Planes nuevos: un precio recurrente normal entra como SaaS, SUMA al MRR y queda "a revisar" (así el cliente no pasa por 0 ni se registra un churn falso).
  // Lo que no es un precio fijo recurrente (medido, escalonado) entra SIN CLASIFICAR y no suma. En la carga inicial todo entra sin clasificar.
  if (!ctx.known) ctx.known = await ctx.store.knownPlanIds();
  if (ctx.autoPlans === undefined) ctx.autoPlans = await ctx.store.baselineDone();
  for (const it of sub.items?.data || []) {
    if (ctx.known.has(it.price.id)) continue;
    let name: string | null = typeof it.price.product === "object" ? it.price.product?.name ?? null : null;
    if (!name && typeof it.price.product === "string") { try { name = (await ctx.stripe.getProduct(it.price.product))?.name ?? null; } catch { name = null; } }
    const fijo = !!it.price.recurring && it.price.recurring.usage_type !== "metered" && it.price.unit_amount != null && !it.price.tiers_mode;
    await ctx.store.registerPlan(it.price.id, name || it.price.nickname || null, ctx.autoPlans && fijo);
    ctx.known.add(it.price.id);
  }
  const ref = couponRefOf(sub);
  if (ref && typeof ref.coupon === "string" && !ctx.coupons.has(ref.coupon)) ctx.coupons.set(ref.coupon, await ctx.stripe.getCoupon(ref.coupon));
  const doc = normalizeStripeSub(sub, ctx.coupons);
  await ctx.store.upsertSubscription(doc);
  return doc;
}

// Registra (o actualiza) una factura con pago fallido. Si Stripe no devuelve la factura se usa la del evento.
export async function saveInvoiceFailure(ctx: Ctx, evInvoice: any, { refetch = true } = {}): Promise<FailureRow | null> {
  let inv = evInvoice;
  if (refetch) { try { inv = (await ctx.stripe.getInvoice(evInvoice.id)) || evInvoice; } catch { inv = evInvoice; } }
  const key = invoiceCustomerKey(inv);
  if (!key) return null;
  await ctx.store.upsertCustomer({ key, source: "stripe", name: inv.customer_name || undefined, email: inv.customer_email || undefined });
  const row = mergeFailure(await ctx.store.getFailure(inv.id), inv, ctx.now().toISOString());
  if (row) await ctx.store.saveFailure(row);
  return row;
}
// Registra un cobro rechazado sin factura. El cliente puede no existir todavía en Métricas (nunca llegó a tener suscripción): se crea con lo que se sepa de él.
export async function saveChargeFailure(ctx: Ctx, ch: any): Promise<FailureRow | null> {
  const cus = typeof ch.customer === "string" ? ch.customer : ch.customer?.id;
  const key = cus ? `stripe:${cus}` : null;
  if (!key || ch.invoice) return null;
  let name: string | undefined = ch.billing_details?.name || undefined, email: string | undefined = ch.billing_details?.email || ch.receipt_email || undefined;
  if (!name || !email) {
    try { const c = ctx.stripe.getCustomer ? await ctx.stripe.getCustomer(cus) : null; name = name || c?.name || undefined; email = email || c?.email || undefined; } catch { /* sin nombre: se ve el id del cliente */ }
  }
  await ctx.store.upsertCustomer({ key, source: "stripe", name, email });
  const row = mergeChargeFailure(await ctx.store.getFailure(ch.id), ch, ctx.now().toISOString());
  if (row) await ctx.store.saveFailure(row);
  return row;
}
// Un cobro exitoso del cliente cierra los rechazos sin factura anteriores a él (ya pudo pagar).
export async function recoverChargeFailures(ctx: Ctx, ch: any): Promise<number> {
  const cus = typeof ch.customer === "string" ? ch.customer : ch.customer?.id;
  if (!cus) return 0;
  return ctx.store.resolveChargeFailures(`stripe:${cus}`, isoOf(ch.created) ?? ctx.now().toISOString());
}
// Factura pagada / anulada / incobrable: solo se actualiza si antes había fallado (si no, no es de nuestro interés)
export async function resolveInvoiceFailure(ctx: Ctx, evInvoice: any): Promise<FailureRow | null> {
  const prev = await ctx.store.getFailure(evInvoice.id);
  if (!prev) return null;
  let inv = evInvoice;
  try { inv = (await ctx.stripe.getInvoice(evInvoice.id)) || evInvoice; } catch { inv = evInvoice; }
  const status = invoiceStatus(inv);
  const row: FailureRow = { ...prev, status, nextAttemptAt: status === "open" ? prev.nextAttemptAt : null, resolvedAt: status === "open" ? null : ctx.now().toISOString() };
  await ctx.store.saveFailure(row);
  return row;
}

export async function recomputeCustomer(ctx: Ctx, key: string, opts: { cause?: string; baseline?: boolean; plans?: Map<string, PlanInfo>; fx?: Map<string, number> } = {}) {
  const plans = opts.plans || await ctx.store.loadPlans();
  const fx = opts.fx || await ctx.store.loadFx();
  const subs = await ctx.store.listSubscriptions(key);
  const now = ctx.now();
  const after = round2(subs.reduce((s, x) => s + subscriptionMrr(x, plans, fx, now), 0));
  return ctx.store.applyMrr(key, after, opts.cause || "sync", !!opts.baseline);
}

async function recomputeAll(ctx: Ctx, cause: string, baseline: boolean) {
  const plans = await ctx.store.loadPlans(), fx = await ctx.store.loadFx();
  const fixes: unknown[] = [], errors: { customerKey: string; error: string }[] = [];
  for (const key of await ctx.store.customerKeys()) {
    // Un cliente con problema (ej. falta el tipo de cambio) no frena al resto
    try { const r = await recomputeCustomer(ctx, key, { cause, baseline, plans, fx }); if (r) fixes.push(r); }
    catch (e) { errors.push({ customerKey: key, error: String((e as Error).message || e) }); }
  }
  return { fixes, errors, unclassified: await ctx.store.countUnclassified() };
}

// Trae las suscripciones de Stripe a la base (clientes, planes nuevos sin clasificar y suscripciones). NO recalcula MRR.
export async function pullFromStripe(ctx: Ctx) {
  const seen = new Set<string>();
  for (const status of ["active", "past_due", "trialing"]) {
    for await (const sub of ctx.stripe.listSubscriptions(status)) {
      const doc = await saveStripeSubscription(ctx, sub);
      seen.add(doc.id);
    }
  }
  // Suscripciones que teníamos vivas y ya no aparecen: se perdió el webhook de baja
  let staleCount = 0;
  for (const id of await ctx.store.liveStripeSubscriptionIds()) {
    if (seen.has(id)) continue;
    staleCount++;
    const sub = await ctx.stripe.getSubscription(id.replace(/^stripe:/, ""));
    if (sub) { await saveStripeSubscription(ctx, sub); continue; }
    const prev = await ctx.store.getSubscription(id); // Stripe ya no la tiene: se da por cancelada
    if (prev) await ctx.store.upsertSubscription({ ...prev, status: "canceled", canceledAt: ctx.now().toISOString(), currentPeriodEnd: null, cancelAtPeriodEnd: false });
  }
  // Facturas abiertas con intentos de cobro fallidos; y las que teníamos abiertas y ya no lo están (se pagaron o se anularon)
  const openSeen = new Set<string>();
  const batch: any[] = [];
  const flush = async () => { await Promise.all(batch.splice(0).map((inv) => saveInvoiceFailure(ctx, inv, { refetch: false }))); };
  for await (const inv of ctx.stripe.listOpenInvoices()) {
    if (!(inv.attempt_count > 0)) continue; // todavía no se intentó cobrar: no es un fallo
    openSeen.add(inv.id);
    batch.push(inv);
    if (batch.length >= 8) await flush(); // de a 8 en paralelo: con cientos de facturas, una por una tardaría minutos
  }
  await flush();
  const gone = (await ctx.store.openFailureIds()).filter((id) => !openSeen.has(id));
  for (let i = 0; i < gone.length; i += 8) await Promise.all(gone.slice(i, i + 8).map((id) => resolveInvoiceFailure(ctx, { id })));
  return { subscriptions: seen.size, staleCount, unclassified: await ctx.store.countUnclassified(), openFailures: openSeen.size };
}

// Pagos sueltos: facturas pagadas que NO pertenecen a una suscripción (factura manual, link de pago). Métricas vive de las suscripciones, así que
// estos cobros no aparecen solos: se listan para que alguien los cargue como cobro por período. Solo lee de Stripe.
export type OneOffPayment = {
  invoiceId: string; number: string | null; customerId: string | null; customerKey: string | null; name: string | null; email: string | null;
  amount: number; currency: string; paidAt: string; description: string | null; url: string | null;
};
export async function listOneOffPayments(ctx: Ctx, days = 90): Promise<OneOffPayment[]> {
  const d = Math.min(365, Math.max(7, Math.floor(Number(days)) || 90));
  const since = Math.floor(ctx.now().getTime() / 1000) - d * 86400;
  const out: OneOffPayment[] = [];
  if (!ctx.stripe.listPaidInvoices) return out;
  for await (const inv of ctx.stripe.listPaidInvoices(since)) {
    if (invoiceSubscriptionId(inv)) continue; // el cobro de una suscripción ya lo trae el webhook
    const amount = Number(inv.amount_paid) || 0;
    if (!(amount > 0)) continue;
    const paidTs = inv.status_transitions?.paid_at || inv.created;
    const customerId = typeof inv.customer === "string" ? inv.customer : inv.customer?.id || null;
    const line = inv.lines?.data?.[0];
    out.push({
      invoiceId: inv.id, number: inv.number || null, customerId, customerKey: customerId ? `stripe:${customerId}` : null,
      name: inv.customer_name || null, email: inv.customer_email || null,
      amount: amount / 100, currency: String(inv.currency || "usd").toLowerCase(),
      paidAt: todayBA(new Date(paidTs * 1000)), description: (line?.description || inv.description || null), url: inv.hosted_invoice_url || null,
    });
  }
  return out.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
}

// Cobros exitosos de Stripe en un período, tal cual entraron: lo que Métricas no guarda (solo guarda suscripciones y fallos). Se lee en vivo, no se guarda nada.
// kind: 'suscripcion' (factura de una suscripción) · 'factura' (factura manual o link de pago, sin suscripción) · 'directo' (cobro sin factura, ej. alta de plan desde el backoffice).
export type PaymentRow = {
  chargeId: string; paidAt: string; paidTs: string; customerId: string | null; customerKey: string | null; name: string | null; email: string | null;
  amount: number; refunded: number; currency: string; kind: "suscripcion" | "factura" | "directo";
  invoiceId: string | null; subscriptionId: string | null; description: string | null; receiptUrl: string | null; disputed: boolean;
};
export const PAYMENTS_MAX_DAYS = 400, PAYMENTS_MAX_ROWS = 3000;
const addDaysISO = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
export async function listPayments(ctx: Ctx, from: string, to: string): Promise<{ payments: PaymentRow[]; truncated: boolean }> {
  if (!DAY_RE.test(String(from)) || !DAY_RE.test(String(to)) || Number.isNaN(Date.parse(from + "T00:00:00Z")) || Number.isNaN(Date.parse(to + "T00:00:00Z")) || from > to
    || Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z") > PAYMENTS_MAX_DAYS * 86400000) throw new Error("fechas_invalidas");
  const out: PaymentRow[] = [];
  let truncated = false;
  if (!ctx.stripe.listCharges) return { payments: out, truncated };
  // Buenos Aires es UTC-3: el día "from" empieza a las 03:00 UTC y el día "to" termina cuando empieza el siguiente
  const lo = Date.parse(from + "T03:00:00Z") / 1000, hi = Date.parse(addDaysISO(to, 1) + "T03:00:00Z") / 1000;
  for await (const ch of ctx.stripe.listCharges(lo, hi)) {
    if (ch.status !== "succeeded" || ch.paid === false) continue;
    if (out.length >= PAYMENTS_MAX_ROWS) { truncated = true; break; }
    const cus = typeof ch.customer === "string" ? ch.customer : ch.customer?.id || null;
    const cust = typeof ch.customer === "object" && ch.customer ? ch.customer : null;
    const inv = ch.invoice && typeof ch.invoice === "object" ? ch.invoice : null;
    const invoiceId = typeof ch.invoice === "string" ? ch.invoice : inv?.id || null;
    const subId = inv ? invoiceSubscriptionId(inv) : null;
    // Las versiones nuevas de la API de Stripe ya no traen `invoice` en el cobro (el campo falta, no es null). En ese caso se deduce del recibo
    // (los de facturas son /receipts/invoices/…) y de la descripción ("Subscription update/creation…" = suscripción).
    const sinCampo = ch.invoice === undefined;
    const porRecibo = sinCampo && /\/receipts\/invoices\//.test(String(ch.receipt_url || ""));
    const kind: PaymentRow["kind"] = invoiceId ? (subId ? "suscripcion" : "factura") : porRecibo ? (/^subscription/i.test(String(ch.description || "")) ? "suscripcion" : "factura") : "directo";
    out.push({
      chargeId: ch.id, paidAt: todayBA(new Date(ch.created * 1000)), paidTs: new Date(ch.created * 1000).toISOString(),
      customerId: cus, customerKey: cus ? `stripe:${cus}` : null,
      name: cust?.name || ch.billing_details?.name || inv?.customer_name || null, email: cust?.email || ch.billing_details?.email || ch.receipt_email || inv?.customer_email || null,
      amount: (Number(ch.amount_captured ?? ch.amount) || 0) / 100, refunded: (Number(ch.amount_refunded) || 0) / 100, currency: String(ch.currency || "usd").toLowerCase(),
      kind, invoiceId, subscriptionId: subId,
      description: ch.description || inv?.lines?.data?.[0]?.description || null, receiptUrl: ch.receipt_url || null, disputed: !!ch.disputed,
    });
  }
  return { payments: out.sort((a, b) => b.paidTs.localeCompare(a.paidTs)), truncated };
}

// Chequeo nocturno (baseline = false) y carga inicial (baseline = true).
// ORDEN DE PUESTA EN MARCHA: 1) pullFromStripe (ruta /pull)  2) clasificar planes y cargar tipos de cambio
// 3) carga inicial. Si se hiciera la carga inicial con planes sin clasificar, todo valdría 0 y, al clasificar,
// toda la base aparecería como "nuevos": por eso se rehúsa (salvo force).
export async function reconcile(ctx: Ctx, { baseline = false, force = false } = {}) {
  const done = await ctx.store.baselineDone();
  if (baseline && done) throw new Error("baseline_ya_hecho"); // la carga inicial es de una sola vez
  const pulled = await pullFromStripe(ctx);
  if (baseline && !force && pulled.unclassified > 0) throw new Error("planes_sin_clasificar");
  // Hasta la carga inicial NO se registran movimientos (saldría toda la base como "nuevos"): solo se trae la data
  if (!baseline && !done) return { pulledOnly: true, ...pulled, fixes: [], errors: [] };
  const r = await recomputeAll(ctx, baseline ? "carga_inicial" : "reconciliacion", baseline);
  await ctx.store.logRun({ kind: baseline ? "baseline" : "reconcile", fixes: r.fixes.length, stale: pulled.staleCount, unclassified: r.unclassified, errors: r.errors });
  return { ...r, staleCount: pulled.staleCount };
}

// ── Carga manual ───────────────────────────────────────────────────────────────────────────────────────
export type ManualInput = {
  customerKey?: string; customerName?: string; email?: string; companyId?: string;
  planPriceId?: string; newPlan?: { name: string; category: string; countsInMrr?: boolean };
  amount: number; currency?: string; interval?: string; status?: string;
  discount?: { percentOff?: number; amountOff?: number; endsAt?: string } | null;
  subscriptionId?: string;
  // Cobro por período: lo que el cliente pagó (con descuentos) y cuántos meses cubre. MRR = amount / months. Vence solo (ver subscriptionMrr).
  months?: number; paidAt?: string; replaceSubscriptionId?: string;
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// "2026-11-27" + 12 meses → "2027-11-27". Si el día no existe en el mes de destino queda el último (31/08 + 6 meses = 28/02).
export function addMonthsISO(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
// "Hoy" en Argentina: el equipo carga los cobros con esa fecha aunque el servidor esté en otra zona.
export const todayBA = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export async function saveManualSubscription(ctx: Ctx, data: ManualInput, userId: string | null, newId: () => string = () => crypto.randomUUID()) {
  if (!Number.isFinite(data.amount) || data.amount < 0) throw new Error("monto_invalido");
  const byPeriod = data.months !== undefined && data.months !== null;
  const interval = data.interval || "month";
  if (!["month", "year"].includes(interval)) throw new Error("intervalo_invalido");
  const status = data.status || "active";
  if (!["active", "canceled"].includes(status)) throw new Error("estado_invalido");
  if (!data.customerKey && !String(data.customerName || "").trim()) throw new Error("cliente_requerido");
  if (data.customerKey && !/^(manual|stripe):/.test(data.customerKey)) throw new Error("cliente_invalido");

  // Cobro por período: meses cubiertos y fecha de pago (hoy por defecto; no puede ser futura ni estar ya vencida)
  let months = 1, periodEnd: string | null = null;
  if (byPeriod) {
    months = Number(data.months);
    if (!Number.isInteger(months) || months < 1 || months > 36) throw new Error("meses_invalidos");
    if (!(data.amount > 0)) throw new Error("monto_invalido");
    const today = todayBA(ctx.now());
    const paidAt = data.paidAt || today;
    if (!DAY_RE.test(paidAt) || Number.isNaN(Date.parse(paidAt + "T00:00:00Z")) || paidAt > today) throw new Error("fecha_invalida");
    const end = addMonthsISO(paidAt, months);
    if (end <= today && status !== "canceled") throw new Error("cobro_vencido"); // dar de baja un cobro ya vencido sí se puede
    periodEnd = `${end}T03:00:00.000Z`; // medianoche de Buenos Aires: el día de vencimiento ya no cuenta
  }

  let priceId = data.planPriceId;
  if (!priceId && data.newPlan?.name) priceId = await ctx.store.createManualPlan(data.newPlan.name, data.newPlan.category || "saas", data.newPlan.countsInMrr ?? true);
  if (!priceId || !(await ctx.store.planExists(priceId))) throw new Error("plan_inexistente");

  const customerKey = data.customerKey || `manual:${newId()}`;
  // Un cobro nuevo puede REEMPLAZAR al cobro manual anterior del mismo cliente (renovación): se da de baja ese para no sumar dos veces
  let replaced: SubDoc | null = null;
  if (byPeriod && data.replaceSubscriptionId) {
    replaced = await ctx.store.getSubscription(data.replaceSubscriptionId);
    if (!replaced || replaced.source !== "manual" || !replaced.id.startsWith("manual:") || replaced.customerKey !== customerKey) throw new Error("reemplazo_invalido");
  }
  await ctx.store.upsertCustomer({ key: customerKey, source: customerKey.startsWith("stripe:") ? "stripe" : "manual",
    name: data.customerName?.trim() || undefined, email: data.email || undefined, companyId: data.companyId || undefined });

  const id = data.subscriptionId || `manual:${newId()}`;
  if (!id.startsWith("manual:")) throw new Error("suscripcion_invalida"); // las de Stripe no se editan a mano
  const prev = await ctx.store.getSubscription(id);
  const doc: SubDoc = {
    id, customerKey, source: "manual", status, currency: (data.currency || "usd").toLowerCase(),
    items: [{ priceId, unitAmount: Math.round(data.amount * 100), quantity: 1, interval: byPeriod ? "month" : interval, intervalCount: byPeriod ? months : 1 }],
    discount: data.discount || null, canceledAt: status === "canceled" ? ctx.now().toISOString() : null,
    currentPeriodEnd: byPeriod && status === "active" ? periodEnd : null,
  };
  await ctx.store.upsertSubscription(doc);
  await ctx.store.audit({ subscriptionId: id, before: prev, after: doc, userId });
  if (replaced && replaced.status !== "canceled" && replaced.id !== id) {
    const closed: SubDoc = { ...replaced, status: "canceled", canceledAt: ctx.now().toISOString(), cancelReason: "reemplazado", currentPeriodEnd: null };
    await ctx.store.upsertSubscription(closed);
    await ctx.store.audit({ subscriptionId: replaced.id, before: replaced, after: closed, userId });
  }
  // Antes de la carga inicial se guarda pero no se registra movimiento (la carga inicial lo va a incluir como base)
  const cause = byPeriod ? "manual_cobro" : prev ? "manual_edicion" : "manual_alta";
  const result = (await ctx.store.baselineDone()) ? await recomputeCustomer(ctx, customerKey, { cause }) : null;
  return { customerKey, subscriptionId: id, result };
}

// ── HTTP ───────────────────────────────────────────────────────────────────────────────────────────────
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-revenue-cron-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...CORS } });
export function userIdOf(req: Request): string | null {
  try { const t = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").split(".")[1]; return JSON.parse(atob(t.replace(/-/g, "+").replace(/_/g, "/"))).sub || null; } catch { return null; }
}
const SUB_EVENTS = ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"];
const INVOICE_EVENTS = ["invoice.payment_failed", "invoice.paid", "invoice.voided", "invoice.marked_uncollectible"];
const CHARGE_EVENTS = ["charge.failed", "charge.succeeded"];
const HANDLED = [...SUB_EVENTS, ...INVOICE_EVENTS, ...CHARGE_EVENTS];
const MAX_BODY = 1_000_000;

export type Deps = {
  store: Store; stripe: StripeApi;
  webhookSecret?: string; cronSecret?: string;
  isAdmin: (req: Request) => Promise<boolean>;
  now?: () => Date;
};

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const route = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop();
  const now = deps.now || (() => new Date());
  const ctx = newCtx(deps.store, deps.stripe, now);
  const raw = await req.text();
  if (raw.length > MAX_BODY) return reply({ error: "too_large" }, 413);

  // ── Webhook de Stripe
  if (route === "stripe") {
    if (!deps.webhookSecret) return reply({ error: "no_webhook_secret" }, 500);
    if (!(await verifyStripeSignature(raw, req.headers.get("stripe-signature"), deps.webhookSecret, now().getTime()))) return reply({ error: "firma_invalida" }, 400);
    let event: any;
    try { event = JSON.parse(raw); } catch { return reply({ error: "bad_request" }, 400); }
    if (!HANDLED.includes(event.type)) return reply({ ignored: true });
    // Idempotencia: Stripe puede mandar el mismo evento más de una vez
    if (!(await deps.store.claimEvent(event.id, event.type))) return reply({ duplicate: true });
    try {
      if (INVOICE_EVENTS.includes(event.type)) {
        // Pagos fallidos: no dependen de la carga inicial del MRR
        const inv = event.data.object;
        const row = event.type === "invoice.payment_failed" ? await saveInvoiceFailure(ctx, inv) : await resolveInvoiceFailure(ctx, inv);
        const result = row ? { invoiceId: row.invoiceId, status: row.status, attempts: row.attemptCount } : { skipped: "sin_fallo_previo" };
        await deps.store.finishEvent(event.id, result);
        return reply({ ok: true });
      }
      if (CHARGE_EVENTS.includes(event.type)) {
        const ch = event.data.object;
        let result: unknown;
        if (event.type === "charge.failed") {
          const row = await saveChargeFailure(ctx, ch);
          result = row ? { chargeId: row.invoiceId, status: row.status } : { skipped: ch.invoice ? "tiene_factura" : "sin_cliente" };
        } else {
          result = { recovered: await recoverChargeFailures(ctx, ch) };
        }
        await deps.store.finishEvent(event.id, result);
        return reply({ ok: true });
      }
      // Se relee la suscripción desde Stripe: los eventos pueden llegar desordenados
      const sub = await deps.stripe.getSubscription(event.data.object.id);
      let result: unknown = null;
      if (sub) {
        const doc = await saveStripeSubscription(ctx, sub);
        result = (await deps.store.baselineDone()) ? await recomputeCustomer(ctx, doc.customerKey, { cause: event.type }) : { skipped: "sin_carga_inicial" };
      } else {
        const prev = await deps.store.getSubscription(`stripe:${event.data.object.id}`);
        if (prev) { await deps.store.upsertSubscription({ ...prev, status: "canceled", canceledAt: now().toISOString(), currentPeriodEnd: null, cancelAtPeriodEnd: false }); result = (await deps.store.baselineDone()) ? await recomputeCustomer(ctx, prev.customerKey, { cause: event.type }) : { skipped: "sin_carga_inicial" }; }
      }
      await deps.store.finishEvent(event.id, result);
      return reply({ ok: true });
    } catch (e) {
      await deps.store.releaseEvent(event.id).catch(() => {}); // para que el reintento de Stripe lo vuelva a procesar
      console.error("Error procesando webhook", event.id, e);
      return reply({ error: "error" }, 500);
    }
  }

  // ── Resto de las rutas: cron (secret) o admin logueado
  const cronHeader = req.headers.get("x-revenue-cron-secret") || "";
  const cronOk = !!deps.cronSecret && cronHeader.length === deps.cronSecret.length && timingSafeEqual(cronHeader, deps.cronSecret);
  const adminOk = cronOk ? false : await deps.isAdmin(req);
  if (!cronOk && !adminOk) return reply({ error: "forbidden" }, 403);
  let body: any = {};
  if (raw.trim()) { try { body = JSON.parse(raw); } catch { return reply({ error: "bad_request" }, 400); } }

  try {
    if (route === "reconcile") {
      const baseline = body.baseline === true;
      return reply(await reconcile(ctx, { baseline, force: body.force === true }));
    }
    if (route === "pull") return reply(await pullFromStripe(ctx));
    if (route === "recompute") {
      if (!(await deps.store.baselineDone())) return reply({ error: "sin_carga_inicial" }, 409);
      const r = await recomputeAll(ctx, "recalculo", false);
      await ctx.store.logRun({ kind: "recompute", fixes: r.fixes.length, stale: 0, unclassified: r.unclassified, errors: r.errors });
      return reply(r);
    }
    if (route === "oneoff") {
      if (!adminOk) return reply({ error: "forbidden" }, 403);
      return reply({ invoices: await listOneOffPayments(ctx, body.days) });
    }
    if (route === "payments") {
      if (!adminOk) return reply({ error: "forbidden" }, 403);
      return reply(await listPayments(ctx, body.from, body.to));
    }
    if (route === "manual") {
      if (!adminOk) return reply({ error: "forbidden" }, 403); // la carga manual necesita saber QUIÉN la hizo
      return reply(await saveManualSubscription(ctx, body, userIdOf(req)));
    }
  } catch (e) {
    const msg = String((e as Error).message || e);
    const known = /^(monto_invalido|intervalo_invalido|estado_invalido|cliente_requerido|cliente_invalido|plan_inexistente|suscripcion_invalida|meses_invalidos|fecha_invalida|cobro_vencido|reemplazo_invalido|fechas_invalidas|planes_sin_clasificar|baseline_ya_hecho)$/.test(msg);
    if (!known) console.error("revenue-sync", route, e);
    return reply({ error: known ? msg : "error", detail: known ? undefined : msg }, /^(planes_sin_clasificar|baseline_ya_hecho)$/.test(msg) ? 409 : known ? 400 : 500);
  }
  return reply({ error: "not_found" }, 404);
}

// ── Implementaciones reales (solo corren dentro de Supabase; en los tests no existe Deno) ───────────────
// Versión de la API con la que se leen los cobros: todavía trae `invoice` en cada cobro (las nuevas lo sacaron) y `subscription` en cada factura.
const CHARGES_API_VERSION = "2024-06-20";
export function makeStripeApi(apiKey: string, fetchFn: typeof fetch = fetch): StripeApi {
  const get = async (path: string, params: Record<string, string | string[]> = {}, version?: string) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) (Array.isArray(v) ? v : [v]).forEach((x) => q.append(Array.isArray(v) ? `${k}[]` : k, x));
    const res = await fetchFn(`https://api.stripe.com/v1/${path}?${q}`, { headers: { Authorization: `Bearer ${apiKey}`, ...(version ? { "Stripe-Version": version } : {}) } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Stripe ${res.status} en ${path}`);
    return res.json();
  };
  return {
    getSubscription: (id) => get(`subscriptions/${id}`, { expand: ["customer", "discounts"] }),
    async *listSubscriptions(status) {
      let after: string | undefined;
      for (;;) {
        const page = await get("subscriptions", { status, limit: "100", expand: ["data.customer", "data.discounts"], ...(after ? { starting_after: after } : {}) });
        for (const s of page.data) yield s;
        if (!page.has_more || !page.data.length) return;
        after = page.data[page.data.length - 1].id;
      }
    },
    getCoupon: (id) => get(`coupons/${id}`),
    getProduct: (id) => get(`products/${id}`),
    getInvoice: (id) => get(`invoices/${id}`, { expand: ["payment_intent"] }),
    getCustomer: (id) => get(`customers/${id}`),
    async *listPaidInvoices(sinceUnix) {
      let after: string | undefined;
      for (;;) {
        const page = await get("invoices", { status: "paid", limit: "100", "created[gte]": String(sinceUnix), ...(after ? { starting_after: after } : {}) });
        for (const i of page.data) yield i;
        if (!page.has_more || !page.data.length) return;
        after = page.data[page.data.length - 1].id;
      }
    },
    async *listCharges(fromUnix, toUnix) {
      let after: string | undefined;
      for (;;) {
        const page = await get("charges", { limit: "100", "created[gte]": String(fromUnix), "created[lt]": String(toUnix), expand: ["data.customer", "data.invoice"], ...(after ? { starting_after: after } : {}) }, CHARGES_API_VERSION);
        for (const c of page.data) yield c;
        if (!page.has_more || !page.data.length) return;
        after = page.data[page.data.length - 1].id;
      }
    },
    async *listOpenInvoices() {
      let after: string | undefined;
      for (;;) {
        const page = await get("invoices", { status: "open", limit: "100", expand: ["data.payment_intent"], ...(after ? { starting_after: after } : {}) });
        for (const i of page.data) yield i;
        if (!page.has_more || !page.data.length) return;
        after = page.data[page.data.length - 1].id;
      }
    },
  };
}

export function makeStore(sb: any): Store {
  const check = (r: { error: any; data?: any }) => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };
  const fetchAll = async (build: (from: number, to: number) => any) => {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) { const rows = check(await build(from, from + 999)) || []; out.push(...rows); if (rows.length < 1000) return out; }
  };
  const toDoc = (r: any): SubDoc => ({ id: r.id, customerKey: r.customer_key, source: r.source, status: r.status, currency: r.currency, items: r.items, discount: r.discount, canceledAt: r.canceled_at, cancelReason: r.cancel_reason, currentPeriodEnd: r.current_period_end ?? null, cancelAtPeriodEnd: !!r.cancel_at_period_end });
  const toRow = (d: SubDoc) => ({ id: d.id, customer_key: d.customerKey, source: d.source, status: d.status, currency: d.currency, items: d.items, discount: d.discount, canceled_at: d.canceledAt || null, cancel_reason: d.cancelReason ?? null, current_period_end: d.currentPeriodEnd ?? null, cancel_at_period_end: !!d.cancelAtPeriodEnd, updated_at: new Date().toISOString() });
  return {
    async loadPlans() { return new Map((await fetchAll((a, b) => sb.from("rev_plans").select("price_id,counts_in_mrr").order("price_id").range(a, b))).map((p: any) => [p.price_id, { countsInMrr: p.counts_in_mrr }])); },
    async loadFx() { return new Map((check(await sb.from("rev_fx_rates").select("currency,rate")) || []).map((r: any) => [String(r.currency).toLowerCase(), Number(r.rate)])); },
    async knownPlanIds() { return new Set((await fetchAll((a, b) => sb.from("rev_plans").select("price_id").order("price_id").range(a, b))).map((p: any) => p.price_id)); },
    async registerPlan(priceId, name, auto) { check(await sb.from("rev_plans").upsert(auto ? { price_id: priceId, name, category: "saas", counts_in_mrr: true, por_revisar: true } : { price_id: priceId, name }, { onConflict: "price_id", ignoreDuplicates: true })); },
    async upsertCustomer(c) {
      const row: Record<string, unknown> = { key: c.key, source: c.source };
      if (c.name) row.name = c.name; if (c.email) row.email = c.email; if (c.country) row.country = c.country; if (c.companyId) row.company_id = c.companyId;
      check(await sb.from("rev_customers").upsert(row, { onConflict: "key" })); // solo pisa las columnas que mandamos
    },
    async upsertSubscription(doc) { check(await sb.from("rev_subscriptions").upsert(toRow(doc), { onConflict: "id" })); },
    async getSubscription(id) { const r = check(await sb.from("rev_subscriptions").select("*").eq("id", id).maybeSingle()); return r ? toDoc(r) : null; },
    async listSubscriptions(key) { return (check(await sb.from("rev_subscriptions").select("*").eq("customer_key", key)) || []).map(toDoc); },
    async liveStripeSubscriptionIds() { return (await fetchAll((a, b) => sb.from("rev_subscriptions").select("id").eq("source", "stripe").in("status", LIVE_STATUSES).order("id").range(a, b))).map((r: any) => r.id); },
    async customerKeys() { return [...new Set((await fetchAll((a, b) => sb.from("rev_subscriptions").select("customer_key").order("id").range(a, b))).map((r: any) => r.customer_key))] as string[]; },
    async claimEvent(id, type) { const { error } = await sb.from("rev_stripe_events").insert({ id, type }); if (error) { if (error.code === "23505") return false; throw new Error(error.message); } return true; },
    async finishEvent(id, result) { check(await sb.from("rev_stripe_events").update({ processed_at: new Date().toISOString(), result }).eq("id", id)); },
    async releaseEvent(id) { check(await sb.from("rev_stripe_events").delete().eq("id", id)); },
    async applyMrr(key, after, cause, baseline) { return check(await sb.rpc("rev_apply_mrr", { p_key: key, p_after: after, p_cause: cause, p_baseline: baseline })) ?? null; },
    async countUnclassified() { const r = await sb.from("rev_plans").select("price_id", { count: "exact", head: true }).eq("category", "sin_clasificar"); check(r); return r.count || 0; },
    async baselineDone() { const r = check(await sb.from("rev_sync_runs").select("id").eq("kind", "baseline").limit(1)); return (r || []).length > 0; },
    async audit(a) { check(await sb.from("rev_manual_audit").insert({ subscription_id: a.subscriptionId, before: a.before, after: a.after, user_id: a.userId })); },
    async getFailure(id) {
      const r = check(await sb.from("rev_payment_failures").select("*").eq("invoice_id", id).maybeSingle());
      return r ? { invoiceId: r.invoice_id, kind: r.kind === "charge" ? "charge" : "invoice", customerKey: r.customer_key, subscriptionId: r.subscription_id, amountDue: Number(r.amount_due), currency: r.currency, attemptCount: r.attempt_count, nextAttemptAt: r.next_attempt_at, failureCode: r.failure_code, failureMessage: r.failure_message, hostedInvoiceUrl: r.hosted_invoice_url, status: r.status, firstFailedAt: r.first_failed_at, lastFailedAt: r.last_failed_at, resolvedAt: r.resolved_at } : null;
    },
    async saveFailure(f) {
      check(await sb.from("rev_payment_failures").upsert({ invoice_id: f.invoiceId, kind: f.kind, customer_key: f.customerKey, subscription_id: f.subscriptionId, amount_due: f.amountDue, currency: f.currency, attempt_count: f.attemptCount, next_attempt_at: f.nextAttemptAt, failure_code: f.failureCode, failure_message: f.failureMessage, hosted_invoice_url: f.hostedInvoiceUrl, status: f.status, first_failed_at: f.firstFailedAt, last_failed_at: f.lastFailedAt, resolved_at: f.resolvedAt, updated_at: new Date().toISOString() }, { onConflict: "invoice_id" }));
    },
    async openFailureIds() { return (await fetchAll((a, b) => sb.from("rev_payment_failures").select("invoice_id").eq("status", "open").eq("kind", "invoice").order("invoice_id").range(a, b))).map((r: any) => r.invoice_id); },
    async resolveChargeFailures(customerKey, beforeIso) {
      const nowIso = new Date().toISOString();
      const rows = check(await sb.from("rev_payment_failures").update({ status: "recovered", resolved_at: nowIso, updated_at: nowIso }).eq("customer_key", customerKey).eq("kind", "charge").eq("status", "open").lt("last_failed_at", beforeIso).select("invoice_id"));
      return (rows || []).length;
    },
    async logRun(r) { check(await sb.from("rev_sync_runs").insert({ kind: r.kind, fixes: r.fixes, stale: r.stale, unclassified: r.unclassified, errors: r.errors })); },
    async createManualPlan(name, category, countsInMrr) {
      const price_id = `manual:${crypto.randomUUID()}`;
      check(await sb.from("rev_plans").insert({ price_id, name, category, counts_in_mrr: countsInMrr }));
      return price_id;
    },
    async planExists(priceId) { return !!check(await sb.from("rev_plans").select("price_id").eq("price_id", priceId).maybeSingle()); },
  };
}

declare const Deno: any;
if (typeof Deno !== "undefined" && Deno.serve) {
  Deno.serve(async (req: Request) => {
    const { createClient } = await import("npm:@supabase/supabase-js@2");
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    return handle(req, {
      store: makeStore(admin),
      stripe: makeStripeApi(Deno.env.get("STRIPE_API_KEY") || ""),
      webhookSecret: Deno.env.get("STRIPE_WEBHOOK_SECRET"),
      cronSecret: Deno.env.get("REVENUE_CRON_SECRET"),
      isAdmin: async (r: Request) => {
        const auth = r.headers.get("authorization");
        if (!auth) return false;
        const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
        const { data, error } = await sb.rpc("is_admin");
        return !error && data === true;
      },
    });
  });
}
