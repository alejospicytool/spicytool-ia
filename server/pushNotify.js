// Avisos push de "te asignaron algo" (ticket, tarea o tarea de dev). Cada minuto mira las asignaciones nuevas, y a cada persona con dispositivos suscriptos
// le manda un aviso. Sirve para cualquier origen: lo que asigna una persona en el backoffice y lo que asigna el sistema (las tareas de Seguimiento).
// Reglas: no se le avisa a alguien de lo que asignó él mismo; cada asignación se avisa UNA sola vez (se anota antes de mandar: mejor perder un aviso que repetirlo);
// si a una persona le caen más de 3 de golpe, se manda un solo aviso resumen; los dispositivos que ya no existen se borran solos.
import { cleanSubscription } from "./webPush.js";
import { reasonText } from "../src/revenue/failureReasons.js";
import { preciosSinClasificarEnUso } from "../src/revenue/avisosMetricas.js";

const WINDOW_MS = 30 * 60_000;        // solo se avisan asignaciones de los últimos 30 minutos (si el servidor estuvo caído más, no se manda lo viejo)
const KEEP_MS = 7 * 24 * 3600_000;
const MAX_INDIVIDUAL = 3;
const PLAN_YOUNG_MS = 10 * 60_000;             // un precio recién creado sin suscripción todavía: se espera (la suscripción se guarda un instante después)
const FAILURE_MAX_AGE_MS = 3 * 24 * 3600_000; // un fallo cuya primera falla es de hace más de 3 días no es una novedad (por ejemplo, algo que aparece recién al sincronizar con Stripe)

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

// Qué dice el aviso de UN cobro rechazado (fila de rev_payment_failures).
export function messageForFailure(f, name, appUrl) {
  const amount = `${Number(f.amount_due || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 })} ${String(f.currency || "usd").toUpperCase()}`;
  return { title: f.kind === "charge" ? "⚠️ Cobro rechazado" : "⚠️ Pago fallido", body: `${name || "Un cliente"} · ${amount} · ${reasonText(f)}`, url: `${String(appUrl).replace(/\/+$/, "")}/?cobros=1`, tag: "cobro-" + f.invoice_id };
}

// Qué dice el aviso de UN precio nuevo sin clasificar. p = { name, customers, monthly, currency } (de preciosSinClasificarEnUso).
export function messageForPlan(p, appUrl) {
  const money = `${p.currency} ${Number(p.monthly || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 })}/mes`;
  if (p.revisar) return { title: "🏷️ Precio nuevo a revisar", body: `${p.name} · ${p.customers} ${p.customers === 1 ? "cliente" : "clientes"} · ${money} · ya suma al MRR como SaaS, confirmalo en Planes`, url: `${String(appUrl).replace(/\/+$/, "")}/?planes=1`, tag: "plan-" + p.priceId };
  return { title: "⚠️ Precio nuevo sin clasificar", body: `${p.name} · ${p.customers} ${p.customers === 1 ? "cliente" : "clientes"} · ${money} · no suma al MRR hasta que lo clasifiques`, url: `${String(appUrl).replace(/\/+$/, "")}/?planes=1`, tag: "plan-" + p.priceId };
}

// Qué dice el aviso de UNA mención en un comentario del CRM. c = { author_name, author_email, body, deal_id }; deal = nombre del negocio.
export function messageForMention(c, deal, appUrl, userId) {
  const who = String(c.author_name || "").trim() || String(c.author_email || "").split("@")[0] || "Alguien";
  const text = String(c.body || "").replace(/\s+/g, " ").trim();
  return { title: `${who} te mencionó${deal ? " en " + deal : ""}`, body: text.length > 140 ? text.slice(0, 137) + "…" : text, url: `${String(appUrl).replace(/\/+$/, "")}/?crm=${encodeURIComponent(c.deal_id)}`, tag: "mencion-" + c.id + "-" + userId };
}

