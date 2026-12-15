import { describe, it, expect } from "vitest";
import { subscriptionMrr, normalizeStripeSub, periodEndOf, verifyStripeSignature, handle, monthsOf, saveManualSubscription, reconcile, listOneOffPayments, listPayments, mergeFailure, mergeChargeFailure, invoiceSubscriptionId, addMonthsISO, todayBA } from "./index.ts";

// ── Base y Stripe en memoria ───────────────────────────────────────────────────────────────────────────
function fakeStore(over = {}) {
  const st = {
    plans: new Map(), fx: new Map(), customers: new Map(), subs: new Map(), events: new Set(), apply: [], audit: [], baseline: true, released: [], finished: [], runs: [], failures: new Map(),
  };
  const store = {
    st,
    loadPlans: async () => new Map([...st.plans].map(([k, v]) => [k, { countsInMrr: v.countsInMrr }])),
    loadFx: async () => new Map(st.fx),
    knownPlanIds: async () => new Set(st.plans.keys()),
    registerPlan: async (id, name, auto) => { if (!st.plans.has(id)) st.plans.set(id, auto ? { name, category: "saas", countsInMrr: true, porRevisar: true } : { name, category: "sin_clasificar", countsInMrr: false }); },
    upsertCustomer: async (c) => { st.customers.set(c.key, { ...(st.customers.get(c.key) || {}), ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) }); },
    upsertSubscription: async (d) => { st.subs.set(d.id, d); },
    getSubscription: async (id) => st.subs.get(id) || null,
    listSubscriptions: async (key) => [...st.subs.values()].filter((s) => s.customerKey === key),
    liveStripeSubscriptionIds: async () => [...st.subs.values()].filter((s) => s.source === "stripe" && ["active", "past_due", "trialing"].includes(s.status)).map((s) => s.id),
    customerKeys: async () => [...new Set([...st.subs.values()].map((s) => s.customerKey))],
    claimEvent: async (id) => { if (st.events.has(id)) return false; st.events.add(id); return true; },
    finishEvent: async (id, r) => { st.finished.push([id, r]); },
    releaseEvent: async (id) => { st.events.delete(id); st.released.push(id); },
    applyMrr: async (key, after, cause, baseline) => { st.apply.push({ key, after, cause, baseline }); return { customerKey: key, before: 0, after }; },
    countUnclassified: async () => [...st.plans.values()].filter((p) => p.category === "sin_clasificar").length,
    baselineDone: async () => st.baseline,
    audit: async (a) => { st.audit.push(a); },
    logRun: async (r) => { st.runs.push(r); },
    getFailure: async (id) => st.failures.get(id) || null,
    saveFailure: async (f) => { st.failures.set(f.invoiceId, f); },
    openFailureIds: async () => [...st.failures.values()].filter((f) => f.status === "open" && (f.kind || "invoice") === "invoice").map((f) => f.invoiceId),
    resolveChargeFailures: async (key, before) => {
      const hit = [...st.failures.values()].filter((f) => f.kind === "charge" && f.status === "open" && f.customerKey === key && f.lastFailedAt < before);
      for (const f of hit) st.failures.set(f.invoiceId, { ...f, status: "recovered", resolvedAt: "ahora" });
      return hit.length;
    },
    createManualPlan: async (name, category, counts) => { const id = "manual:plan-" + st.plans.size; st.plans.set(id, { name, category, countsInMrr: counts }); return id; },
    planExists: async (id) => st.plans.has(id),
    ...over,
  };
  return store;
}
const price = (id, cents, interval = "month", extra = {}) => ({ id, unit_amount: cents, recurring: { interval, interval_count: 1 }, product: "prod_" + id, ...extra });
const stripeSub = (id, cust, items, extra = {}) => ({ id, customer: typeof cust === "string" ? { id: cust, name: "Cliente " + cust, email: cust + "@x.com", address: { country: "AR" } } : cust, status: "active", currency: "usd", items: { data: items.map(([p, q]) => ({ price: p, quantity: q || 1 })) }, discounts: [], ...extra });
const fakeStripe = (subs = [], over = {}) => ({
  getSubscription: async (id) => subs.find((s) => s.id === id) || null,
  async *listSubscriptions(status) { for (const s of subs.filter((x) => x.status === status)) yield s; },
  getCoupon: async (id) => ({ id, percent_off: 20 }),
  getProduct: async (id) => ({ name: "Producto " + id }),
  getInvoice: async (id) => null,
  async *listOpenInvoices() {},
  ...over,
});

