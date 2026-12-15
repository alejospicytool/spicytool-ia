import { describe, it, expect, vi } from "vitest";
import { makePushNotifier, messageFor, messageForFailure, messageForPlan, messageForMention, linkFor } from "./pushNotify.js";

const NOW = Date.parse("2026-11-30T18:00:00Z");
const APP = "https://app.test";
const asg = (o = {}) => ({ id: "ea1", entity_type: "ticket", entity_id: "tk1", user_id: "u1", assigned_by: "u9", created_at: "2026-11-30T17:59:00Z", ...o });

function fakeStore({ assignments = [asg()], subs = [{ endpoint: "https://fcm.googleapis.com/a", user_id: "u1", p256dh: "p", auth: "a" }], sent = [], titles = {} } = {}) {
  const s = {
    configured: true, sent: new Set(sent), subs,
    listRecentAssignments: vi.fn(async () => assignments),
    listPushSent: vi.fn(async (ids) => ids.filter((i) => s.sent.has(i))),
    markPushSent: vi.fn(async (ids) => { ids.forEach((i) => s.sent.add(i)); }),
    listSubscriptions: vi.fn(async (uids) => s.subs.filter((x) => uids.includes(x.user_id))),
    deleteSubscription: vi.fn(async () => {}), saveSubscription: vi.fn(async () => {}),
    listTitles: vi.fn(async (table, ids) => ids.map((id) => ({ id, ...(titles[table + ":" + id] || { title: "Algo" }) }))),
  };
  return s;
}
const fakeWebpush = (result = { ok: true, status: 201, gone: false }) => ({ configured: true, publicKey: "PUB", send: vi.fn(async () => result) });
const make = (store, webpush) => makePushNotifier({ store, webpush, appUrl: APP + "/", now: () => NOW, log: () => {} });

describe("messageFor", () => {
  it("ticket normal, bloqueante, tarea de dev, tarea y seguimiento dicen lo que corresponde y llevan al link", () => {
    expect(messageFor(asg(), { title: "No anda el login", category: "Consulta" }, APP)).toMatchObject({ title: "Te asignaron un ticket", body: "No anda el login", url: `${APP}/?ticket=tk1` });
    expect(messageFor(asg(), { title: "Caído", category: "Bloqueante" }, APP).title).toBe("🚨 Ticket bloqueante asignado");
    expect(messageFor(asg({ entity_type: "dev_task", entity_id: "d1" }), { title: "Bug" }, APP)).toMatchObject({ title: "Te asignaron una tarea de dev", url: `${APP}/?devtask=d1` });
    expect(messageFor(asg({ entity_type: "task", entity_id: "t1" }), { title: "Informe" }, APP)).toMatchObject({ title: "Te asignaron una tarea", url: `${APP}/?task=t1` });
    expect(messageFor(asg({ entity_type: "task", entity_id: "t1" }), { title: "Seguimiento: Inmobiliaria Sol", source: "followup" }, APP)).toMatchObject({ title: "Te toca contactar a un cliente", body: "Inmobiliaria Sol" });
  });
  it("si la cosa ya no existe, igual avisa", () => {
    expect(messageFor(asg(), undefined, APP).body).toBe("(sin título)");
  });
  it("el link no duplica barras y escapa el id", () => {
    expect(linkFor("https://x.test//", "task", "a b")).toBe("https://x.test/?task=a%20b");
  });
});