export function makePushNotifier({ store, webpush, appUrl = "https://backoffice.wearespicy.net", now = () => Date.now(), log = console.error } = {}) {
  const configured = !!(store && store.configured && webpush && webpush.configured);
  let running = null;

  // Manda cada mensaje a cada dispositivo de la persona; los dispositivos que ya no existen se borran.
  async function deliver(msgs, devices, out) {
    for (const m of msgs) {
      for (const s of devices) {
        const r = await webpush.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, m);
        if (r.ok) out.sent++; else out.failed++;
        if (r.gone) { try { await store.deleteSubscription(s.endpoint); out.removed++; } catch { /* se reintenta la próxima vez que falle */ } }
      }
    }
  }

  // Cobros rechazados nuevos (Métricas → Pagos fallidos): avisan a los admins y al responsable de Seguimiento de ese cliente.
  // Cada fila se marca como avisada ANTES de mandar (mejor perder un aviso que repetirlo). Solo avisa de facturas de clientes con suscripción viva
  // y de cobros sin factura; lo demás (clientes que ya se fueron) se marca igual para no volver a mirarlo.
  async function runFailures() {
    const out = { cobros: 0, sent: 0, failed: 0, removed: 0 };
    if (!store.listFailuresToNotify) return out;
    const rows = await store.listFailuresToNotify();
    if (!rows.length) return out;
    await store.markFailuresNotified(rows.map((r) => r.invoice_id));
    const keys = [...new Set(rows.map((r) => r.customer_key))];
    const [live, customers, followup, admins] = await Promise.all([store.listLiveCustomerKeys(keys), store.listRevCustomers(keys), store.listFollowup(), store.listAdminIds()]);
    const liveSet = new Set(live), byKey = new Map(customers.map((c) => [c.key, c]));
    const respOf = new Map(followup.filter((f) => !f.baja_en && f.responsable_id).map((f) => [String(f.company_id), f.responsable_id]));
    const fresh = rows.filter((r) => (r.kind === "charge" || liveSet.has(r.customer_key)) && now() - Date.parse(r.first_failed_at) <= FAILURE_MAX_AGE_MS);
    out.cobros = fresh.length;
    if (!fresh.length) return out;
    const toUser = {};
    for (const r of fresh) {
      const c = byKey.get(r.customer_key);
      const resp = c && c.company_id ? respOf.get(String(c.company_id)) : null;
      for (const u of new Set([...admins, ...(resp ? [resp] : [])])) (toUser[u] ||= []).push({ r, name: (c && (c.name || c.email)) || "" });
    }
    const users = Object.keys(toUser);
    if (!users.length) return out;
    const subsOf = {};
    for (const s of await store.listSubscriptions(users)) (subsOf[s.user_id] ||= []).push(s);
    for (const u of users) {
      if (!subsOf[u]) continue;
      const list = toUser[u];
      const msgs = list.length > MAX_INDIVIDUAL
        ? [{ title: `⚠️ ${list.length} cobros rechazados`, body: "Abrí Métricas → Pagos fallidos para verlos.", url: String(appUrl).replace(/\/+$/, "") + "/?cobros=1", tag: "cobro-resumen" }]
        : list.map((x) => messageForFailure(x.r, x.name, appUrl));
      await deliver(msgs, subsOf[u], out);
    }
    return out;
  }

  // Precios nuevos sin clasificar que YA usa algún cliente (no suman al MRR hasta que un admin los clasifique en Métricas → Planes): aviso a los admins.
  // Se marca como avisado ANTES de mandar. Un precio sin clientes todavía se deja para la próxima vuelta (puede estar a segundos de tener su suscripción);
  // si pasan 10 minutos sin uso, o es de hace más de 3 días, se marca sin avisar.
  async function runPlanes() {
    const out = { planes: 0, sent: 0, failed: 0, removed: 0 };
    if (!store.listPlansToNotify) return out;
    const plans = await store.listPlansToNotify();
    if (!plans.length) return out;
    const subs = await store.listLiveSubs();
    const uses = preciosSinClasificarEnUso({ plans: plans.map((p) => ({ ...p, category: "sin_clasificar" })), subs });
    const usedIds = new Set(uses.map((u) => u.priceId));
    const revisarIds = new Set(plans.filter((p) => p.por_revisar).map((p) => p.price_id)); // los que ya suman como SaaS y esperan confirmación
    const age = (p) => now() - Date.parse(p.created_at);
    const settle = plans.filter((p) => usedIds.has(p.price_id) || age(p) >= PLAN_YOUNG_MS).map((p) => p.price_id);
    if (!settle.length) return out;
    await store.markPlansNotified(settle);
    const fresh = uses.filter((u) => settle.includes(u.priceId) && age(plans.find((p) => p.price_id === u.priceId)) <= FAILURE_MAX_AGE_MS);
    out.planes = fresh.length;
    if (!fresh.length) return out;
    const admins = await store.listAdminIds();
    if (!admins.length) return out;
    const subsOf = {};
    for (const s of await store.listSubscriptions(admins)) (subsOf[s.user_id] ||= []).push(s);
    const msgs = fresh.length > MAX_INDIVIDUAL
      ? [{ title: `🏷️ ${fresh.length} precios nuevos para revisar`, body: "Abrí Métricas → Planes para revisarlos o clasificarlos.", url: String(appUrl).replace(/\/+$/, "") + "/?planes=1", tag: "plan-resumen" }]
      : fresh.map((u) => messageForPlan({ ...u, revisar: revisarIds.has(u.priceId) }, appUrl));
    for (const u of admins) if (subsOf[u]) await deliver(msgs, subsOf[u], out);
    return out;
  }

  // Menciones nuevas en comentarios del CRM (@nombre): aviso a cada persona mencionada, una sola vez por comentario y persona (se anota antes de mandar).
  // No se avisa al autor de lo que se mencionó a sí mismo. Un comentario editado que suma a alguien le avisa solo a esa persona nueva.
  async function runMentions() {
    const out = { menciones: 0, sent: 0, failed: 0, removed: 0 };
    if (!store.listRecentMentions) return out;
    const recent = await store.listRecentMentions(new Date(now() - WINDOW_MS).toISOString());
    const pairs = [];
    for (const c of recent) for (const u of new Set(c.mentions || [])) if (u && u !== c.author_id) pairs.push({ c, u, key: `mencion-${c.id}-${u}` });
    if (!pairs.length) return out;
    const done = new Set(await store.listPushSent(pairs.map((p) => p.key)));
    const fresh = pairs.filter((p) => !done.has(p.key));
    if (!fresh.length) return out;
    await store.markPushSent(fresh.map((p) => p.key));
    out.menciones = fresh.length;
    const subsOf = {};
    for (const s of await store.listSubscriptions([...new Set(fresh.map((p) => p.u))])) (subsOf[s.user_id] ||= []).push(s);
    const byUser = {};
    for (const p of fresh) if (subsOf[p.u]) (byUser[p.u] ||= []).push(p);
    const users = Object.keys(byUser);
    if (!users.length) return out;
    const names = {};
    try { for (const r of await store.listDealNames([...new Set(users.flatMap((u) => byUser[u]).map((p) => p.c.deal_id))])) names[r.id] = r.empresa; } catch (e) { log("Push (negocios):", e && e.message); }
    for (const u of users) {
      const list = byUser[u];
      const msgs = list.length > MAX_INDIVIDUAL
        ? [{ title: `Te mencionaron ${list.length} veces en el CRM`, body: "Abrí el backoffice para verlas.", url: String(appUrl).replace(/\/+$/, "") + "/", tag: "mencion-resumen" }]
        : list.map((p) => messageForMention(p.c, names[p.c.deal_id], appUrl, u));
      await deliver(msgs, subsOf[u], out);
    }
    return out;
  }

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
      await deliver(msgs, subsOf[u], out);
    }
    return out;
  }

  async function run() {
    if (!configured) return { assignments: 0, sent: 0, failed: 0, removed: 0, skipped: true };
    if (running) return running;
    running = (async () => {
      const a = await runOnce();
      let c = { cobros: 0, sent: 0, failed: 0, removed: 0 };
      try { c = await runFailures(); } catch (e) { log("Push (cobros rechazados):", e && e.message); } // un fallo acá no frena los avisos de asignaciones
      let p = { planes: 0, sent: 0, failed: 0, removed: 0 };
      try { p = await runPlanes(); } catch (e) { log("Push (precios sin clasificar):", e && e.message); }
      let m = { menciones: 0, sent: 0, failed: 0, removed: 0 };
      try { m = await runMentions(); } catch (e) { log("Push (menciones):", e && e.message); }
      return { ...a, sent: a.sent + c.sent + p.sent + m.sent, failed: a.failed + c.failed + p.failed + m.failed, removed: a.removed + c.removed + p.removed + m.removed, cobros: c.cobros, planes: p.planes, menciones: m.menciones };
    })().finally(() => { running = null; });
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