const SECRET = "whsec_test";
async function sign(payload, secret = SECRET, t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`)));
  return `t=${t},v1=${Array.from(mac).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
const eventReq = async (event, opts = {}) => {
  const body = JSON.stringify(event);
  return new Request("http://x/functions/v1/revenue-sync/stripe", { method: "POST", headers: { "stripe-signature": opts.sig ?? await sign(body) }, body });
};
const evt = (id, type, subId) => ({ id, type, data: { object: { id: subId } } });
const deps = (store, stripe, over = {}) => ({ store, stripe, webhookSecret: SECRET, cronSecret: "cron-secret-1", isAdmin: async () => false, ...over });
const adminReq = (route, body) => new Request("http://x/functions/v1/revenue-sync/" + route, { method: "POST", headers: { authorization: "Bearer h." + btoa(JSON.stringify({ sub: "admin-1" })) + ".s" }, body: JSON.stringify(body || {}) });
const cronReq = (route, body, secret = "cron-secret-1") => new Request("http://x/functions/v1/revenue-sync/" + route, { method: "POST", headers: { "x-revenue-cron-secret": secret }, body: JSON.stringify(body || {}) });

// ── MRR ────────────────────────────────────────────────────────────────────────────────────────────────
describe("subscriptionMrr", () => {
  const plans = new Map([["p1", { countsInMrr: true }], ["ga", { countsInMrr: false }]]);
  const fx = new Map();
  const item = (priceId, unitAmount, interval = "month", intervalCount = 1, quantity = 1) => ({ priceId, unitAmount, quantity, interval, intervalCount });
  const base = { status: "active", currency: "usd", discount: null };

  it("casos del test del módulo de referencia: 270, 100 y 0", () => {
    const sub = { ...base, items: [item("p1", 30000), item("ga", 18000)], discount: { percentOff: 10 } };
    expect(subscriptionMrr(sub, plans, fx)).toBe(270);                                   // solo suma el plan SaaS, con 10% off
    expect(subscriptionMrr({ ...base, items: [item("p1", 120000, "year")] }, plans, fx)).toBe(100); // anual ÷ 12
    expect(subscriptionMrr({ ...sub, status: "canceled" }, plans, fx)).toBe(0);
  });
  it("estados: past_due suma (sin auto-churn), trialing y unpaid no", () => {
    const items = [item("p1", 10000)];
    expect(subscriptionMrr({ ...base, items, status: "past_due" }, plans, fx)).toBe(100);
    expect(subscriptionMrr({ ...base, items, status: "trialing" }, plans, fx)).toBe(0);
    expect(subscriptionMrr({ ...base, items, status: "unpaid" }, plans, fx)).toBe(0);
  });
  it("planes sin clasificar o desconocidos no suman; cantidad e intervalos (trimestral)", () => {
    expect(subscriptionMrr({ ...base, items: [item("nuevo", 99900)] }, plans, fx)).toBe(0);
    expect(subscriptionMrr({ ...base, items: [item("p1", 10000, "month", 1, 3)] }, plans, fx)).toBe(300);
    expect(subscriptionMrr({ ...base, items: [item("p1", 30000, "month", 3)] }, plans, fx)).toBe(100);
    expect(() => monthsOf("decada")).toThrow();
  });
  it("descuentos: porcentaje vencido no cuenta; monto por factura se lleva a mensual (anual ÷ 12)", () => {
    const now = new Date("2026-11-10T00:00:00Z");
    const vencido = { ...base, items: [item("p1", 10000)], discount: { percentOff: 50, endsAt: "2026-10-01T00:00:00Z" } };
    expect(subscriptionMrr(vencido, plans, fx, now)).toBe(100);
    const vigente = { ...vencido, discount: { percentOff: 50, endsAt: "2027-01-01T00:00:00Z" } };
    expect(subscriptionMrr(vigente, plans, fx, now)).toBe(50);
    const anual = { ...base, items: [item("p1", 120000, "year")], discount: { amountOff: 12000 } }; // USD 120 menos por factura anual = USD 10/mes
    expect(subscriptionMrr(anual, plans, fx, now)).toBe(90);
    const mensual = { ...base, items: [item("p1", 10000)], discount: { amountOff: 99999 } };       // nunca negativo
    expect(subscriptionMrr(mensual, plans, fx, now)).toBe(0);
  });
  it("moneda: convierte con la tasa cargada y NO inventa si falta", () => {
    const sub = { ...base, currency: "ARS", items: [item("p1", 1000000)] };
    expect(() => subscriptionMrr(sub, plans, fx)).toThrow("Falta tipo de cambio para ars");
    expect(subscriptionMrr(sub, plans, new Map([["ars", 0.001]]))).toBe(10);
  });
});

// ── Stripe → documento normalizado ─────────────────────────────────────────────────────────────────────
describe("normalizeStripeSub", () => {
  it("normaliza ítems, cliente y estado", () => {
    const d = normalizeStripeSub(stripeSub("sub_1", "cus_1", [[price("price_a", 30000), 2]]));
    expect(d).toMatchObject({ id: "stripe:sub_1", customerKey: "stripe:cus_1", source: "stripe", status: "active", currency: "usd", discount: null });
    expect(d.items).toEqual([{ priceId: "price_a", unitAmount: 30000, quantity: 2, interval: "month", intervalCount: 1 }]);
  });
  it("descuento con la forma clásica (discount.coupon) y con la nueva (discount.source.coupon)", () => {
    const clasico = stripeSub("s", "c", [[price("p", 100)]], { discounts: [{ coupon: { percent_off: 25 }, end: 1798761600 }] });
    expect(normalizeStripeSub(clasico).discount).toEqual({ percentOff: 25, amountOff: null, endsAt: "2027-01-01T00:00:00.000Z" });
    const nuevo = stripeSub("s", "c", [[price("p", 100)]], { discounts: [{ source: { type: "coupon", coupon: { amount_off: 500 } }, end: null }] });
    expect(normalizeStripeSub(nuevo).discount).toEqual({ percentOff: null, amountOff: 500, endsAt: null });
  });
  it("cupón que viene solo como id: se resuelve con el mapa; sin resolver no inventa descuento", () => {
    const s = stripeSub("s", "c", [[price("p", 100)]], { discounts: [{ source: { coupon: "cup_1" } }] });
    expect(normalizeStripeSub(s, new Map([["cup_1", { percent_off: 20 }]])).discount.percentOff).toBe(20);
    expect(normalizeStripeSub(s).discount).toBeNull();
  });
  it("precio medido (sin unit_amount) no rompe: suma 0", () => {
    const d = normalizeStripeSub(stripeSub("s", "c", [[price("p", null)]]));
    expect(d.items[0].unitAmount).toBe(0);
  });
  it("cliente como id (sin expandir)", () => {
    expect(normalizeStripeSub({ ...stripeSub("s", "c", [[price("p", 1)]]), customer: "cus_9" }).customerKey).toBe("stripe:cus_9");
  });
});

// ── Firma ──────────────────────────────────────────────────────────────────────────────────────────────
describe("verifyStripeSignature", () => {
  it("acepta la firma correcta y rechaza secret distinto, cuerpo alterado, vieja o mal formada", async () => {
    const body = '{"a":1}';
    const now = Date.now();
    expect(await verifyStripeSignature(body, await sign(body), SECRET, now)).toBe(true);
    expect(await verifyStripeSignature(body, await sign(body, "otro"), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature('{"a":2}', await sign(body), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, await sign(body, SECRET, Math.floor(now / 1000) - 3600), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, "basura", SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, null, SECRET, now)).toBe(false);
  });
});

// ── Webhook ────────────────────────────────────────────────────────────────────────────────────────────
describe("webhook /stripe", () => {
  it("firma inválida → 400 y no toca nada", async () => {
    const store = fakeStore();
    const res = await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_1"), { sig: "t=1,v1=abc" }), deps(store, fakeStripe()));
    expect(res.status).toBe(400);
    expect(store.st.events.size).toBe(0);
  });
  it("eventos que no manejamos se ignoran (sin registrar)", async () => {
    const store = fakeStore();
    const res = await handle(await eventReq(evt("e1", "customer.created", "cus_1")), deps(store, fakeStripe()));
    expect(await res.json()).toEqual({ ignored: true });
    expect(store.st.events.size).toBe(0);
  });
  it("alta con un precio nuevo: entra como SaaS, SUMA desde el primer evento y queda 'a revisar' (sin pasar por 0)", async () => {
    const sub = stripeSub("sub_1", "cus_1", [[price("price_a", 30000)]]);
    const store = fakeStore();
    const res = await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_1")), deps(store, fakeStripe([sub])));
    expect(res.status).toBe(200);
    expect(store.st.customers.get("stripe:cus_1")).toMatchObject({ name: "Cliente cus_1", email: "cus_1@x.com", country: "AR", source: "stripe" });
    expect(store.st.plans.get("price_a")).toMatchObject({ category: "saas", countsInMrr: true, porRevisar: true, name: "Producto prod_price_a" });
    expect(store.st.apply).toEqual([{ key: "stripe:cus_1", after: 300, cause: "customer.subscription.created", baseline: false }]);
    expect(store.st.finished).toHaveLength(1);
  });
  it("un precio medido o escalonado entra SIN CLASIFICAR y no suma (hay que mirarlo a mano)", async () => {
    const store = fakeStore();
    const medido = stripeSub("sub_m", "cus_m", [[price("price_m", 100, "month", { recurring: { interval: "month", interval_count: 1, usage_type: "metered" } })]]);
    const escalonado = stripeSub("sub_e", "cus_e", [[price("price_e", null)]]);
    await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_m")), deps(store, fakeStripe([medido])));
    await handle(await eventReq(evt("e2", "customer.subscription.created", "sub_e")), deps(store, fakeStripe([escalonado])));
    expect(store.st.plans.get("price_m")).toMatchObject({ category: "sin_clasificar", countsInMrr: false });
    expect(store.st.plans.get("price_e")).toMatchObject({ category: "sin_clasificar", countsInMrr: false });
    expect(store.st.apply.map((x) => x.after)).toEqual([0, 0]);
  });
  it("un precio que ya estaba clasificado no se toca", async () => {
    const store = fakeStore(); store.st.plans.set("price_a", { name: "Viejo", category: "pass_through", countsInMrr: false });
    const sub = stripeSub("sub_1", "cus_1", [[price("price_a", 30000)]]);
    await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_1")), deps(store, fakeStripe([sub])));
    expect(store.st.plans.get("price_a")).toMatchObject({ category: "pass_through", countsInMrr: false });
    expect(store.st.apply.at(-1).after).toBe(0);
  });
  it("evento duplicado → no se procesa dos veces", async () => {
    const store = fakeStore(), stripe = fakeStripe([stripeSub("sub_1", "cus_1", [[price("pa", 100)]])]);
    await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_1")), deps(store, stripe));
    const res = await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_1")), deps(store, stripe));
    expect(await res.json()).toEqual({ duplicate: true });
    expect(store.st.apply).toHaveLength(1);
  });
  it("si falla el procesamiento: 500 y se libera el evento para que Stripe reintente", async () => {
    const store = fakeStore({ applyMrr: async () => { throw new Error("base caída"); } });
    const stripe = fakeStripe([stripeSub("sub_1", "cus_1", [[price("pa", 100)]])]);
    const res = await handle(await eventReq(evt("e1", "customer.subscription.created", "sub_1")), deps(store, stripe));
    expect(res.status).toBe(500);
    expect(store.st.released).toEqual(["e1"]);
    expect(store.st.events.has("e1")).toBe(false);
  });
  it("baja: si Stripe ya no tiene la suscripción, se marca cancelada y baja el MRR", async () => {
    const store = fakeStore();
    store.st.plans.set("pa", { countsInMrr: true });
    store.st.subs.set("stripe:sub_1", { id: "stripe:sub_1", customerKey: "stripe:cus_1", source: "stripe", status: "active", currency: "usd", items: [{ priceId: "pa", unitAmount: 10000, quantity: 1, interval: "month", intervalCount: 1 }], discount: null });
    const res = await handle(await eventReq(evt("e1", "customer.subscription.deleted", "sub_1")), deps(store, fakeStripe([])));
    expect(res.status).toBe(200);
    expect(store.st.subs.get("stripe:sub_1").status).toBe("canceled");
    expect(store.st.apply.at(-1)).toMatchObject({ key: "stripe:cus_1", after: 0 });
  });
  it("cupón que viene como id se consulta a Stripe una sola vez", async () => {
    let calls = 0;
    const subs = [stripeSub("s1", "c1", [[price("pa", 10000)]], { discounts: [{ source: { coupon: "cup_1" } }] }), stripeSub("s2", "c2", [[price("pa", 10000)]], { discounts: [{ source: { coupon: "cup_1" } }] })];
    const stripe = fakeStripe(subs, { getCoupon: async () => { calls++; return { percent_off: 20 }; } });
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    const r = await handle(cronReq("reconcile"), deps(store, stripe));
    expect(r.status).toBe(200);
    expect(calls).toBe(1);
    expect(store.st.apply.map((a) => a.after)).toEqual([80, 80]);
  });
});

// ── Reconciliación / recálculo ─────────────────────────────────────────────────────────────────────────
describe("reconcile y rutas protegidas", () => {
  it("sin secret ni admin → 403; secret incorrecto → 403; admin → 200", async () => {
    const store = fakeStore(), stripe = fakeStripe();
    expect((await handle(cronReq("reconcile", {}, "incorrecto"), deps(store, stripe))).status).toBe(403);
    expect((await handle(adminReq("reconcile"), deps(store, stripe))).status).toBe(403);
    expect((await handle(adminReq("reconcile"), deps(store, stripe, { isAdmin: async () => true }))).status).toBe(200);
    expect((await handle(cronReq("reconcile"), deps(store, stripe))).status).toBe(200);
  });
  it("sin secret configurado en el servidor, el header vacío NO alcanza", async () => {
    const res = await handle(new Request("http://x/revenue-sync/reconcile", { method: "POST", body: "{}" }), deps(fakeStore(), fakeStripe(), { cronSecret: undefined }));
    expect(res.status).toBe(403);
  });
  it("detecta una baja perdida: la suscripción viva que ya no está en Stripe se da por cancelada", async () => {
    const store = fakeStore();
    store.st.plans.set("pa", { countsInMrr: true });
    store.st.subs.set("stripe:sub_vieja", { id: "stripe:sub_vieja", customerKey: "stripe:cus_v", source: "stripe", status: "active", currency: "usd", items: [{ priceId: "pa", unitAmount: 5000, quantity: 1, interval: "month", intervalCount: 1 }], discount: null });
    const r = await (await handle(cronReq("reconcile"), deps(store, fakeStripe([])))).json();
    expect(r.staleCount).toBe(1);
    expect(store.st.subs.get("stripe:sub_vieja").status).toBe("canceled");
    expect(store.st.apply).toEqual([{ key: "stripe:cus_v", after: 0, cause: "reconciliacion", baseline: false }]);
  });
  it("trae activas, vencidas y en prueba; las de prueba no suman", async () => {
    const subs = [stripeSub("a", "ca", [[price("pa", 10000)]]), stripeSub("b", "cb", [[price("pa", 10000)]], { status: "past_due" }), stripeSub("t", "ct", [[price("pa", 10000)]], { status: "trialing" })];
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    await handle(cronReq("reconcile"), deps(store, fakeStripe(subs)));
    expect(Object.fromEntries(store.st.apply.map((a) => [a.key, a.after]))).toEqual({ "stripe:ca": 100, "stripe:cb": 100, "stripe:ct": 0 });
  });
  it("carga inicial: marca baseline y se bloquea si ya hay movimientos", async () => {
    const store = fakeStore(), stripe = fakeStripe([stripeSub("a", "ca", [[price("pa", 10000)]])]);
    store.st.plans.set("pa", { countsInMrr: true, category: "saas" });
    store.st.baseline = false;
    const r = await (await handle(cronReq("reconcile", { baseline: true }), deps(store, stripe))).json();
    expect(store.st.apply[0]).toMatchObject({ baseline: true, cause: "carga_inicial", after: 100 });
    expect(r.unclassified).toBe(0);
    expect(store.st.runs[0].kind).toBe("baseline");
    store.st.baseline = true; // (el motor real la marca al registrar la corrida)
    const again = await handle(cronReq("reconcile", { baseline: true }), deps(store, stripe));
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("baseline_ya_hecho");
  });
  it("ANTES de la carga inicial: webhook, chequeo nocturno, recompute y carga manual guardan datos pero NO registran movimientos", async () => {
    const store = fakeStore(), stripe = fakeStripe([stripeSub("a", "ca", [[price("pa", 10000)]])]);
    store.st.baseline = false; store.st.plans.set("pa", { countsInMrr: true, category: "saas" });
    const hook = await handle(await eventReq(evt("e1", "customer.subscription.created", "a")), deps(store, stripe));
    expect(await hook.json()).toEqual({ ok: true });
    expect(store.st.finished[0][1]).toEqual({ skipped: "sin_carga_inicial" });
    expect(store.st.subs.has("stripe:a")).toBe(true);
    const night = await (await handle(cronReq("reconcile"), deps(store, stripe))).json();
    expect(night.pulledOnly).toBe(true);
    expect((await handle(cronReq("recompute"), deps(store, stripe))).status).toBe(409);
    const man = await handle(adminReq("manual", { customerName: "X", planPriceId: "pa", amount: 10 }), deps(store, stripe, { isAdmin: async () => true }));
    expect(man.status).toBe(200);
    expect(store.st.apply).toHaveLength(0);
    expect(store.st.runs).toHaveLength(0);
  });
  it("carga inicial con planes SIN clasificar se rehúsa (si no, toda la base saldría como 'nuevos' al clasificar)", async () => {
    const store = fakeStore(), stripe = fakeStripe([stripeSub("a", "ca", [[price("pa", 10000)]])]);
    store.st.baseline = false;
    const res = await handle(cronReq("reconcile", { baseline: true }), deps(store, stripe));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("planes_sin_clasificar");
    expect(store.st.apply).toHaveLength(0);          // no se registró ningún baseline
    expect(store.st.plans.get("pa").category).toBe("sin_clasificar"); // pero los datos de Stripe sí quedaron traídos
    const forced = await handle(cronReq("reconcile", { baseline: true, force: true }), deps(store, stripe));
    expect(forced.status).toBe(200);
  });
  it("/pull antes de la carga inicial trae todo de Stripe SIN calcular MRR y avisa cuántos planes hay que clasificar", async () => {
    const store = fakeStore(); store.st.baseline = false;
    const stripe = fakeStripe([stripeSub("a", "ca", [[price("pa", 10000)]]), stripeSub("b", "cb", [[price("pb", 500)]])]);
    const r = await (await handle(cronReq("pull"), deps(store, stripe))).json();
    expect(r).toEqual({ subscriptions: 2, staleCount: 0, unclassified: 2, openFailures: 0 });
    expect(store.st.apply).toHaveLength(0);
    expect(store.st.subs.size).toBe(2);
    expect((await handle(adminReq("pull"), deps(store, stripe))).status).toBe(403);
  });
  it("un cliente con error (falta tipo de cambio) no frena al resto y queda informado", async () => {
    const subs = [stripeSub("a", "ca", [[price("pa", 10000)]], { currency: "ars" }), stripeSub("b", "cb", [[price("pa", 10000)]])];
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    const r = await (await handle(cronReq("reconcile"), deps(store, fakeStripe(subs)))).json();
    expect(r.errors).toEqual([{ customerKey: "stripe:ca", error: "Falta tipo de cambio para ars" }]);
    expect(store.st.apply.map((a) => a.key)).toEqual(["stripe:cb"]);
  });
  it("recompute usa lo que ya hay en la base, sin llamar a Stripe", async () => {
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    store.st.subs.set("manual:1", { id: "manual:1", customerKey: "manual:c", source: "manual", status: "active", currency: "usd", items: [{ priceId: "pa", unitAmount: 20000, quantity: 1, interval: "month", intervalCount: 1 }], discount: null });
    const stripe = { ...fakeStripe(), listSubscriptions: () => { throw new Error("no debía llamar a Stripe"); } };
    const res = await handle(cronReq("recompute"), deps(store, stripe));
    expect(res.status).toBe(200);
    expect(store.st.apply).toEqual([{ key: "manual:c", after: 200, cause: "recalculo", baseline: false }]);
  });
  it("cada corrida queda registrada con correcciones, perdidas, sin clasificar y errores", async () => {
    const subs = [stripeSub("a", "ca", [[price("pa", 10000)]], { currency: "ars" })];
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true, category: "saas" });
    await handle(cronReq("reconcile"), deps(store, fakeStripe(subs)));
    await handle(cronReq("recompute"), deps(store, fakeStripe()));
    expect(store.st.runs).toEqual([
      { kind: "reconcile", fixes: 0, stale: 0, unclassified: 0, errors: [{ customerKey: "stripe:ca", error: "Falta tipo de cambio para ars" }] },
      { kind: "recompute", fixes: 0, stale: 0, unclassified: 0, errors: [{ customerKey: "stripe:ca", error: "Falta tipo de cambio para ars" }] },
    ]);
  });
  it("ruta desconocida → 404; método distinto de POST → 405", async () => {
    expect((await handle(cronReq("nada"), deps(fakeStore(), fakeStripe()))).status).toBe(404);
    expect((await handle(new Request("http://x/revenue-sync/stripe", { method: "GET" }), deps(fakeStore(), fakeStripe()))).status).toBe(405);
  });
});

// ── Carga manual ───────────────────────────────────────────────────────────────────────────────────────
describe("carga manual", () => {
  const ctxOf = (store) => ({ store, stripe: fakeStripe(), now: () => new Date("2026-11-10T12:00:00Z"), coupons: new Map(), known: null });
  const ids = () => { let i = 0; return () => "id" + ++i; };
  const manual = (over = {}) => ({ customerName: "Cliente Directo", email: "a@b.com", planPriceId: "pa", amount: 250, interval: "month", ...over });

  it("alta: crea cliente y suscripción manual, deja auditoría y recalcula (misma lógica que Stripe)", async () => {
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    const r = await saveManualSubscription(ctxOf(store), manual(), "user-1", ids());
    expect(r).toMatchObject({ customerKey: "manual:id1", subscriptionId: "manual:id2" });
    expect(store.st.subs.get("manual:id2").items[0]).toMatchObject({ unitAmount: 25000, interval: "month" });
    expect(store.st.audit).toEqual([{ subscriptionId: "manual:id2", before: null, after: store.st.subs.get("manual:id2"), userId: "user-1" }]);
    expect(store.st.apply).toEqual([{ key: "manual:id1", after: 250, cause: "manual_alta", baseline: false }]);
  });
  it("edición: guarda la versión anterior en la auditoría y recalcula (expansión/contracción las clasifica el motor)", async () => {
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    const ctx = ctxOf(store);
    const a = await saveManualSubscription(ctx, manual(), "u", ids());
    await saveManualSubscription(ctx, manual({ customerKey: a.customerKey, subscriptionId: a.subscriptionId, amount: 300 }), "u2", ids());
    expect(store.st.audit[1].before.items[0].unitAmount).toBe(25000);
    expect(store.st.audit[1].after.items[0].unitAmount).toBe(30000);
    expect(store.st.audit[1].userId).toBe("u2");
    expect(store.st.apply.at(-1)).toMatchObject({ after: 300, cause: "manual_edicion" });
  });
  it("cancelar una manual la deja en 0", async () => {
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    const ctx = ctxOf(store);
    const a = await saveManualSubscription(ctx, manual(), "u", ids());
    await saveManualSubscription(ctx, manual({ customerKey: a.customerKey, subscriptionId: a.subscriptionId, status: "canceled" }), "u", ids());
    expect(store.st.apply.at(-1).after).toBe(0);
    expect(store.st.subs.get(a.subscriptionId).canceledAt).toBe("2026-11-10T12:00:00.000Z");
  });
  it("plan nuevo desde la carga manual", async () => {
    const store = fakeStore();
    const r = await saveManualSubscription(ctxOf(store), manual({ planPriceId: undefined, newPlan: { name: "Plan Directo", category: "saas" } }), "u", ids());
    expect(store.st.plans.get("manual:plan-0")).toMatchObject({ name: "Plan Directo", category: "saas", countsInMrr: true });
    expect(store.st.apply.at(-1).after).toBe(250);
    expect(r.subscriptionId).toMatch(/^manual:/);
  });
  it("valida: monto, intervalo, estado, cliente, plan y que no se editen suscripciones de Stripe", async () => {
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    const go = (o) => saveManualSubscription(ctxOf(store), manual(o), "u", ids());
    await expect(go({ amount: -1 })).rejects.toThrow("monto_invalido");
    await expect(go({ amount: NaN })).rejects.toThrow("monto_invalido");
    await expect(go({ interval: "week" })).rejects.toThrow("intervalo_invalido");
    await expect(go({ status: "pausada" })).rejects.toThrow("estado_invalido");
    await expect(go({ customerName: "  " })).rejects.toThrow("cliente_requerido");
    await expect(go({ planPriceId: "no-existe" })).rejects.toThrow("plan_inexistente");
    await expect(go({ subscriptionId: "stripe:sub_1" })).rejects.toThrow("suscripcion_invalida");
    await expect(go({ customerKey: "otra:cosa" })).rejects.toThrow("cliente_invalido");
    expect(store.st.apply).toHaveLength(0);
  });
  it("HTTP: solo un admin logueado puede (el secret del cron no alcanza) y los errores de validación son 400", async () => {
    const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true });
    expect((await handle(cronReq("manual", manual()), deps(store, fakeStripe()))).status).toBe(403);
    expect((await handle(adminReq("manual", manual()), deps(store, fakeStripe()))).status).toBe(403);
    const ok = await handle(adminReq("manual", manual()), deps(store, fakeStripe(), { isAdmin: async () => true }));
    expect(ok.status).toBe(200);
    expect(store.st.audit[0].userId).toBe("admin-1");
    const bad = await handle(adminReq("manual", manual({ amount: -5 })), deps(store, fakeStripe(), { isAdmin: async () => true }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "monto_invalido" });
  });
});