describe("makePushNotifier", () => {
  it("sin claves o sin servidor configurado no hace nada", async () => {
    expect((await makePushNotifier({ store: { configured: true }, webpush: { configured: false } }).run()).skipped).toBe(true);
    expect((await makePushNotifier({ store: { configured: false }, webpush: { configured: true } }).run()).skipped).toBe(true);
  });

  it("avisa a la persona asignada en cada uno de sus dispositivos, con el título de lo asignado", async () => {
    const store = fakeStore({ subs: [{ endpoint: "https://fcm.googleapis.com/a", user_id: "u1", p256dh: "p", auth: "a" }, { endpoint: "https://web.push.apple.com/b", user_id: "u1", p256dh: "p2", auth: "a2" }], titles: { "tickets:tk1": { title: "Login roto", category: "Bloqueante" } } });
    const wp = fakeWebpush();
    const r = await make(store, wp).run();
    expect(r).toMatchObject({ assignments: 1, sent: 2, failed: 0 });
    expect(wp.send).toHaveBeenCalledTimes(2);
    expect(wp.send.mock.calls[0][0]).toEqual({ endpoint: "https://fcm.googleapis.com/a", keys: { p256dh: "p", auth: "a" } });
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "🚨 Ticket bloqueante asignado", body: "Login roto", url: `${APP}/?ticket=tk1` });
  });

  it("cada asignación se avisa una sola vez, aunque corra dos veces", async () => {
    const store = fakeStore(), wp = fakeWebpush(), n = make(store, wp);
    await n.run(); const r2 = await n.run();
    expect(wp.send).toHaveBeenCalledTimes(1);
    expect(r2.assignments).toBe(0);
  });

  it("se anota ANTES de mandar: si el envío falla, no se reintenta (mejor perder uno que repetirlo)", async () => {
    const store = fakeStore(), wp = fakeWebpush({ ok: false, status: 500, gone: false }), n = make(store, wp);
    expect((await n.run()).failed).toBe(1);
    await n.run();
    expect(wp.send).toHaveBeenCalledTimes(1);
  });

  it("no avisa de lo que se asignó uno mismo, pero sí de lo que asigna el sistema (sin assigned_by)", async () => {
    const store = fakeStore({ assignments: [asg({ id: "a1", assigned_by: "u1" }), asg({ id: "a2", entity_id: "tk2", assigned_by: null })] });
    const wp = fakeWebpush();
    await make(store, wp).run();
    expect(wp.send).toHaveBeenCalledTimes(1);
    expect(wp.send.mock.calls[0][1].url).toContain("tk2");
    expect(store.sent.has("a1")).toBe(true); // igual se anota, para no volver a mirarla
  });

  it("si una persona no tiene dispositivos, no se manda nada pero la asignación queda anotada (no le llega de golpe lo viejo al activar)", async () => {
    const store = fakeStore({ subs: [] }), wp = fakeWebpush();
    await make(store, wp).run();
    expect(wp.send).not.toHaveBeenCalled();
    expect(store.sent.has("ea1")).toBe(true);
  });

  it("más de 3 de golpe → un solo aviso resumen por dispositivo", async () => {
    const store = fakeStore({ assignments: ["a", "b", "c", "d", "e"].map((x) => asg({ id: "ea-" + x, entity_id: "t-" + x })) }), wp = fakeWebpush();
    await make(store, wp).run();
    expect(wp.send).toHaveBeenCalledTimes(1);
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "Te asignaron 5 cosas nuevas", tag: "asig-resumen" });
  });

  it("cada persona recibe solo lo suyo", async () => {
    const store = fakeStore({ assignments: [asg({ id: "a1", user_id: "u1" }), asg({ id: "a2", user_id: "u2", entity_id: "tk2" })], subs: [{ endpoint: "https://fcm.googleapis.com/1", user_id: "u1", p256dh: "p", auth: "a" }, { endpoint: "https://fcm.googleapis.com/2", user_id: "u2", p256dh: "p", auth: "a" }] });
    const wp = fakeWebpush();
    await make(store, wp).run();
    const byEndpoint = Object.fromEntries(wp.send.mock.calls.map(([sub, m]) => [sub.endpoint, m.url]));
    expect(byEndpoint["https://fcm.googleapis.com/1"]).toContain("tk1");
    expect(byEndpoint["https://fcm.googleapis.com/2"]).toContain("tk2");
  });

  it("borra el dispositivo que ya no existe (410) y cuenta lo que quedó", async () => {
    const store = fakeStore(), wp = fakeWebpush({ ok: false, status: 410, gone: true });
    const r = await make(store, wp).run();
    expect(store.deleteSubscription).toHaveBeenCalledWith("https://fcm.googleapis.com/a");
    expect(r).toMatchObject({ failed: 1, removed: 1 });
  });

  it("dos corridas a la vez no se pisan", async () => {
    const store = fakeStore(), wp = fakeWebpush(), n = make(store, wp);
    await Promise.all([n.run(), n.run(), n.run()]);
    expect(wp.send).toHaveBeenCalledTimes(1);
  });

  it("solo mira asignaciones de los últimos 30 minutos", async () => {
    const store = fakeStore();
    await make(store, fakeWebpush()).run();
    expect(store.listRecentAssignments).toHaveBeenCalledWith(new Date(NOW - 30 * 60_000).toISOString());
  });

  it("suscribir y desuscribir pasan por la persona que lo pide", async () => {
    const store = fakeStore(), n = make(store, fakeWebpush());
    await n.subscribe("u7", { endpoint: "https://fcm.googleapis.com/z", keys: { p256dh: "p", auth: "a" } }, "Mozilla/5.0");
    expect(store.saveSubscription).toHaveBeenCalledWith({ endpoint: "https://fcm.googleapis.com/z", userId: "u7", p256dh: "p", auth: "a", userAgent: "Mozilla/5.0" });
    await n.unsubscribe("u7", "https://fcm.googleapis.com/z");
    expect(store.deleteSubscription).toHaveBeenCalledWith("https://fcm.googleapis.com/z", "u7");
  });

  it("sendTest manda a todos los dispositivos de esa persona y cuenta", async () => {
    const store = fakeStore(), wp = fakeWebpush();
    expect(await make(store, wp).sendTest("u1")).toEqual({ ok: true, sent: 1, devices: 1 });
    expect(await make(store, wp).sendTest("nadie")).toEqual({ ok: false, sent: 0, devices: 0 });
  });
});

