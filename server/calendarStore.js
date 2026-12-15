// Acceso a Supabase (REST) para el calendario y para las tareas que se crean solas desde Seguimiento, con la clave de servicio (SUPABASE_SERVICE_ROLE_KEY): solo el servidor la tiene.
// Las tablas calendar_connections / calendar_links no tienen políticas, así que solo esta clave puede tocarlas.
import { SUPABASE_URL } from "./auth.js";

export function makeCalendarStore({ serviceKey, url = SUPABASE_URL, fetchImpl = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const configured = !!serviceKey;
  const isJwt = /^eyJ/.test(String(serviceKey || ""));
  const enc = encodeURIComponent;

  async function rest(method, path, { body, prefer } = {}) {
    if (!configured) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY en el servidor.");
    const res = await fetchImpl(`${url}/rest/v1/${path}`, {
      method, signal: AbortSignal.timeout(timeoutMs),
      // Las claves nuevas de Supabase ("sb_secret_…") no son JWT: van solo en apikey. Las viejas (service_role, "eyJ…") van también como Bearer.
      headers: { apikey: serviceKey, ...(isJwt ? { Authorization: `Bearer ${serviceKey}` } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(prefer ? { Prefer: prefer } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Supabase ${method} ${path.split("?")[0]} → ${res.status}`);
    if (res.status === 204) return null;
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  }
  const upsert = (table, row, onConflict) => rest("POST", `${table}?on_conflict=${onConflict}`, { body: row, prefer: "resolution=merge-duplicates,return=minimal" });

  return {
    configured,
    // Conexiones
    async getConnection(userId) { const r = await rest("GET", `calendar_connections?select=*&user_id=eq.${enc(userId)}`); return (r && r[0]) || null; },
    async listConnections() { return (await rest("GET", "calendar_connections?select=*&status=eq.active")) || []; },
    saveConnection: (c) => upsert("calendar_connections", { user_id: c.userId, email: c.email || null, google_email: c.googleEmail || null, refresh_token_enc: c.refreshTokenEnc, status: "active", connected_at: new Date().toISOString(), last_error: null }, "user_id"),
    markRevoked: (userId, why) => rest("PATCH", `calendar_connections?user_id=eq.${enc(userId)}`, { body: { status: "revoked", last_error: String(why || "").slice(0, 300) }, prefer: "return=minimal" }),
    touchSync: (userId, error = null) => rest("PATCH", `calendar_connections?user_id=eq.${enc(userId)}`, { body: { last_sync_at: new Date().toISOString(), last_error: error ? String(error).slice(0, 300) : null }, prefer: "return=minimal" }),
    deleteConnection: (userId) => rest("DELETE", `calendar_connections?user_id=eq.${enc(userId)}`),

    // Vínculos entre cosas y eventos
    async listLinks() { return (await rest("GET", "calendar_links?select=*")) || []; },
    async listLinksOfUser(userId) { return (await rest("GET", `calendar_links?select=*&user_id=eq.${enc(userId)}`)) || []; },
    saveLink: (l) => upsert("calendar_links", { entity_type: l.entityType, entity_id: l.entityId, user_id: l.userId, google_event_id: l.eventId, payload_hash: l.hash, updated_at: new Date().toISOString() }, "entity_type,entity_id,user_id"),
    deleteLink: (l) => rest("DELETE", `calendar_links?entity_type=eq.${enc(l.entityType)}&entity_id=eq.${enc(l.entityId)}&user_id=eq.${enc(l.userId)}`),

    // Lo que se agenda
    async listTasks() { return (await rest("GET", "tasks?select=id,title,start_date,end_date,priority,stage,description,company_name")) || []; },
    async listTaskAssignees() { return (await rest("GET", "entity_assignees?select=entity_id,user_id&entity_type=eq.task")) || []; },
    async listOnboarding() { return (await rest("GET", "onboarding?select=id,client_name,etapa_actual,proximo_paso,proximo_paso_fecha,proximo_paso_quien&proximo_paso=not.is.null")) || []; },
    async listCrmTasks() { return ((await rest("GET", "crm_tasks?select=id,data")) || []).map((r) => r.data); },
    async listCrmDeals() { return ((await rest("GET", "crm_deals?select=id,data")) || []).map((r) => r.data); },
    async getCrmStages() { const r = await rest("GET", "crm_config?select=data&id=eq.1"); return ((r && r[0] && r[0].data && r[0].data.stages) || []); },
    // Seguimiento de clientes → tareas (server/followupSync.js)
    async listFollowup() { return (await rest("GET", "client_followup?select=company_id,company_name,contact_name,contact_phone,responsable_id,frecuencia_dias,semaforo,semaforo_motivo,proximo_toque,ultimo_toque,baja_en,created_at")) || []; },
    async listFollowupTasks() { return (await rest("GET", "tasks?select=id,title,stage,start_date,end_date,source_ref&source=eq.followup")) || []; },
    // Si el id ya existe no hace nada (así dos corridas a la vez nunca duplican).
    insertTaskIfNew: (task) => rest("POST", "tasks?on_conflict=id", { body: task, prefer: "resolution=ignore-duplicates,return=minimal" }),
    patchTask: (id, patch) => rest("PATCH", `tasks?id=eq.${enc(id)}`, { body: patch, prefer: "return=minimal" }),
    // Deja a UNA persona como asignada de la tarea (reemplaza a las anteriores).
    async setTaskAssignee(taskId, userId) {
      await rest("DELETE", `entity_assignees?entity_type=eq.task&entity_id=eq.${enc(taskId)}`);
      await rest("POST", "entity_assignees", { body: { id: `ea_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, entity_type: "task", entity_id: taskId, user_id: userId }, prefer: "return=minimal" });
    },
    // Avisos push (server/pushNotify.js)
    async listSubscriptions(userIds) { return (await rest("GET", `push_subscriptions?select=endpoint,user_id,p256dh,auth${userIds ? `&user_id=in.(${userIds.map(enc).join(",")})` : ""}`)) || []; },
    saveSubscription: (s) => upsert("push_subscriptions", { endpoint: s.endpoint, user_id: s.userId, p256dh: s.p256dh, auth: s.auth, user_agent: s.userAgent ? String(s.userAgent).slice(0, 200) : null }, "endpoint"),
    deleteSubscription: (endpoint, userId = null) => rest("DELETE", `push_subscriptions?endpoint=eq.${enc(endpoint)}${userId ? `&user_id=eq.${enc(userId)}` : ""}`),
    async listRecentAssignments(sinceISO) { return (await rest("GET", `entity_assignees?select=id,entity_type,entity_id,user_id,assigned_by,created_at&created_at=gte.${enc(sinceISO)}&order=created_at.asc&limit=500`)) || []; },
    async listPushSent(ids) { if (!ids.length) return []; return ((await rest("GET", `push_sent?select=id&id=in.(${ids.map(enc).join(",")})`)) || []).map((r) => r.id); },
    async markPushSent(ids) { if (ids.length) await rest("POST", "push_sent?on_conflict=id", { body: ids.map((id) => ({ id })), prefer: "resolution=ignore-duplicates,return=minimal" }); },
    cleanPushSent: (beforeISO) => rest("DELETE", `push_sent?sent_at=lt.${enc(beforeISO)}`),
    async listTitles(table, ids) { if (!ids.length) return []; const cols = table === "tasks" ? "id,title,source" : table === "tickets" ? "id,title,category" : "id,title"; return (await rest("GET", `${table}?select=${cols}&id=in.(${ids.map(enc).join(",")})`)) || []; },
    // Cobros rechazados (rev_payment_failures): los que todavía no se avisaron por push, y los datos para saber a quién avisar.
    async listFailuresToNotify() { return (await rest("GET", "rev_payment_failures?select=invoice_id,customer_key,kind,amount_due,currency,failure_code,failure_message,first_failed_at&status=eq.open&notified_at=is.null&order=first_failed_at.asc&limit=200")) || []; },
    markFailuresNotified: (ids) => ids.length ? rest("PATCH", `rev_payment_failures?invoice_id=in.(${ids.map(enc).join(",")})`, { body: { notified_at: new Date().toISOString() }, prefer: "return=minimal" }) : null,
    async listLiveCustomerKeys(keys) { if (!keys.length) return []; return ((await rest("GET", `rev_subscriptions?select=customer_key&customer_key=in.(${keys.map(enc).join(",")})&status=in.(active,past_due,trialing)`)) || []).map((r) => r.customer_key); },
    async listRevCustomers(keys) { if (!keys.length) return []; return (await rest("GET", `rev_customers?select=key,name,email,company_id&key=in.(${keys.map(enc).join(",")})`)) || []; },
    // Precios nuevos sin clasificar (rev_plans) que todavía no se avisaron por push, y las suscripciones vivas para ver si ya los usa algún cliente.
    async listPlansToNotify() { return (await rest("GET", "rev_plans?select=price_id,name,created_at,por_revisar&or=(category.eq.sin_clasificar,por_revisar.eq.true)&notified_at=is.null&limit=100")) || []; },
    markPlansNotified: (ids) => ids.length ? rest("PATCH", `rev_plans?price_id=in.(${ids.map(enc).join(",")})`, { body: { notified_at: new Date().toISOString() }, prefer: "return=minimal" }) : null,
    async listLiveSubs() { return (await rest("GET", "rev_subscriptions?select=id,customer_key,status,currency,items&status=in.(active,past_due,trialing)&limit=3000")) || []; },
    // Comentarios del CRM con menciones (crm_deal_comments) tocados desde `sinceISO` (nuevos o editados), y los nombres de sus negocios.
    async listRecentMentions(sinceISO) { return (await rest("GET", `crm_deal_comments?select=id,deal_id,author_id,author_name,author_email,body,mentions,created_at&mentions=not.eq.%7B%7D&updated_at=gte.${enc(sinceISO)}&order=updated_at.asc&limit=300`)) || []; },
    async listDealNames(ids) { if (!ids.length) return []; return (await rest("GET", `crm_deals?select=id,empresa:data->>empresa&id=in.(${ids.map(enc).join(",")})`)) || []; },
    async listAdminIds() { return ((await rest("GET", "user_roles?select=user_id&role=eq.admin")) || []).map((r) => r.user_id); },
    async listPeople() { return (await rest("GET", "user_roles?select=user_id,email,first_name")) || []; },
  };
}