describe("cobro manual por período (un año o un semestre pagado por fuera)", () => {
  const NOW = new Date("2026-11-27T15:00:00Z"); // 27/11 12:00 en Buenos Aires
  const ctxOf = (store, now = NOW) => ({ store, stripe: fakeStripe(), now: () => now, coupons: new Map(), known: null });
  const ids = () => { let i = 0; return () => "id" + ++i; };
  const KEY = "stripe:cus_greco";
  const cobro = (over = {}) => ({ customerKey: KEY, planPriceId: "pa", amount: 720, currency: "usd", months: 12, ...over });
  const setup = () => { const store = fakeStore(); store.st.plans.set("pa", { countsInMrr: true }); store.st.customers.set(KEY, { key: KEY, source: "stripe", name: "Alvaro Greco" }); return store; };

  it("un año pagado con descuento: MRR = monto ÷ 12, para un cliente de Stripe, con vencimiento a los 12 meses", async () => {
    const store = setup();
    const r = await saveManualSubscription(ctxOf(store), cobro(), "u1", ids());
    expect(r.customerKey).toBe(KEY);
    const sub = store.st.subs.get(r.subscriptionId);
    expect(sub).toMatchObject({ customerKey: KEY, source: "manual", status: "active", currentPeriodEnd: "2027-11-27T03:00:00.000Z" });
    expect(sub.items[0]).toMatchObject({ unitAmount: 72000, interval: "month", intervalCount: 12 });
    expect(store.st.apply).toEqual([{ key: KEY, after: 60, cause: "manual_cobro", baseline: false }]);
    expect(store.st.customers.get(KEY)).toMatchObject({ source: "stripe", name: "Alvaro Greco" }); // sigue siendo el MISMO cliente
    expect(store.st.audit[0].userId).toBe("u1");
  });
  it("semestral u otro plazo: el monto se reparte en los meses que cubre", async () => {
    const store = setup();
    await saveManualSubscription(ctxOf(store), cobro({ amount: 300, months: 6 }), "u", ids());
    expect(store.st.apply.at(-1).after).toBe(50);
    await saveManualSubscription(ctxOf(store), cobro({ customerKey: "stripe:cus_otro", amount: 100, months: 4 }), "u", ids());
    expect(store.st.apply.at(-1).after).toBe(25);
  });
  it("la fecha de pago corre el vencimiento (pagó hace 2 meses → vence antes)", async () => {
    const store = setup();
    const r = await saveManualSubscription(ctxOf(store), cobro({ paidAt: "2026-09-27" }), "u", ids());
    expect(store.st.subs.get(r.subscriptionId).currentPeriodEnd).toBe("2027-09-27T03:00:00.000Z");
  });
  it("vence solo: cuando pasa la fecha deja de sumar (y lo manuales mensuales sin fecha no vencen nunca)", () => {
    const plans = new Map([["pa", { countsInMrr: true }]]);
    const sub = { status: "active", currency: "usd", discount: null, source: "manual", currentPeriodEnd: "2027-11-27T03:00:00.000Z", items: [{ priceId: "pa", unitAmount: 72000, quantity: 1, interval: "month", intervalCount: 12 }] };
    expect(subscriptionMrr(sub, plans, new Map(), new Date("2027-11-26T20:00:00Z"))).toBe(60);
    expect(subscriptionMrr(sub, plans, new Map(), new Date("2027-11-27T03:00:00Z"))).toBe(0);
    expect(subscriptionMrr(sub, plans, new Map(), new Date("2028-03-01T00:00:00Z"))).toBe(0);
    expect(subscriptionMrr({ ...sub, currentPeriodEnd: null, items: [{ ...sub.items[0], intervalCount: 1, unitAmount: 6000 }] }, plans, new Map(), new Date("2030-01-01T00:00:00Z"))).toBe(60);
    // una suscripción de Stripe nunca vence por esta regla (su fecha es la de renovación)
    expect(subscriptionMrr({ ...sub, source: "stripe", items: [{ ...sub.items[0], intervalCount: 1, unitAmount: 6000 }] }, plans, new Map(), new Date("2030-01-01T00:00:00Z"))).toBe(60);
  });
  it("el recálculo después del vencimiento deja al cliente en 0 (baja registrada por el motor)", async () => {
    const store = setup();
    await saveManualSubscription(ctxOf(store), cobro(), "u", ids());
    const after = await handle(adminReq("recompute"), { ...deps(store, fakeStripe(), { isAdmin: async () => true }), now: () => new Date("2027-12-01T15:00:00Z") });
    expect(after.status).toBe(200);
    expect(store.st.apply.at(-1)).toMatchObject({ key: KEY, after: 0 });
  });
  it("renovación: reemplaza al cobro anterior (queda dado de baja) y suma una sola vez", async () => {
    const store = setup(), nid = ids();
    const a = await saveManualSubscription(ctxOf(store), cobro(), "u", nid);
    const b = await saveManualSubscription(ctxOf(store), cobro({ amount: 840, replaceSubscriptionId: a.subscriptionId }), "u2", nid);
    expect(store.st.subs.get(a.subscriptionId)).toMatchObject({ status: "canceled", cancelReason: "reemplazado", currentPeriodEnd: null });
    expect(store.st.subs.get(b.subscriptionId).status).toBe("active");
    expect(store.st.apply.at(-1).after).toBe(70); // solo el nuevo: 840 ÷ 12
    expect(store.st.audit.map((x) => x.subscriptionId)).toEqual([a.subscriptionId, b.subscriptionId, a.subscriptionId]);
  });
  it("editar el mismo cobro actualiza monto y meses sin crear otro", async () => {
    const store = setup();
    const a = await saveManualSubscription(ctxOf(store), cobro(), "u", ids());
    await saveManualSubscription(ctxOf(store), cobro({ subscriptionId: a.subscriptionId, amount: 600, months: 6 }), "u", ids());
    expect([...store.st.subs.values()].filter((s) => s.source === "manual")).toHaveLength(1);
    expect(store.st.apply.at(-1)).toMatchObject({ after: 100, cause: "manual_cobro" });
  });
  it("quitar un cobro ya vencido sí se puede (no se rechaza por vencido)", async () => {
    const store = setup();
    const a = await saveManualSubscription(ctxOf(store, new Date("2026-01-10T15:00:00Z")), cobro({ paidAt: "2026-01-10" }), "u", ids());
    await saveManualSubscription(ctxOf(store), cobro({ subscriptionId: a.subscriptionId, paidAt: "2026-01-10", status: "canceled" }), "u", ids());
    expect(store.st.subs.get(a.subscriptionId)).toMatchObject({ status: "canceled", currentPeriodEnd: null });
    expect(store.st.apply.at(-1).after).toBe(0);
  });
  it("valida: meses, monto, fecha (no futura), cobro ya vencido y reemplazo de otro cliente o de Stripe", async () => {
    const store = setup();
    const go = (o) => saveManualSubscription(ctxOf(store), cobro(o), "u", ids());
    for (const m of [0, 37, 1.5, "abc", -3]) await expect(go({ months: m })).rejects.toThrow("meses_invalidos");
    await expect(go({ amount: 0 })).rejects.toThrow("monto_invalido");
    await expect(go({ paidAt: "2026-12-01" })).rejects.toThrow("fecha_invalida"); // futura
    await expect(go({ paidAt: "basura" })).rejects.toThrow("fecha_invalida");
    await expect(go({ paidAt: "2026-01-01", months: 6 })).rejects.toThrow("cobro_vencido");
    const other = await saveManualSubscription(ctxOf(store), cobro({ customerKey: "stripe:cus_otro" }), "u", ids());
    await expect(go({ replaceSubscriptionId: other.subscriptionId })).rejects.toThrow("reemplazo_invalido");
    store.st.subs.set("stripe:sub_1", { id: "stripe:sub_1", customerKey: KEY, source: "stripe", status: "active", currency: "usd", items: [], discount: null });
    await expect(go({ replaceSubscriptionId: "stripe:sub_1" })).rejects.toThrow("reemplazo_invalido");
    await expect(go({ replaceSubscriptionId: "manual:no-existe" })).rejects.toThrow("reemplazo_invalido");
  });
  it("HTTP: errores de validación del cobro son 400 con su código", async () => {
    const store = setup();
    const r = await handle(adminReq("manual", cobro({ months: 99 })), deps(store, fakeStripe(), { isAdmin: async () => true }));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "meses_invalidos" });
    const ok = await handle(adminReq("manual", cobro()), { ...deps(store, fakeStripe(), { isAdmin: async () => true }), now: () => NOW });
    expect(ok.status).toBe(200);
  });
  it("addMonthsISO y todayBA", () => {
    expect(addMonthsISO("2026-11-27", 12)).toBe("2027-11-27");
    expect(addMonthsISO("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonthsISO("2027-08-31", 6)).toBe("2028-02-29");
    expect(addMonthsISO("2026-12-15", 1)).toBe("2027-01-15");
    expect(todayBA(new Date("2026-11-27T01:30:00Z"))).toBe("2026-11-26");
    expect(todayBA(new Date("2026-11-27T15:00:00Z"))).toBe("2026-11-27");
  });
});