// ── Cobros rechazados (rev_payment_failures) ────────────────────────────────────────────────────────────
const fail = (o = {}) => ({ invoice_id: "ch_1", customer_key: "stripe:cus_1", kind: "charge", amount_due: 200, currency: "usd", failure_code: "do_not_honor", failure_message: null, first_failed_at: "2026-11-30T17:10:00Z", ...o });
function failStore({ failures = [fail()], live = ["stripe:cus_1"], customers = [{ key: "stripe:cus_1", name: "Ana Pérez", email: "ana@x.com", company_id: "co1" }], followup = [], admins = ["adm"], subs } = {}) {
  const s = fakeStore({ assignments: [], subs: subs || [{ endpoint: "https://fcm.googleapis.com/adm", user_id: "adm", p256dh: "p", auth: "a" }, { endpoint: "https://fcm.googleapis.com/resp", user_id: "resp", p256dh: "p", auth: "a" }] });
  s.pending = failures;
  s.listFailuresToNotify = vi.fn(async () => s.pending);
  s.markFailuresNotified = vi.fn(async (ids) => { s.pending = s.pending.filter((f) => !ids.includes(f.invoice_id)); });
  s.listLiveCustomerKeys = vi.fn(async () => live);
  s.listRevCustomers = vi.fn(async () => customers);
  s.listFollowup = vi.fn(async () => followup);
  s.listAdminIds = vi.fn(async () => admins);
  return s;
}
const toWho = (wp) => wp.send.mock.calls.map((c) => c[0].endpoint.split("/").pop());

describe("messageForFailure", () => {
  it("cobro sin factura y factura fallida dicen distinto, con cliente, monto, motivo y link a Pagos fallidos", () => {
    expect(messageForFailure(fail(), "Ana Pérez", APP + "/")).toMatchObject({ title: "⚠️ Cobro rechazado", body: "Ana Pérez · 200 USD · El banco no autorizó", url: `${APP}/?cobros=1`, tag: "cobro-ch_1" });
    expect(messageForFailure(fail({ kind: "invoice", invoice_id: "in_1", failure_code: "insufficient_funds", amount_due: 300 }), "", APP).title).toBe("⚠️ Pago fallido");
    expect(messageForFailure(fail({ failure_code: null, failure_message: "Tarjeta vencida." }), "", APP).body).toBe("Un cliente · 200 USD · Tarjeta vencida.");
  });
});

