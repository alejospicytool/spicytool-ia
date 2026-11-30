import { describe, it, expect, vi } from "vitest";
import { makePushNotifier, messageFor, linkFor } from "./pushNotify.js";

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