describe("reconcile directo", () => {
  it("antes de la carga inicial, todos los planes quedan sin clasificar y se informa cuántos", async () => {
    const store = fakeStore(); store.st.baseline = false;
    const r = await reconcile({ store, stripe: fakeStripe([stripeSub("a", "ca", [[price("p1", 100)], [price("p2", 100)]])]), now: () => new Date(), coupons: new Map(), known: null });
    expect(r.unclassified).toBe(2);
  });
  it("después de la carga inicial, los precios recurrentes nuevos entran sumando y no quedan sin clasificar", async () => {
    const store = fakeStore();
    const r = await reconcile({ store, stripe: fakeStripe([stripeSub("a", "ca", [[price("p1", 100)], [price("p2", 100)]])]), now: () => new Date(), coupons: new Map(), known: null });
    expect(r.unclassified).toBe(0);
    expect(store.st.plans.get("p1")).toMatchObject({ category: "saas", countsInMrr: true, porRevisar: true });
  });
});

// ── Pagos fallidos ─────────────────────────────────────────────────────────────────────────────────────
const NOW_ISO = "2026-11-10T12:00:00.000Z";
const invoice = (over = {}) => ({ id: "in_1", customer: "cus_1", customer_name: "Cliente 1", customer_email: "c1@x.com", subscription: "sub_1", amount_due: 30000, amount_remaining: 30000, currency: "usd", attempt_count: 1, next_payment_attempt: 1794398400, hosted_invoice_url: "https://invoice.stripe.com/i/abc", status: "open", ...over });
const withError = (code = "card_declined", message = "Tu tarjeta fue rechazada.") => ({ payment_intent: { last_payment_error: { decline_code: code, code: "card_declined", message } } });