describe("avisos de cobros rechazados", () => {
  it("avisa a los admins y al responsable de Seguimiento del cliente, una sola vez", async () => {
    const store = failStore({ followup: [{ company_id: "co1", responsable_id: "resp" }] }), wp = fakeWebpush(), n = make(store, wp);
    const r = await n.run();
    expect(r).toMatchObject({ cobros: 1, sent: 2 });
    expect(toWho(wp).sort()).toEqual(["adm", "resp"]);
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "⚠️ Cobro rechazado", body: "Ana Pérez · 200 USD · El banco no autorizó" });
    await n.run();
    expect(wp.send).toHaveBeenCalledTimes(2);                                   // la segunda corrida no repite
  });
  it("si el cliente no tiene responsable avisa solo a los admins; un responsable dado de baja no cuenta", async () => {
    const store = failStore({ followup: [{ company_id: "co1", responsable_id: "resp", baja_en: "2026-11-01" }] }), wp = fakeWebpush();
    await make(store, wp).run();
    expect(toWho(wp)).toEqual(["adm"]);
  });
  it("una factura de un cliente SIN suscripción viva no avisa (pero se marca para no volver a mirarla)", async () => {
    const store = failStore({ failures: [fail({ invoice_id: "in_x", kind: "invoice" })], live: [] }), wp = fakeWebpush();
    const r = await make(store, wp).run();
    expect(r.cobros).toBe(0); expect(wp.send).not.toHaveBeenCalled();
    expect(store.markFailuresNotified).toHaveBeenCalledWith(["in_x"]);
  });
  it("un fallo con la primera falla de hace más de 3 días no se avisa (no es una novedad)", async () => {
    const store = failStore({ failures: [fail({ first_failed_at: "2026-11-20T10:00:00Z" })] }), wp = fakeWebpush();
    expect((await make(store, wp).run()).cobros).toBe(0);
    expect(wp.send).not.toHaveBeenCalled();
  });
  it("más de 3 de golpe → un solo aviso resumen por persona", async () => {
    const failures = [1, 2, 3, 4].map((i) => fail({ invoice_id: "ch_" + i }));
    const store = failStore({ failures }), wp = fakeWebpush();
    await make(store, wp).run();
    expect(wp.send).toHaveBeenCalledTimes(1);
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "⚠️ 4 cobros rechazados", url: `${APP}/?cobros=1` });
  });
  it("lo marca como avisado ANTES de mandar", async () => {
    const store = failStore(), order = [];
    store.markFailuresNotified = vi.fn(async () => { order.push("marca"); });
    const wp = fakeWebpush(); wp.send = vi.fn(async () => { order.push("envio"); return { ok: true, status: 201, gone: false }; });
    await make(store, wp).run();
    expect(order[0]).toBe("marca");
  });
  it("si falla la consulta de cobros, los avisos de asignaciones siguen funcionando", async () => {
    const store = failStore(); store.listFailuresToNotify = vi.fn(async () => { throw new Error("Supabase 500"); });
    store.listRecentAssignments = vi.fn(async () => [asg({ user_id: "adm" })]);
    const wp = fakeWebpush();
    const r = await make(store, wp).run();
    expect(r).toMatchObject({ assignments: 1, sent: 1, cobros: 0 });
  });
});

// ── Precios nuevos sin clasificar (rev_plans) ───────────────────────────────────────────────────────────
const plan = (o = {}) => ({ price_id: "price_new", name: "Pro promo", created_at: "2026-11-30T17:59:00Z", ...o });
const liveSub = (priceId, key = "stripe:a", unit = 30000) => ({ id: "s_" + key, customer_key: key, status: "active", currency: "usd", items: [{ priceId, unitAmount: unit, quantity: 1, interval: "month", intervalCount: 1 }] });
function planStore({ plans = [plan()], subs = [liveSub("price_new")], admins = ["adm"] } = {}) {
  const s = fakeStore({ assignments: [], subs: [{ endpoint: "https://fcm.googleapis.com/adm", user_id: "adm", p256dh: "p", auth: "a" }] });
  s.pending = plans;
  s.listPlansToNotify = vi.fn(async () => s.pending);
  s.markPlansNotified = vi.fn(async (ids) => { s.pending = s.pending.filter((p) => !ids.includes(p.price_id)); });
  s.listLiveSubs = vi.fn(async () => subs);
  s.listAdminIds = vi.fn(async () => admins);
  return s;
}

describe("messageForPlan", () => {
  it("dice qué precio es, cuántos clientes lo usan y cuánto sumaría, y lleva a Métricas → Planes", () => {
    expect(messageForPlan({ priceId: "price_new", name: "Pro promo", customers: 2, monthly: 600, currency: "USD" }, APP + "/")).toMatchObject({ title: "⚠️ Precio nuevo sin clasificar", body: "Pro promo · 2 clientes · USD 600/mes · no suma al MRR hasta que lo clasifiques", url: `${APP}/?planes=1`, tag: "plan-price_new" });
    expect(messageForPlan({ priceId: "x", name: "A", customers: 1, monthly: 100, currency: "USD" }, APP).body).toContain("1 cliente ·");
  });
});

