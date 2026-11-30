// Avisos push de "te asignaron algo" (ticket, tarea o tarea de dev). Cada minuto mira las asignaciones nuevas, y a cada persona con dispositivos suscriptos
// le manda un aviso. Sirve para cualquier origen: lo que asigna una persona en el backoffice y lo que asigna el sistema (las tareas de Seguimiento).
// Reglas: no se le avisa a alguien de lo que asignó él mismo; cada asignación se avisa UNA sola vez (se anota antes de mandar: mejor perder un aviso que repetirlo);
// si a una persona le caen más de 3 de golpe, se manda un solo aviso resumen; los dispositivos que ya no existen se borran solos.
import { cleanSubscription } from "./webPush.js";

const WINDOW_MS = 30 * 60_000;        // solo se avisan asignaciones de los últimos 30 minutos (si el servidor estuvo caído más, no se manda lo viejo)
const KEEP_MS = 7 * 24 * 3600_000;
const MAX_INDIVIDUAL = 3;

const LINKS = { ticket: "ticket", dev_task: "devtask", task: "task" };
export const linkFor = (appUrl, entityType, id) => `${String(appUrl).replace(/\/+$/, "")}/?${LINKS[entityType]}=${encodeURIComponent(id)}`;

// Qué dice el aviso de UNA asignación. `info` = { title, category, source } de la cosa asignada (puede faltar si se borró).
export function messageFor(a, info = {}, appUrl) {
  const title = String(info.title || "").trim() || "(sin título)";
  const url = linkFor(appUrl, a.entity_type, a.entity_id);
  if (a.entity_type === "ticket") return info.category === "Bloqueante"
    ? { title: "🚨 Ticket bloqueante asignado", body: title, url, tag: "asig-" + a.id }
    : { title: "Te asignaron un ticket", body: title, url, tag: "asig-" + a.id };
  if (a.entity_type === "dev_task") return { title: "Te asignaron una tarea de dev", body: title, url, tag: "asig-" + a.id };
  if (info.source === "followup") return { title: "Te toca contactar a un cliente", body: title.replace(/^Seguimiento:\s*/i, ""), url, tag: "asig-" + a.id };
  return { title: "Te asignaron una tarea", body: title, url, tag: "asig-" + a.id };
}

export function makePushNotifier({ store, webpush, appUrl = "https://backoffice.wearespicy.net", now = () => Date.now(), log = console.error } = {}) {
  const configured = !!(store && store.configured && webpush && webpush.configured);
  let running = null;

  async function runOnce() {
    const out = { assignments: 0, sent: 0, failed: 0, removed: 0 };
    const recent = await store.listRecentAssignments(new Date(now() - WINDOW_MS).toISOString());
    if (!recent.length) return out;
    const done = new Set(await store.listPushSent(recent.map((a) => a.id)));
    const fresh = recent.filter((a) => !done.has(a.id));
    if (!fresh.length) return out;
    await store.markPushSent(fresh.map((a) => a.id)); // primero se anota, después se manda
    out.assignments = fresh.length;
    const toNotify = fresh.filter((a) => a.user_id && a.assigned_by !== a.user_id);
    if (!toNotify.length) return out;

    const subs = await store.listSubscriptions([...new Set(toNotify.map((a) => a.user_id))]);
    const subsOf = {};
    for (const s of subs) (subsOf[s.user_id] ||= []).push(s);
    const byUser = {};
    for (const a of toNotify) if (subsOf[a.user_id]) (byUser[a.user_id] ||= []).push(a);
    const users = Object.keys(byUser);
    if (!users.length) return out;

    // Títulos de lo asignado (una consulta por tipo)
    const info = {};
    for (const [type, table] of [["ticket", "tickets"], ["task", "tasks"], ["dev_task", "dev_tasks"]]) {
      const ids = [...new Set(users.flatMap((u) => byUser[u]).filter((a) => a.entity_type === type).map((a) => a.entity_id))];
      try { for (const r of await store.listTitles(table, ids)) info[type + ":" + r.id] = r; } catch (e) { log("Push (títulos):", e && e.message); }
    }

    for (const u of users) {
      const list = byUser[u];
      const msgs = list.length > MAX_INDIVIDUAL
        ? [{ title: `Te asignaron ${list.length} cosas nuevas`, body: "Abrí el backoffice para verlas.", url: String(appUrl).replace(/\/+$/, "") + "/", tag: "asig-resumen" }]
        : list.map((a) => messageFor(a, info[a.entity_type + ":" + a.entity_id], appUrl));
      for (const m of msgs) {
        for (const s of subsOf[u]) {
          const r = await webpush.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, m);
          if (r.ok) out.sent++; else out.failed++;
          if (r.gone) { try { await store.deleteSubscription(s.endpoint); out.removed++; } catch { /* se reintenta la próxima vez que falle */ } }
        }
      }
    }
    return out;
  }

  async function run() {
    if (!configured) return { assignments: 0, sent: 0, failed: 0, removed: 0, skipped: true };
    if (running) return running;
    running = runOnce().finally(() => { running = null; });
    return running;
  }

  // Aviso de prueba a los dispositivos de UNA persona ("Probar avisos").
  async function sendTest(userId) {
    if (!configured) return { ok: false, sent: 0, devices: 0, code: "PUSH_NO_CONFIGURADO" };
    const subs = await store.listSubscriptions([userId]);
    let sent = 0;
    for (const s of subs) {
      const r = await webpush.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, { title: "Avisos activados ✅", body: "Así te va a llegar cuando te asignen algo.", url: String(appUrl).replace(/\/+$/, "") + "/", tag: "prueba" });
      if (r.ok) sent++;
      if (r.gone) { try { await store.deleteSubscription(s.endpoint); } catch { /* nada */ } }
    }
    return { ok: sent > 0, sent, devices: subs.length };
  }

  return {
    configured, run, sendTest, publicKey: configured ? webpush.publicKey : null,
    clean: cleanSubscription,
    subscribe: (userId, sub, userAgent) => store.saveSubscription({ endpoint: sub.endpoint, userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent }),
    // Solo borra si el dispositivo es de esa persona.
    unsubscribe: (userId, endpoint) => store.deleteSubscription(endpoint, userId),
    startSchedule(intervalMs = 60_000) {
      let ticks = 0;
      const t = setInterval(() => {
        run().catch((e) => log("Push (programado):", e && e.message));
        // Una vez por hora se borra lo anotado hace más de 7 días.
        if (++ticks % 60 === 0) store.cleanPushSent(new Date(now() - KEEP_MS).toISOString()).catch(() => { /* limpieza de cortesía */ });
      }, intervalMs);
      t.unref?.(); return t;
    },
  };
}