describe("mergeFailure", () => {
  it("arma la fila con monto, intentos, próximo reintento, motivo y link", () => {
    const f = mergeFailure(null, invoice({ attempt_count: 2, ...withError("insufficient_funds") }), NOW_ISO);
    expect(f).toMatchObject({ invoiceId: "in_1", customerKey: "stripe:cus_1", subscriptionId: "stripe:sub_1", amountDue: 300, currency: "usd", attemptCount: 2, failureCode: "insufficient_funds", failureMessage: "Tu tarjeta fue rechazada.", hostedInvoiceUrl: "https://invoice.stripe.com/i/abc", status: "open", firstFailedAt: NOW_ISO, lastFailedAt: NOW_ISO, resolvedAt: null });
    expect(f.nextAttemptAt).toBe("2026-11-11T12:00:00.000Z");
  });
  it("un nuevo intento conserva la primera falla, suma intentos y no pierde el motivo si no viene", () => {
    const first = mergeFailure(null, invoice({ attempt_count: 1, ...withError() }), "2026-11-08T10:00:00.000Z");
    const second = mergeFailure(first, invoice({ attempt_count: 2 }), NOW_ISO);
    expect(second.firstFailedAt).toBe("2026-11-08T10:00:00.000Z");
    expect(second.lastFailedAt).toBe(NOW_ISO);
    expect(second.attemptCount).toBe(2);
    expect(second.failureCode).toBe("card_declined");
  });
  it("la primera falla no es posterior a la creación de la factura (al traer facturas viejas)", () => {
    const viejo = mergeFailure(null, invoice({ created: 1790000000 }), NOW_ISO);
    expect(viejo.firstFailedAt).toBe("2026-09-21T14:13:20.000Z");
    // si ya la teníamos registrada como "hoy", se corrige a la fecha real de la factura
    const corregido = mergeFailure({ ...viejo, firstFailedAt: NOW_ISO }, invoice({ created: 1790000000 }), NOW_ISO);
    expect(corregido.firstFailedAt).toBe("2026-09-21T14:13:20.000Z");
    // y nunca se adelanta a una falla anterior ya conocida
    expect(mergeFailure({ ...viejo, firstFailedAt: "2026-09-01T00:00:00.000Z" }, invoice({ created: 1790000000 }), NOW_ISO).firstFailedAt).toBe("2026-09-01T00:00:00.000Z");
  });
  it("factura pagada = recuperada (sin próximo reintento); anulada e incobrable tienen su estado", () => {
    const first = mergeFailure(null, invoice(), "2026-11-08T10:00:00.000Z");
    const paid = mergeFailure(first, invoice({ status: "paid", amount_remaining: 0 }), NOW_ISO);
    expect(paid).toMatchObject({ status: "recovered", nextAttemptAt: null, resolvedAt: NOW_ISO, lastFailedAt: "2026-11-08T10:00:00.000Z" });
    expect(mergeFailure(first, invoice({ status: "void" }), NOW_ISO).status).toBe("void");
    expect(mergeFailure(first, invoice({ status: "uncollectible" }), NOW_ISO).status).toBe("uncollectible");
  });
  it("API nueva de Stripe: la suscripción viene en parent.subscription_details; cliente como objeto", () => {
    const inv = invoice({ subscription: undefined, parent: { subscription_details: { subscription: "sub_9" } }, customer: { id: "cus_9" } });
    expect(invoiceSubscriptionId(inv)).toBe("stripe:sub_9");
    expect(mergeFailure(null, inv, NOW_ISO).customerKey).toBe("stripe:cus_9");
  });
  it("sin cliente o sin id no se puede registrar", () => {
    expect(mergeFailure(null, invoice({ customer: null }), NOW_ISO)).toBeNull();
    expect(mergeFailure(null, invoice({ id: undefined }), NOW_ISO)).toBeNull();
  });
});