describe("avisos de precios nuevos sin clasificar", () => {
  it("avisa a los admins de un precio nuevo que ya tiene clientes, una sola vez", async () => {
    const store = planStore(), wp = fakeWebpush(), n = make(store, wp);
    const r = await n.run();
    expect(r).toMatchObject({ planes: 1, sent: 1 });
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "⚠️ Precio nuevo sin clasificar", body: "Pro promo · 1 cliente · USD 300/mes · no suma al MRR hasta que lo clasifiques" });
    await n.run();
    expect(wp.send).toHaveBeenCalledTimes(1);
  });
  it("un precio nuevo que ya suma como SaaS ('a revisar') avisa que hay que confirmarlo, no que está sin clasificar", async () => {
    const store = planStore({ plans: [plan({ por_revisar: true })] }), wp = fakeWebpush();
    const r = await make(store, wp).run();
    expect(r).toMatchObject({ planes: 1, sent: 1 });
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "🏷️ Precio nuevo a revisar", body: "Pro promo · 1 cliente · USD 300/mes · ya suma al MRR como SaaS, confirmalo en Planes", url: `${APP}/?planes=1` });
  });
  it("un precio recién creado sin clientes todavía se espera (no se marca); pasados 10 minutos sin uso se marca sin avisar", async () => {
    const young = planStore({ plans: [plan({ created_at: "2026-11-30T17:58:30Z" })], subs: [] }), wp = fakeWebpush();
    expect((await make(young, wp).run()).planes).toBe(0);
    expect(young.markPlansNotified).not.toHaveBeenCalled();
    const old = planStore({ plans: [plan({ created_at: "2026-11-30T17:40:00Z" })], subs: [] });
    expect((await make(old, wp).run()).planes).toBe(0);
    expect(old.markPlansNotified).toHaveBeenCalledWith(["price_new"]);
    expect(wp.send).not.toHaveBeenCalled();
  });
  it("un precio de hace más de 3 días no es una novedad: se marca sin avisar", async () => {
    const store = planStore({ plans: [plan({ created_at: "2026-11-20T10:00:00Z" })] }), wp = fakeWebpush();
    expect((await make(store, wp).run()).planes).toBe(0);
    expect(wp.send).not.toHaveBeenCalled();
  });
  it("más de 3 de golpe → un solo aviso resumen", async () => {
    const plans = [1, 2, 3, 4].map((i) => plan({ price_id: "price_" + i, name: "P" + i }));
    const subs = plans.map((p, i) => liveSub(p.price_id, "stripe:" + i));
    const wp = fakeWebpush();
    await make(planStore({ plans, subs }), wp).run();
    expect(wp.send).toHaveBeenCalledTimes(1);
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "🏷️ 4 precios nuevos para revisar", url: `${APP}/?planes=1` });
  });
  it("lo marca como avisado ANTES de mandar; y si falla la consulta, los demás avisos siguen", async () => {
    const store = planStore(), order = [];
    store.markPlansNotified = vi.fn(async () => { order.push("marca"); });
    const wp = fakeWebpush(); wp.send = vi.fn(async () => { order.push("envio"); return { ok: true, status: 201, gone: false }; });
    await make(store, wp).run();
    expect(order[0]).toBe("marca");
    const broken = planStore(); broken.listPlansToNotify = vi.fn(async () => { throw new Error("Supabase 500"); }); broken.listRecentAssignments = vi.fn(async () => [asg({ user_id: "adm" })]);
    expect(await make(broken, fakeWebpush()).run()).toMatchObject({ assignments: 1, sent: 1, planes: 0 });
  });
});

// ── Menciones en comentarios del CRM ────────────────────────────────────────
const cm = (o = {}) => ({ id: "cm1", deal_id: "dl1", author_id: "aut", author_name: "Hernán", author_email: "hernan@x.com", body: "mirá esto @Ale", mentions: ["ale"], created_at: "2026-11-30T17:59:00Z", ...o });
function mentionStore({ comments = [cm()], names = { dl1: "Inmobiliaria Sol" }, subs } = {}) {
  const s = fakeStore({ assignments: [], subs: subs || [{ endpoint: "https://fcm.googleapis.com/ale", user_id: "ale", p256dh: "p", auth: "a" }, { endpoint: "https://fcm.googleapis.com/aut", user_id: "aut", p256dh: "p", auth: "a" }] });
  s.comments = comments;
  s.listRecentMentions = vi.fn(async () => s.comments);
  s.listDealNames = vi.fn(async (ids) => ids.filter((i) => names[i]).map((i) => ({ id: i, empresa: names[i] })));
  return s;
}