describe("webhook de facturas", () => {
  const ev = (id, type, inv) => eventReq({ id, type, data: { object: inv } });
  it("invoice.payment_failed guarda la falla y el cliente, aun ANTES de la carga inicial (no toca el MRR)", async () => {
    const store = fakeStore(); store.st.baseline = false;
    const stripe = fakeStripe([], { getInvoice: async () => invoice({ attempt_count: 2, ...withError("insufficient_funds") }) });
    const res = await handle(await ev("e1", "invoice.payment_failed", invoice()), deps(store, stripe));
    expect(res.status).toBe(200);
    const f = store.st.failures.get("in_1");
    expect(f).toMatchObject({ customerKey: "stripe:cus_1", attemptCount: 2, failureCode: "insufficient_funds", status: "open" });
    expect(store.st.customers.get("stripe:cus_1")).toMatchObject({ name: "Cliente 1", email: "c1@x.com", source: "stripe" });
    expect(store.st.apply).toHaveLength(0);
  });
  it("si Stripe no devuelve la factura, se usa la del evento", async () => {
    const store = fakeStore();
    await handle(await ev("e1", "invoice.payment_failed", invoice()), deps(store, fakeStripe([], { getInvoice: async () => { throw new Error("Stripe 500"); } })));
    expect(store.st.failures.get("in_1")).toMatchObject({ amountDue: 300, status: "open" });
  });
  it("invoice.paid de una factura que había fallado → recuperada; de una que nunca falló → se ignora", async () => {
    const store = fakeStore(), stripe = fakeStripe([], { getInvoice: async () => invoice({ status: "paid", amount_remaining: 0 }) });
    await handle(await ev("e1", "invoice.payment_failed", invoice()), deps(store, fakeStripe()));
    await handle(await ev("e2", "invoice.paid", invoice({ status: "paid" })), deps(store, stripe));
    expect(store.st.failures.get("in_1")).toMatchObject({ status: "recovered", nextAttemptAt: null });
    expect(store.st.failures.get("in_1").resolvedAt).not.toBeNull();
    await handle(await ev("e3", "invoice.paid", invoice({ id: "in_otra", status: "paid" })), deps(store, stripe));
    expect(store.st.failures.has("in_otra")).toBe(false);
    expect(store.st.finished.at(-1)[1]).toEqual({ skipped: "sin_fallo_previo" });
  });
  it("anulada e incobrable cierran la falla", async () => {
    const store = fakeStore();
    await handle(await ev("e1", "invoice.payment_failed", invoice()), deps(store, fakeStripe()));
    await handle(await ev("e2", "invoice.marked_uncollectible", invoice({ status: "uncollectible" })), deps(store, fakeStripe([], { getInvoice: async () => invoice({ status: "uncollectible" }) })));
    expect(store.st.failures.get("in_1").status).toBe("uncollectible");
  });
  it("evento duplicado de factura no se procesa dos veces", async () => {
    const store = fakeStore();
    await handle(await ev("e1", "invoice.payment_failed", invoice()), deps(store, fakeStripe()));
    const again = await handle(await ev("e1", "invoice.payment_failed", invoice()), deps(store, fakeStripe()));
    expect(await again.json()).toEqual({ duplicate: true });
  });
});

// Cobro directo sin factura (alta de plan desde el backoffice): Stripe manda charge.failed y NO invoice.payment_failed.
const charge = (over = {}) => ({ id: "ch_1", customer: "cus_9", amount: 20000, currency: "usd", created: 1796069402, invoice: null, failure_code: "card_declined", failure_message: "Your card was declined.", outcome: { reason: "do_not_honor" }, billing_details: { name: null, email: null }, ...over });

describe("mergeChargeFailure", () => {
  it("arma la fila: monto, motivo del banco (outcome.reason) y fecha del cargo", () => {
    expect(mergeChargeFailure(null, charge(), NOW_ISO)).toMatchObject({ invoiceId: "ch_1", kind: "charge", customerKey: "stripe:cus_9", amountDue: 200, currency: "usd", attemptCount: 1, nextAttemptAt: null, failureCode: "do_not_honor", failureMessage: "Your card was declined.", hostedInvoiceUrl: null, status: "open", firstFailedAt: "2026-11-30T20:10:02.000Z", lastFailedAt: "2026-11-30T20:10:02.000Z", resolvedAt: null });
  });
  it("sin outcome usa failure_code", () => {
    expect(mergeChargeFailure(null, charge({ outcome: null }), NOW_ISO).failureCode).toBe("card_declined");
  });
  it("si el cargo pertenece a una factura se ignora (ya lo cubre invoice.payment_failed); sin cliente o sin id también", () => {
    expect(mergeChargeFailure(null, charge({ invoice: "in_1" }), NOW_ISO)).toBeNull();
    expect(mergeChargeFailure(null, charge({ customer: null }), NOW_ISO)).toBeNull();
    expect(mergeChargeFailure(null, charge({ id: undefined }), NOW_ISO)).toBeNull();
  });
  it("un evento repetido no pisa lo que ya teníamos (por ejemplo un descarte)", () => {
    const prev = { ...mergeChargeFailure(null, charge(), NOW_ISO), status: "void" };
    expect(mergeChargeFailure(prev, charge(), NOW_ISO)).toBe(prev);
  });
});

describe("webhook de cobros sin factura", () => {
  const ev = (id, type, ch) => eventReq({ id, type, data: { object: ch } });
  it("charge.failed sin factura se guarda como cobro rechazado y crea al cliente con el nombre que dice Stripe", async () => {
    const store = fakeStore(), stripe = fakeStripe([], { getCustomer: async () => ({ name: "Ana Pérez", email: "ana@x.com" }) });
    const res = await handle(await ev("e1", "charge.failed", charge()), deps(store, stripe));
    expect(res.status).toBe(200);
    expect(store.st.failures.get("ch_1")).toMatchObject({ kind: "charge", status: "open", amountDue: 200, customerKey: "stripe:cus_9" });
    expect(store.st.customers.get("stripe:cus_9")).toMatchObject({ name: "Ana Pérez", email: "ana@x.com" });
    expect(store.st.finished[0][1]).toEqual({ chargeId: "ch_1", status: "open" });
  });
  it("si Stripe no deja leer al cliente igual se guarda el cobro", async () => {
    const store = fakeStore(), stripe = fakeStripe([], { getCustomer: async () => { throw new Error("Stripe 403"); } });
    await handle(await ev("e1", "charge.failed", charge()), deps(store, stripe));
    expect(store.st.failures.get("ch_1").status).toBe("open");
  });
  it("charge.failed de una factura se ignora (lo cuenta invoice.payment_failed), sin duplicar", async () => {
    const store = fakeStore();
    const res = await handle(await ev("e1", "charge.failed", charge({ invoice: "in_1" })), deps(store, fakeStripe()));
    expect(res.status).toBe(200);
    expect(store.st.failures.size).toBe(0);
    expect(store.st.finished[0][1]).toEqual({ skipped: "tiene_factura" });
  });
  it("charge.succeeded del mismo cliente (posterior) marca como recuperados los rechazos sin factura; no toca los de otros clientes", async () => {
    const store = fakeStore();
    await handle(await ev("e1", "charge.failed", charge()), deps(store, fakeStripe()));
    await handle(await ev("e2", "charge.failed", charge({ id: "ch_otro", customer: "cus_otro" })), deps(store, fakeStripe()));
    const res = await handle(await ev("e3", "charge.succeeded", charge({ id: "ch_ok", created: 1796069402 + 600 })), deps(store, fakeStripe()));
    expect(res.status).toBe(200);
    expect(store.st.failures.get("ch_1").status).toBe("recovered");
    expect(store.st.failures.get("ch_otro").status).toBe("open");
    expect(store.st.finished.at(-1)[1]).toEqual({ recovered: 1 });
  });
  it("un cobro exitoso ANTERIOR al rechazo no lo cierra", async () => {
    const store = fakeStore();
    await handle(await ev("e1", "charge.failed", charge()), deps(store, fakeStripe()));
    await handle(await ev("e2", "charge.succeeded", charge({ id: "ch_viejo", created: 1796069402 - 3600 })), deps(store, fakeStripe()));
    expect(store.st.failures.get("ch_1").status).toBe("open");
  });
  it("el pull nocturno no vuelve a consultar en Stripe los cobros sin factura", async () => {
    const store = fakeStore();
    store.st.failures.set("ch_1", { ...mergeChargeFailure(null, charge(), NOW_ISO) });
    const asked = [];
    const stripe = fakeStripe([], { getInvoice: async (id) => { asked.push(id); return null; } });
    await handle(cronReq("pull"), deps(store, stripe));
    expect(asked).not.toContain("ch_1");
    expect(store.st.failures.get("ch_1").status).toBe("open");
  });
});

describe("pull de facturas abiertas", () => {
  it("trae solo las abiertas con intentos fallidos y cierra las que ya no están abiertas", async () => {
    const store = fakeStore();
    store.st.failures.set("in_vieja", { invoiceId: "in_vieja", customerKey: "stripe:cus_v", status: "open", attemptCount: 3, amountDue: 50, currency: "usd", firstFailedAt: "2026-10-01T00:00:00.000Z", lastFailedAt: "2026-10-05T00:00:00.000Z", nextAttemptAt: null, failureCode: null, failureMessage: null, hostedInvoiceUrl: null, subscriptionId: null, resolvedAt: null });
    const getInvoiceCalls = [];
    const stripe = fakeStripe([], {
      async *listOpenInvoices() { yield invoice({ id: "in_a", attempt_count: 1 }); yield invoice({ id: "in_b", attempt_count: 0 }); },
      getInvoice: async (id) => { getInvoiceCalls.push(id); return id === "in_vieja" ? invoice({ id: "in_vieja", customer: "cus_v", status: "paid" }) : invoice({ id }); },
    });
    const r = await (await handle(cronReq("pull"), deps(store, stripe))).json();
    expect(r.openFailures).toBe(1);
    expect(getInvoiceCalls).not.toContain("in_a");              // el listado ya trae la factura: no se vuelve a pedir
    expect(store.st.failures.has("in_a")).toBe(true);
    expect(store.st.failures.has("in_b")).toBe(false);          // todavía sin intento de cobro
    expect(store.st.failures.get("in_vieja").status).toBe("recovered");
  });
});

describe("baja involuntaria", () => {
  it("guarda el motivo de cancelación de Stripe", () => {
    expect(normalizeStripeSub({ ...stripeSub("s", "c", [[price("p", 100)]]), cancellation_details: { reason: "payment_failed" } }).cancelReason).toBe("payment_failed");
    expect(normalizeStripeSub(stripeSub("s", "c", [[price("p", 100)]])).cancelReason).toBeNull();
  });
});

// ── Próximo cobro ──────────────────────────────────────────────────────────────────────────────────
describe("próximo cobro (periodEndOf / normalizeStripeSub)", () => {
  const SEC = 1796083200; // 2026-12-01T00:00:00Z
  const ISO = "2026-12-01T00:00:00.000Z";
  it("API clásica: current_period_end en la suscripción", () => {
    expect(periodEndOf({ ...stripeSub("s", "c", [[price("p", 100)]]), current_period_end: SEC })).toBe(ISO);
  });
  it("API nueva: current_period_end en cada ítem (se toma el más próximo)", () => {
    const s = stripeSub("s", "c", [[price("p", 100)], [price("q", 100)]]);
    s.items.data[0].current_period_end = SEC + 86400;
    s.items.data[1].current_period_end = SEC;
    expect(periodEndOf(s)).toBe(ISO);
  });
  it("en prueba el próximo cobro es cuando termina la prueba", () => {
    expect(periodEndOf({ ...stripeSub("s", "c", [[price("p", 100)]], { status: "trialing" }), current_period_end: SEC + 999999, trial_end: SEC })).toBe(ISO);
  });
  it("canceladas e impagas no tienen próximo cobro; sin dato tampoco (no se inventa)", () => {
    expect(periodEndOf({ ...stripeSub("s", "c", [[price("p", 100)]], { status: "canceled" }), current_period_end: SEC })).toBeNull();
    expect(periodEndOf({ ...stripeSub("s", "c", [[price("p", 100)]], { status: "unpaid" }), current_period_end: SEC })).toBeNull();
    expect(periodEndOf(stripeSub("s", "c", [[price("p", 100)]]))).toBeNull();
    expect(periodEndOf({ ...stripeSub("s", "c", [[price("p", 100)]]), current_period_end: "x" })).toBeNull();
  });
  it("past_due conserva la fecha (Stripe sigue reintentando)", () => {
    expect(periodEndOf({ ...stripeSub("s", "c", [[price("p", 100)]], { status: "past_due" }), current_period_end: SEC })).toBe(ISO);
  });
  it("normalizeStripeSub guarda la fecha y la cancelación al final del período (o con fecha de cancelación)", () => {
    const base = { ...stripeSub("s", "c", [[price("p", 100)]]), current_period_end: SEC };
    expect(normalizeStripeSub(base)).toMatchObject({ currentPeriodEnd: ISO, cancelAtPeriodEnd: false });
    expect(normalizeStripeSub({ ...base, cancel_at_period_end: true }).cancelAtPeriodEnd).toBe(true);
    expect(normalizeStripeSub({ ...base, cancel_at: SEC }).cancelAtPeriodEnd).toBe(true);
    expect(normalizeStripeSub({ ...base, status: "canceled", cancel_at_period_end: true })).toMatchObject({ currentPeriodEnd: null, cancelAtPeriodEnd: false });
  });
  it("el webhook de baja limpia la fecha de la suscripción cancelada", async () => {
    const store = fakeStore();
    store.st.plans.set("pa", { countsInMrr: true });
    store.st.subs.set("stripe:sub_1", { id: "stripe:sub_1", customerKey: "stripe:cus_1", source: "stripe", status: "active", currency: "usd", items: [{ priceId: "pa", unitAmount: 10000, quantity: 1, interval: "month", intervalCount: 1 }], discount: null, currentPeriodEnd: ISO, cancelAtPeriodEnd: true });
    const res = await handle(await eventReq(evt("e1", "customer.subscription.deleted", "sub_1")), deps(store, fakeStripe([])));
    expect(res.status).toBe(200);
    expect(store.st.subs.get("stripe:sub_1")).toMatchObject({ status: "canceled", currentPeriodEnd: null, cancelAtPeriodEnd: false });
  });
  it("una renovación (el webhook relee la suscripción) actualiza la fecha del próximo cobro", async () => {
    const store = fakeStore();
    store.st.plans.set("pa", { countsInMrr: true });
    const renovada = { ...stripeSub("sub_1", "cus_1", [[price("pa", 10000)]]), current_period_end: SEC + 30 * 86400 };
    const res = await handle(await eventReq(evt("e2", "customer.subscription.updated", "sub_1")), deps(store, fakeStripe([renovada])));
    expect(res.status).toBe(200);
    expect(store.st.subs.get("stripe:sub_1").currentPeriodEnd).toBe("2026-12-31T00:00:00.000Z");
  });
});