describe("messageForMention", () => {
  it("dice quién mencionó, en qué negocio, el texto y lleva al negocio", () => {
    expect(messageForMention(cm(), "Inmobiliaria Sol", APP, "ale")).toEqual({ title: "Hernán te mencionó en Inmobiliaria Sol", body: "mirá esto @Ale", url: `${APP}/?crm=dl1`, tag: "mencion-cm1-ale" });
  });
  it("sin nombre usa el mail, recorta el texto largo y colapsa saltos de línea", () => {
    const m = messageForMention(cm({ author_name: null, body: "a\n\nb " + "x".repeat(200) }), "", APP, "ale");
    expect(m.title).toBe("hernan te mencionó");
    expect(m.body.length).toBeLessThanOrEqual(140); expect(m.body.endsWith("…")).toBe(true); expect(m.body).not.toMatch(/\n/);
  });
});

describe("avisos de menciones en el CRM", () => {
  it("avisa a la persona mencionada, no al autor, y una sola vez", async () => {
    const store = mentionStore(), wp = fakeWebpush(), n = make(store, wp);
    expect(await n.run()).toMatchObject({ menciones: 1, sent: 1 });
    expect(toWho(wp)).toEqual(["ale"]);
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "Hernán te mencionó en Inmobiliaria Sol", url: `${APP}/?crm=dl1` });
    await n.run();
    expect(wp.send).toHaveBeenCalledTimes(1);
  });
  it("si el autor se menciona a sí mismo no se avisa", async () => {
    const wp = fakeWebpush();
    expect(await make(mentionStore({ comments: [cm({ mentions: ["aut"] })] }), wp).run()).toMatchObject({ menciones: 0, sent: 0 });
  });
  it("un comentario editado que suma a otra persona avisa solo a esa", async () => {
    const store = mentionStore({ subs: [{ endpoint: "https://fcm.googleapis.com/ale", user_id: "ale", p256dh: "p", auth: "a" }, { endpoint: "https://fcm.googleapis.com/beto", user_id: "beto", p256dh: "p", auth: "a" }] }), wp = fakeWebpush(), n = make(store, wp);
    await n.run();
    store.comments = [cm({ mentions: ["ale", "beto"] })];
    await n.run();
    expect(toWho(wp)).toEqual(["ale", "beto"]);
  });
  it("más de 3 de golpe → un solo aviso resumen", async () => {
    const comments = [1, 2, 3, 4].map((i) => cm({ id: "c" + i }));
    const wp = fakeWebpush();
    await make(mentionStore({ comments }), wp).run();
    expect(wp.send).toHaveBeenCalledTimes(1);
    expect(wp.send.mock.calls[0][1]).toMatchObject({ title: "Te mencionaron 4 veces en el CRM" });
  });
  it("se anota ANTES de mandar y sin dispositivos queda anotado igual", async () => {
    const store = mentionStore({ subs: [] }), wp = fakeWebpush();
    expect(await make(store, wp).run()).toMatchObject({ menciones: 1, sent: 0 });
    expect(store.markPushSent).toHaveBeenCalledWith(["mencion-cm1-ale"]);
    expect(wp.send).not.toHaveBeenCalled();
  });
  it("si falla la consulta de menciones, los avisos de asignaciones siguen", async () => {
    const store = mentionStore(); store.listRecentMentions = vi.fn(async () => { throw new Error("Supabase 500"); }); store.listRecentAssignments = vi.fn(async () => [asg({ user_id: "ale" })]);
    expect(await make(store, fakeWebpush()).run()).toMatchObject({ assignments: 1, sent: 1, menciones: 0 });
  });
  it("si no se pueden leer los nombres de los negocios igual avisa", async () => {
    const store = mentionStore(); store.listDealNames = vi.fn(async () => { throw new Error("boom"); });
    const wp = fakeWebpush();
    await make(store, wp).run();
    expect(wp.send.mock.calls[0][1].title).toBe("Hernán te mencionó");
  });
});