describe("pagos sueltos (facturas pagadas sin suscripción)", () => {
  const paid = (over = {}) => ({ id: "in_1", number: "ABC-001", customer: "cus_angelo", customer_name: "Angelo Miraglia", customer_email: "angelo@x.com", amount_paid: 18000, currency: "USD", status_transitions: { paid_at: Date.UTC(2026, 10, 28, 15, 0, 0) / 1000 }, lines: { data: [{ description: "spicy-miraglia" }] }, hosted_invoice_url: "https://inv/1", subscription: null, ...over });
  const stripeWith = (list) => fakeStripe([], { async *listPaidInvoices() { for (const i of list) yield i; } });
  const dep = (stripe, over = {}) => deps(fakeStore(), stripe, { isAdmin: async () => true, ...over });

  it("lista las facturas pagadas sin suscripción con cliente, monto y fecha de pago en hora argentina", async () => {
    const res = await handle(adminReq("oneoff", {}), dep(stripeWith([paid()])));
    const { invoices } = await res.json();
    expect(invoices).toEqual([{ invoiceId: "in_1", number: "ABC-001", customerId: "cus_angelo", customerKey: "stripe:cus_angelo", name: "Angelo Miraglia", email: "angelo@x.com", amount: 180, currency: "usd", paidAt: "2026-11-28", description: "spicy-miraglia", url: "https://inv/1" }]);
  });
  it("deja afuera las de suscripción (API clásica y nueva), las de monto 0 y ordena la más reciente primero", async () => {
    const list = [
      paid({ id: "in_sub", subscription: "sub_1" }),
      paid({ id: "in_sub2", subscription: null, parent: { subscription_details: { subscription: "sub_2" } } }),
      paid({ id: "in_cero", amount_paid: 0 }),
      paid({ id: "in_vieja", status_transitions: { paid_at: Date.UTC(2026, 9, 1, 15) / 1000 } }),
      paid({ id: "in_nueva", status_transitions: { paid_at: Date.UTC(2026, 10, 20, 15) / 1000 } }),
    ];
    const { invoices } = await (await handle(adminReq("oneoff", {}), dep(stripeWith(list)))).json();
    expect(invoices.map((i) => i.invoiceId)).toEqual(["in_nueva", "in_vieja"]);
  });
  it("usa la fecha de creación si la factura no trae la de pago, y acepta el cliente como objeto", async () => {
    const [p] = await listOneOffPayments({ stripe: stripeWith([paid({ status_transitions: {}, created: Date.UTC(2026, 10, 3, 15) / 1000, customer: { id: "cus_z" } })]), now: () => new Date("2026-12-03T12:00:00Z") });
    expect(p.paidAt).toBe("2026-11-03");
    expect(p.customerKey).toBe("stripe:cus_z");
  });
  it("pide a Stripe solo los últimos días pedidos (90 por defecto, entre 7 y 365)", async () => {
    const seen = [];
    const stripe = fakeStripe([], { async *listPaidInvoices(since) { seen.push(since); } });
    const now = () => new Date("2026-12-03T00:00:00Z"), base = Math.floor(now().getTime() / 1000);
    await listOneOffPayments({ stripe, now });
    await listOneOffPayments({ stripe, now }, 1);
    await listOneOffPayments({ stripe, now }, 9999);
    expect(seen).toEqual([base - 90 * 86400, base - 7 * 86400, base - 365 * 86400]);
  });
  it("solo un admin logueado puede pedirla: sin sesión o con el secret del cron → 403", async () => {
    const stripe = stripeWith([paid()]);
    expect((await handle(adminReq("oneoff", {}), deps(fakeStore(), stripe))).status).toBe(403);
    expect((await handle(cronReq("oneoff", {}), deps(fakeStore(), stripe))).status).toBe(403);
  });
});

describe("cobros exitosos del período (ruta payments)", () => {
  const T = (iso) => Math.floor(Date.parse(iso) / 1000);
  const charge = (o = {}) => ({ id: "ch_1", status: "succeeded", paid: true, created: T("2026-11-28T15:00:00Z"), amount: 18000, amount_captured: 18000, amount_refunded: 0, currency: "USD", customer: { id: "cus_a", name: "Angelo", email: "a@x.com" }, invoice: null, description: "Alta plan Pro", receipt_url: "https://r/1", ...o });
  const stripeWith = (list, calls = []) => fakeStripe([], { async *listCharges(lo, hi) { calls.push([lo, hi]); for (const c of list) yield c; } });
  const ctxOf = (stripe) => ({ store: fakeStore(), stripe, now: () => new Date("2026-12-03T12:00:00Z"), coupons: new Map(), known: null });

  it("clasifica: con factura de suscripción, factura suelta y cobro directo sin factura", async () => {
    const list = [
      charge({ id: "ch_sub", invoice: { id: "in_1", subscription: "sub_1" } }),
      charge({ id: "ch_new", invoice: { id: "in_2", parent: { subscription_details: { subscription: "sub_2" } } } }),
      charge({ id: "ch_fac", invoice: { id: "in_3", subscription: null } }),
      charge({ id: "ch_dir" }),
      charge({ id: "ch_str", invoice: "in_4" }),
    ];
    const { payments } = await listPayments(ctxOf(stripeWith(list)), "2026-11-01", "2026-11-30");
    expect(Object.fromEntries(payments.map((p) => [p.chargeId, p.kind]))).toEqual({ ch_sub: "suscripcion", ch_new: "suscripcion", ch_fac: "factura", ch_dir: "directo", ch_str: "factura" });
    expect(payments.find((p) => p.chargeId === "ch_sub").subscriptionId).toBe("stripe:sub_1");
  });
  it("con la API nueva (el cobro no trae el campo invoice) deduce el tipo por el recibo y la descripción", async () => {
    const sinCampo = (o) => { const c = charge(o); delete c.invoice; return c; };
    const list = [
      sinCampo({ id: "ch_s", receipt_url: "https://pay.stripe.com/receipts/invoices/ABC?s=ap", description: "Subscription update" }),
      sinCampo({ id: "ch_f", receipt_url: "https://pay.stripe.com/receipts/invoices/DEF?s=ap", description: "Payment for Invoice" }),
      sinCampo({ id: "ch_d", receipt_url: "https://pay.stripe.com/receipts/payment/XYZ?s=ap", description: null }),
    ];
    const { payments } = await listPayments(ctxOf(stripeWith(list)), "2026-11-01", "2026-11-30");
    expect(Object.fromEntries(payments.map((p) => [p.chargeId, p.kind]))).toEqual({ ch_s: "suscripcion", ch_f: "factura", ch_d: "directo" });
  });
  it("trae cliente, monto, devolución y fecha en hora argentina; deja afuera los que no salieron", async () => {
    const list = [charge({ amount_refunded: 5000, disputed: true }), charge({ id: "ch_fail", status: "failed", paid: false }), charge({ id: "ch_pend", status: "pending", paid: false })];
    const { payments, truncated } = await listPayments(ctxOf(stripeWith(list)), "2026-11-01", "2026-11-30");
    expect(truncated).toBe(false);
    expect(payments).toEqual([{ chargeId: "ch_1", paidAt: "2026-11-28", paidTs: "2026-11-28T15:00:00.000Z", customerId: "cus_a", customerKey: "stripe:cus_a", name: "Angelo", email: "a@x.com", amount: 180, refunded: 50, currency: "usd", kind: "directo", invoiceId: null, subscriptionId: null, description: "Alta plan Pro", receiptUrl: "https://r/1", disputed: true }]);
  });
  it("sin cliente expandido usa los datos de facturación del cobro", async () => {
    const { payments } = await listPayments(ctxOf(stripeWith([charge({ customer: "cus_z", billing_details: { name: "Zeta", email: "z@x.com" } })])), "2026-11-01", "2026-11-30");
    expect(payments[0]).toMatchObject({ customerKey: "stripe:cus_z", name: "Zeta", email: "z@x.com" });
  });
  it("el rango pedido es de día completo en Buenos Aires (03:00 UTC a 03:00 UTC del día siguiente)", async () => {
    const calls = [];
    await listPayments(ctxOf(stripeWith([], calls)), "2026-11-01", "2026-11-30");
    expect(calls).toEqual([[T("2026-11-01T03:00:00Z"), T("2026-12-01T03:00:00Z")]]);
  });
  it("ordena con el más reciente primero", async () => {
    const { payments } = await listPayments(ctxOf(stripeWith([charge({ id: "a", created: T("2026-11-02T10:00:00Z") }), charge({ id: "b", created: T("2026-11-20T10:00:00Z") })])), "2026-11-01", "2026-11-30");
    expect(payments.map((p) => p.chargeId)).toEqual(["b", "a"]);
  });
  it("fechas inválidas, al revés o de más de 400 días → fechas_invalidas", async () => {
    const ctx = ctxOf(stripeWith([]));
    for (const [f, t] of [["x", "2026-11-30"], ["2026-11-30", "2026-11-01"], ["2025-01-01", "2026-12-01"], [undefined, undefined]]) await expect(listPayments(ctx, f, t)).rejects.toThrow("fechas_invalidas");
  });
  it("por la ruta: solo admin; sin fechas devuelve 400", async () => {
    const stripe = stripeWith([charge()]);
    expect((await handle(cronReq("payments", { from: "2026-11-01", to: "2026-11-30" }), deps(fakeStore(), stripe))).status).toBe(403);
    const ok = await handle(adminReq("payments", { from: "2026-11-01", to: "2026-11-30" }), deps(fakeStore(), stripe, { isAdmin: async () => true }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).payments.length).toBe(1);
    const bad = await handle(adminReq("payments", {}), deps(fakeStore(), stripe, { isAdmin: async () => true }));
    expect(bad.status).toBe(400);
  });
});
