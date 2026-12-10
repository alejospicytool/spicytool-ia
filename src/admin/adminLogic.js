// Lógica pura de la sección "Admin Spicy" (Usuarios + Company + Créditos): búsqueda, paginación, planes,
// validaciones y armado del registro de auditoría. No toca red ni estado: se prueba en adminLogic.test.js.

// ── Planes y suscripciones ──────────────────────────────────────────────────────────────────────
// Los "tier" ya no existen: lo que importa es la suscripción. Los planes pagos se asignan SOLO con el webhook de back office
// (cobra la tarjeta al instante); Freemium y free trial no se asignan desde acá. Fuente: doc "Back office webhooks: subscriptions".
export const PAID_PLANS = ["SpicyOne", "SpicyStart", "SpicyPro", "SpicyProMax"];

// Nombre del plan del usuario: users.subscription.subscriptionType en Mongo (confirmado con la base real; valores actuales:
// Freemium, SpicyPro, SpicyProMax, Custom, Growth, FreeTrial, Build). Está acá, en un solo lugar.
export const planOf = (user) => (user && user.subscription && user.subscription.subscriptionType) || null;
export const planLabel = (plan) => (plan === "FreeTrial" ? "Free trial" : plan || "Sin plan");
export const isPaidPlan = (plan) => PAID_PLANS.includes(plan);

const PRICE_RE = /^(price|prod)_[A-Za-z0-9]+$/;

// Formulario de "Asignar plan": mismas reglas que el webhook, para no llegar a cobrar con datos malos.
export function validatePlanAssignment({ email, plan, stripePriceId }) {
  const errors = {};
  const e = String(email ?? "").trim(), p = String(plan ?? "").trim(), price = String(stripePriceId ?? "").trim();
  if (!EMAIL_RE.test(e)) errors.email = "El email del cliente no es válido.";
  if (!PAID_PLANS.includes(p)) errors.plan = "Elegí uno de los planes pagos (Freemium y free trial no se asignan desde acá).";
  if (!price) errors.stripePriceId = "Falta el precio de Stripe.";
  else if (!PRICE_RE.test(price)) errors.stripePriceId = "El precio de Stripe empieza con price_ (o prod_) y no lleva espacios.";
  return { ok: Object.keys(errors).length === 0, errors, value: { email: e, plan: p, stripePriceId: price } };
}

// Cancelar la suscripción de un cliente (webhook subscription/cancel): lo pasa a Freemium YA y no se puede deshacer desde acá.
// El motivo es obligatorio (queda en el registro y en el aviso de Discord, que muestra los primeros 200 caracteres) y hay que escribir el email del cliente para confirmar.
export const CANCEL_REASON_MAX = 200, CANCEL_COMMENTS_MAX = 500;
export function validateCancellation({ email, reason, comments, confirmEmail }) {
  const errors = {};
  const e = String(email ?? "").trim(), r = String(reason ?? "").trim(), c = String(comments ?? "").trim(), typed = String(confirmEmail ?? "").trim();
  if (!EMAIL_RE.test(e)) errors.email = "El email del cliente no es válido.";
  if (r.length < 3) errors.reason = "Escribí el motivo de la baja (queda en el registro y en el aviso de Discord).";
  else if (r.length > CANCEL_REASON_MAX) errors.reason = `El motivo es muy largo (máximo ${CANCEL_REASON_MAX} caracteres).`;
  if (c.length > CANCEL_COMMENTS_MAX) errors.comments = `Las notas son muy largas (máximo ${CANCEL_COMMENTS_MAX} caracteres).`;
  if (typed.toLowerCase() !== e.toLowerCase() || !typed) errors.confirmEmail = "Para confirmar, escribí el email del cliente tal cual.";
  return { ok: Object.keys(errors).length === 0, errors, value: { email: e, reason: r, comments: c } };
}

// Clave para que Stripe no cobre dos veces si se reintenta la misma operación.
export function newIdempotencyKey(now = Date.now(), random = Math.random) {
  const rnd = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : Array.from({ length: 4 }, () => Math.floor(random() * 0xffff).toString(16).padStart(4, "0")).join("");
  return `bo-${now.toString(36)}-${rnd}`;
}

export const formatPrice = (amountCents, currency = "usd") => `${String(currency).toUpperCase()} ${(Number(amountCents) / 100).toLocaleString("es-AR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// Errores del webhook: título para el admin y qué hacer (según la tabla del doc).
export const WEBHOOK_ERRORS = {
  CUPON_INVALIDO: { title: "Ese cupón no está habilitado", action: "Elegí un cupón de la lista." },
  CUPON_NO_SOPORTADO: { title: "Los cupones no están habilitados en el servidor", action: "No se hizo ningún cobro. Avisá a un desarrollador." },
  EMAIL_INVALIDO: { title: "El email no es válido", action: "Corregí el email del cliente." },
  USUARIO_NO_ENCONTRADO: { title: "No hay una cuenta con ese email", action: "Revisá el email con el que el cliente entra a la app." },
  PLAN_INVALIDO: { title: "Ese plan no es uno de los pagos", action: "Usá SpicyOne, SpicyStart, SpicyPro o SpicyProMax." },
  PRECIO_REQUERIDO: { title: "Falta el precio", action: "Elegí el precio de Stripe." },
  PRECIO_INVALIDO: { title: "El precio no sirve", action: "No existe en Stripe, está archivado o no es mensual. Copiá el id de nuevo desde Stripe." },
  YA_SUSCRIPTO: { title: "El cliente ya tiene ese precio", action: "No hay nada que hacer: ya está en ese plan. Para cambiar el precio, elegí otro." },
  CLIENTE_STRIPE_BORRADO: { title: "El cliente fue borrado de Stripe", action: "Hace falta un desarrollador." },
  SIN_MEDIO_DE_PAGO: { title: "El cliente no tiene tarjeta guardada", action: "No se cobró nada. Mandale el link para cargar la tarjeta y volvé a intentar." },
  PAGO_RECHAZADO: { title: "La tarjeta fue rechazada", action: "No se cobró ni se cambió nada. Mandale el link para actualizar la tarjeta y, cuando lo haga, volvé a intentar." },
  FUERA_DE_LA_LISTA: { title: "Este cliente no está habilitado", action: "El servidor solo deja cobrar a una lista de emails (WEBHOOK_ALLOWED_EMAILS). Agregá el email ahí si es correcto." },
  DEMASIADOS_INTENTOS: { title: "Demasiados intentos seguidos", action: "Esperá un minuto y volvé a probar." },
  AUDITORIA_NO_DISPONIBLE: { title: "No se pudo guardar el registro de auditoría", action: "Por seguridad no se cobró nada. Revisá que la tabla admin_audit exista en Supabase." },
  WEBHOOK_NO_CONFIGURADO: { title: "El cobro no está configurado", action: "Falta BACKOFFICE_WEBHOOK_TOKEN en el servidor." },
  STRIPE_CANCEL_FALLIDO: { title: "Stripe no pudo cancelar la suscripción", action: "No se cambió nada: el cliente sigue con su plan. Probá de nuevo en un rato o cancelala en Stripe y volvé a llamar." },
  CANCELACION_NO_DISPONIBLE: { title: "La cancelación todavía no está habilitada en producción", action: "Spicytool tiene que hacer un release pendiente. No se cambió nada." },
  CANCELACION_INCIERTA: { title: "No se pudo confirmar si se canceló", action: "Es seguro reintentar: si ya estaba cancelada, responde que ya era Freemium. Antes, mirá el aviso de Discord y la suscripción en Stripe." },
  MOTIVO_REQUERIDO: { title: "Falta el motivo de la baja", action: "Escribí por qué se cancela (mínimo 3 letras)." },
  CONFIRMACION_INVALIDA: { title: "El email de confirmación no coincide", action: "Escribí el email del cliente tal cual para confirmar la baja." },
  RESULTADO_INCIERTO: { title: "No se pudo confirmar si se cobró", action: "Antes de reintentar, mirá Stripe y el aviso de Discord. Si reintentás, se usa la misma clave y Stripe no cobra dos veces." },
  CLAVE_INVALIDA: { title: "La clave de la operación no es válida", action: "Cerrá el formulario y volvé a abrirlo." },
  STRIPE_PORTAL_FALLIDO: { title: "Stripe no pudo generar el link", action: "Probá de nuevo en un minuto; si sigue, avisá a un desarrollador." },
  ERROR: { title: "Error inesperado", action: "Avisá a un desarrollador: el detalle queda en Discord y en los logs del servidor." },
  UNAUTHORIZED: { title: "Falta el token del webhook", action: "Revisá la configuración del servidor." },
  FORBIDDEN: { title: "El token del webhook es incorrecto o venció", action: "Pedile uno nuevo a Jonathan y actualizalo en el servidor." },
};
export const explainWebhookError = (code) => WEBHOOK_ERRORS[code] || WEBHOOK_ERRORS.ERROR;

// ── Búsqueda y paginación ──────────────────────────────────────────────────────────────────────
export const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Email, teléfono, nombre o apellido, sin distinguir mayúsculas. El texto se toma literal (no como regex).
export function matchesSearch(user, q) {
  const text = String(q || "").trim();
  if (!text) return true;
  const re = new RegExp(escapeRegExp(text), "i");
  return [user.email, user.phoneNumber, user.name, user.surname].some((v) => v != null && re.test(String(v)));
}

// Owner de la company: el usuario cuyo email es el "userEmail" de la company.
export function isOwner(user, company) {
  const a = String((user && user.email) || "").trim().toLowerCase();
  const b = String((company && company.userEmail) || "").trim().toLowerCase();
  return a !== "" && a === b;
}

// Pausada, sin distinguir mayúsculas. Retool usaba dos criterios distintos (!= "paused" y regex ^paused$ con "i"), así que un
// "Paused" podía aparecer en las dos listas o en ninguna; acá hay una sola definición y todo lo demás es "activa".
export const isPaused = (company) => String((company && company.status) || "").trim().toLowerCase() === "paused";

// Filtro por tipo de suscripción: "" = todos, "none" = sin plan, o el nombre exacto del plan (Freemium, SpicyPro, FreeTrial…).
export const NO_PLAN = "none";
export const matchesPlan = (user, plan) => {
  const p = String(plan || "").trim();
  if (!p) return true;
  return p === NO_PLAN ? !planOf(user) : planOf(user) === p;
};
// Orden fijo de los planes conocidos en el selector; los que aparezcan y no estén acá van al final, por orden alfabético.
const PLAN_ORDER = ["Freemium", "FreeTrial", "SpicyOne", "SpicyStart", "SpicyPro", "SpicyProMax", "Custom", "Growth", "Build"];
// Cuántos usuarios hay de cada plan: { Freemium: 120, SpicyPro: 8, none: 3 }.
export function planCounts(users) {
  const out = {};
  for (const u of users || []) { const k = planOf(u) || NO_PLAN; out[k] = (out[k] || 0) + 1; }
  return out;
}
// Opciones del selector de plan a partir de los conteos: [{ value, label, count }], solo planes que tienen usuarios (más el elegido, aunque quede en 0).
export function planOptions(counts, selected = "") {
  const c = counts || {};
  const keys = Object.keys(c).filter((k) => k !== NO_PLAN);
  if (selected && selected !== NO_PLAN && !keys.includes(selected)) keys.push(selected);
  keys.sort((a, b) => { const ia = PLAN_ORDER.indexOf(a), ib = PLAN_ORDER.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); });
  const opts = keys.map((k) => ({ value: k, label: planLabel(k), count: c[k] || 0 }));
  if (c[NO_PLAN] || selected === NO_PLAN) opts.push({ value: NO_PLAN, label: "Sin plan", count: c[NO_PLAN] || 0 });
  return opts;
}

// Filtros de la lista: solo owners, solo usuarios de una company activa (cualquiera que no esté pausada) y/o un tipo de suscripción.
export function matchesFilters(user, company, { owners = false, activeOnly = false, plan = "" } = {}) {
  if (owners && !isOwner(user, company)) return false;
  if (activeOnly && (!company || isPaused(company))) return false;
  if (!matchesPlan(user, plan)) return false;
  return true;
}

// Companies: búsqueda literal por nombre o email del owner, y orden por nombre.
export function matchesCompanySearch(company, q) {
  const text = String(q || "").trim();
  if (!text) return true;
  const re = new RegExp(escapeRegExp(text), "i");
  return [company.name, company.userEmail].some((v) => v != null && re.test(String(v)));
}
// Plan de una company = el plan de su owner (el usuario cuyo email es el "userEmail" de la company). `ownerByEmail` = Map email en minúsculas → usuario.
export const ownerIndex = (users) => { const m = new Map(); for (const u of users || []) { const e = String((u && u.email) || "").trim().toLowerCase(); if (e && !m.has(e)) m.set(e, u); } return m; };
export const companyPlan = (company, ownerByEmail) => { const o = ownerByEmail && ownerByEmail.get(String((company && company.userEmail) || "").trim().toLowerCase()); return o ? planOf(o) : null; };

// Lista de companies (pestañas activas/pausadas) con búsqueda y filtro por plan del owner. Lo usan el servidor y el simulador.
// Los conteos de las pestañas respetan búsqueda y plan; los del selector de plan respetan búsqueda y pestaña (no el plan elegido).
export function companiesView({ companies, users, status = "active", search = "", plan = "", page = 1, pageSize = 8 }) {
  const owners = ownerIndex(users);
  const found = (companies || []).filter((c) => matchesCompanySearch(c, search));
  const inTab = found.filter((c) => (status === "paused" ? isPaused(c) : !isPaused(c)));
  const withPlan = (list) => list.filter((c) => matchesPlan({ subscription: { subscriptionType: companyPlan(c, owners) } }, plan));
  const counts = { active: withPlan(found.filter((c) => !isPaused(c))).length, paused: withPlan(found.filter(isPaused)).length };
  const planCountsOut = planCounts(inTab.map((c) => ({ subscription: { subscriptionType: companyPlan(c, owners) } })));
  const p = paginate(sortCompaniesByName(withPlan(inTab)), page, pageSize);
  return { ...p, counts, planCounts: planCountsOut, items: p.items.map((c) => ({ ...c, plan: companyPlan(c, owners), userCount: (users || []).filter((u) => isMemberOf(u, c._id)).length })) };
}
export const sortCompaniesByName = (companies) => [...companies].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "es", { sensitivity: "base" }));

// Más recientes primero. Los _id de Mongo (ObjectId en hexa) crecen con el tiempo.
export const sortUsersRecent = (users) => [...users].sort((a, b) => (String(a._id) < String(b._id) ? 1 : String(a._id) > String(b._id) ? -1 : 0));

export function paginate(items, page, pageSize) {
  const size = Math.max(1, Math.floor(pageSize) || 1);
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const cur = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return { items: items.slice((cur - 1) * size, cur * size), total, page: cur, pages, pageSize: size };
}

// ── Datos del usuario / company ────────────────────────────────────────────────────────────────
export const userFullName = (u) => [u && u.name, u && u.surname].filter(Boolean).join(" ") || (u && u.email) || "—";
// La company de un usuario: la suya (companies) o, si es solo colaborador, la primera en la que colabora (collaboratesIn,
// que sale de users.companiesWhereICollaborate en Mongo).
export const collaboratesInOf = (u) => (u && Array.isArray(u.collaboratesIn) ? u.collaboratesIn : []);
export const companyIdOf = (u) => (u && Array.isArray(u.companies) && u.companies[0]) || collaboratesInOf(u)[0] || null;
// ¿Pertenece a esa company? Como dueño/miembro (companies) o como colaborador (collaboratesIn).
export const isMemberOf = (u, companyId) => !!companyId && ((u && Array.isArray(u.companies) && u.companies.includes(companyId)) || collaboratesInOf(u).includes(companyId));
// Colaborador de esa company: pertenece por colaboración y no por tener la company como propia.
export const isCollaboratorOf = (u, companyId) => !!companyId && collaboratesInOf(u).includes(companyId) && !(u && Array.isArray(u.companies) && u.companies.includes(companyId));

// Qué cuenta de Spicytool es de cada cliente de Stripe: users.stripe.customerId → la company PROPIA del usuario (no las que colabora).
// Devuelve [{ customerId, companyId, companyName, userEmail }], uno por cliente de Stripe. Lo usan Métricas → Clientes y la Ficha 360 para unir pagos con cuentas.
export function stripeCustomerLinks(users, companies) {
  const byId = new Map((companies || []).map((c) => [c._id, c]));
  const seen = new Set(), out = [];
  for (const u of users || []) {
    const customerId = String((u && u.stripe && u.stripe.customerId) || "").trim();
    const companyId = u && Array.isArray(u.companies) && u.companies[0] ? String(u.companies[0]) : null;
    if (!customerId || !companyId || seen.has(customerId)) continue;
    seen.add(customerId);
    const co = byId.get(companyId);
    out.push({ customerId, companyId, companyName: (co && co.name) || "", userEmail: u.email || "" });
  }
  return out;
}

// Planes que NO cobran: Freemium y free trial. Cualquier otro plan (SpicyOne/Start/Pro/ProMax, pero también Custom, Growth, Build…) se considera "con plan".
export const FREE_PLANS = ["Freemium", "FreeTrial"];
export const hasPaidPlan = (plan) => !!plan && !FREE_PLANS.includes(plan);

// Las cuentas (companies) cuyo dueño tiene un plan que cobra, con el/los clientes de Stripe de sus usuarios propios. Sirve para cruzarlas con Métricas
// y encontrar las que figuran con plan en Admin pero no están (o no pagan) en Métricas. El dueño es el usuario cuyo email es el de la company.
// Devuelve [{ companyId, name, status, ownerEmail, plan, stripeCustomerIds, stripeSubscriptionId }] ordenado por nombre.
export function billingAccounts(users, companies) {
  const owners = ownerIndex(users);
  const out = [];
  for (const c of companies || []) {
    const owner = owners.get(String((c && c.userEmail) || "").trim().toLowerCase()) || null;
    const plan = owner ? planOf(owner) : null;
    if (!hasPaidPlan(plan)) continue;
    const ids = [];
    const take = (u) => { const id = String((u && u.stripe && u.stripe.customerId) || "").trim(); if (id && !ids.includes(id)) ids.push(id); };
    take(owner);
    for (const u of users || []) if (u !== owner && u && Array.isArray(u.companies) && u.companies[0] === c._id) take(u);
    out.push({
      companyId: c._id, name: c.name || "", status: c.status, ownerEmail: owner.email || c.userEmail || "", plan, stripeCustomerIds: ids,
      stripeSubscriptionId: (owner.stripe && owner.stripe.subscriptionId) || (owner.subscription && owner.subscription.subscriptionId) || null,
    });
  }
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name), "es", { sensitivity: "base" }));
}

// ── Conexiones de WhatsApp por Kapso (colección kapsoapps) ─────────────────────────────────────────────────────────
// status en Mongo: "success" (conectada) y "pending_setup" (se creó pero falta conectar el número). Cualquier otro valor se muestra tal cual.
export const KAPSO_STATUS = { success: { label: "Conectada", tone: "green" }, pending_setup: { label: "Pendiente de conexión", tone: "amber" } };
export const kapsoStatusInfo = (status) => KAPSO_STATUS[status] || { label: status || "—", tone: "muted" };
// Valores reales en la base (2026-11): connectionType solo "coexistence" (el número se usa a la vez en la app de WhatsApp Business y en Spicytool);
// qualityRating "UNKNOWN" (Meta todavía no lo calificó), "GREEN" o vacío (sin conectar); messagingLimitTier "TIER_250", "TIER_1K" o vacío;
// incomingMessageMode "workflow_only" o "standard".
// Calidad del número según Meta: GREEN / YELLOW / RED; UNKNOWN = todavía sin calificar; vacío = no se conectó.
export const QUALITY = { GREEN: { label: "Verde", tone: "green" }, YELLOW: { label: "Amarilla", tone: "amber" }, RED: { label: "Roja", tone: "red" }, UNKNOWN: { label: "Sin calificar", tone: "muted" } };
export const kapsoQualityInfo = (q) => (q ? QUALITY[String(q).toUpperCase()] || { label: String(q), tone: "muted" } : null);
// Tope de mensajes iniciados por la empresa cada 24 h según el nivel de Meta.
const TIERS = { TIER_250: "250 por día", TIER_1K: "1.000 por día", TIER_10K: "10.000 por día", TIER_100K: "100.000 por día", TIER_UNLIMITED: "Sin límite" };
export const messagingTierLabel = (t) => (t ? TIERS[t] || String(t) : "—");
export const incomingModeLabel = (m) => ({ workflow_only: "Solo workflows", standard: "Estándar" }[m] || m || "—");
// Las conexiones de un usuario: las que tienen su id como usuario o la que él tiene marcada (kapso.kapsoAppId).
export const kapsoAppsOfUser = (apps, user) => {
  const own = user && user.kapso && user.kapso.kapsoAppId;
  return (apps || []).filter((a) => user && ((a.userId && a.userId === user._id) || (own && a._id === own)));
};
// Resumen para la lista de usuarios (lo justo para mostrar el estado sin traer todos los campos).
export const kapsoSummary = (a) => ({ _id: a._id, alias: a.alias, status: a.status, connectionType: a.connectionType, displayPhoneNumber: a.displayPhoneNumber, isDefault: !!a.isDefault });

// Lista de conexiones de WhatsApp (vista "Conexiones de WhatsApp"): cada conexión con su company y su usuario.
// status: "pending" (pending_setup), "connected" (success) o "all". Las pendientes salen primero las MÁS ANTIGUAS (las que llevan más tiempo
// trabadas); el resto, las más recientes primero. "counts" son los totales de cada pestaña con la búsqueda y el filtro de company ya aplicados.
const fold = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function listKapsoRows({ apps = [], users = [], companies = [] } = {}, { status = "pending", search = "", activeOnly = true, page = 1, pageSize = 10, now = Date.now() } = {}) {
  const userById = new Map(users.map((u) => [u._id, u])), companyById = new Map(companies.map((c) => [c._id, c]));
  const q = fold(search).trim();
  const rows = apps.map((a) => {
    const u = userById.get(a.userId), co = companyById.get(a.companyId);
    const created = a.createdAt ? new Date(a.createdAt).getTime() : NaN;
    return { ...a, companyName: co ? co.name : "—", companyStatus: co ? co.status : null, userName: u ? userFullName(u) : "—", userEmail: u ? u.email : "", userPhone: u ? u.phoneNumber : "",
      daysSinceCreated: Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / 86400000)) : null };
  }).filter((r) => (!activeOnly || (r.companyStatus && r.companyStatus !== "paused"))
    && (!q || [r.alias, r.companyName, r.userName, r.userEmail, r.userPhone, r.displayPhoneNumber, r.verifiedName].some((v) => v && fold(v).includes(q))));
  const pend = (r) => r.status === "pending_setup", ok = (r) => r.status === "success";
  const counts = { pending: rows.filter(pend).length, connected: rows.filter(ok).length, all: rows.length };
  const chosen = rows.filter((r) => (status === "all" ? true : status === "connected" ? ok(r) : pend(r)));
  const t = (r) => (r.createdAt ? new Date(r.createdAt).getTime() : 0);
  chosen.sort(status === "pending" ? (a, b) => t(a) - t(b) : (a, b) => t(b) - t(a));
  return { ...paginate(chosen, page, pageSize), counts };
}

// Proveedor de WhatsApp: users.activeWhatsAppProvider ("kapso" | "gupshup"; vacío si no tiene) y, como respaldo, el id cargado.
export function whatsappProvider(user) {
  const k = user && user.kapso && user.kapso.kapsoAppId;
  const g = user && user.gupshup && user.gupshup.whatsAppAppId;
  const active = String((user && user.activeWhatsAppProvider) || "").trim().toLowerCase();
  if (active === "kapso") return { provider: "Kapso", appId: k || null };
  if (active === "gupshup") return { provider: "Gupshup", appId: g || null };
  if (k) return { provider: "Kapso", appId: k };
  if (g) return { provider: "Gupshup", appId: g };
  return null;
}

export const sortByPosition = (rows) => [...rows].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));

// ── Validaciones de formularios ────────────────────────────────────────────────────────────────
const PHONE_RE = /^\+?[\d\s()-]{6,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Créditos vacío = "no cambiarlos" (value.credits = null): la mayoría de las companies ni tiene ese campo y no hay que escribirles un 0.
// El teléfono solo se valida si lo cambiaste: uno ya guardado con formato raro no tiene que impedir editar el nombre.
export function validateCompanyEdit(f, { currentPhone } = {}) {
  const errors = {};
  const name = String(f.name ?? "").trim();
  const phoneNumber = String(f.phoneNumber ?? "").trim();
  const rawCredits = typeof f.credits === "string" ? f.credits.trim() : f.credits;
  const blankCredits = rawCredits === "" || rawCredits == null;
  const credits = blankCredits ? null : Number(rawCredits);
  if (!name) errors.name = "El nombre es obligatorio.";
  if (phoneNumber && phoneNumber !== String(currentPhone ?? "").trim() && !PHONE_RE.test(phoneNumber)) errors.phoneNumber = "El teléfono no es válido.";
  if (!blankCredits && (typeof rawCredits === "boolean" || !Number.isFinite(credits) || credits < 0)) errors.credits = "Los créditos deben ser un número igual o mayor a 0 (o dejalo vacío para no cambiarlos).";
  return { ok: Object.keys(errors).length === 0, errors, value: { name, phoneNumber, credits } };
}

// Ficha de contacto: nombre, apellido y teléfono. El EMAIL no se edita desde el backoffice (es el login, el dato con el que se cobra y
// el vínculo de companies, campañas y landings), así que no forma parte de lo que se valida ni de lo que se guarda.
export function validateContactEdit(f, { currentPhone } = {}) {
  const errors = {};
  const name = String(f.name ?? "").trim();
  const surname = String(f.surname ?? "").trim();
  const phoneNumber = String(f.phoneNumber ?? "").trim();
  if (!name) errors.name = "El nombre es obligatorio.";
  if (phoneNumber && phoneNumber !== String(currentPhone ?? "").trim() && !PHONE_RE.test(phoneNumber)) errors.phoneNumber = "El teléfono no es válido.";
  return { ok: Object.keys(errors).length === 0, errors, value: { name, surname, phoneNumber } };
}

// ── Auditoría ──────────────────────────────────────────────────────────────────────────────────
export const AUDIT_ACTIONS = {
  company_edit: "Editó la company",
  contact_edit: "Editó la ficha de contacto",
  kapso_app_change: "Cambió la conexión de WhatsApp (Kapso) de un usuario",
  kapso_app_change_failed: "Intentó cambiar la conexión de WhatsApp de un usuario (no se guardó)",
  kapso_setup_link_view: "Vio el link de conexión de WhatsApp de un cliente",
  company_pause: "Pausó la company",
  company_activate: "Activó la company",
  company_status_failed: "Intentó cambiar el estado de la company (no se guardó)",
  company_edit_failed: "Intentó editar la company (no se guardó)",
  contact_edit_failed: "Intentó editar la ficha de contacto (no se guardó)",
  plan_assign_started: "Inició un cambio de plan (cobra)",
  plan_assign_unknown: "Cambio de plan sin confirmar (revisar Stripe)",
  plan_assign: "Asignó un plan (cobró)",
  plan_assign_failed: "Intentó asignar un plan (no se cobró)",
  subscription_cancel_started: "Inició una cancelación de suscripción",
  subscription_cancel_unknown: "Cancelación sin confirmar (revisar Stripe)",
  subscription_cancel: "Canceló la suscripción (pasó a Freemium)",
  subscription_cancel_failed: "Intentó cancelar una suscripción (no se cambió nada)",
  card_link_created: "Generó un link para cambiar la tarjeta",
  support_link_created: "Generó un link de soporte (entrar como usuario)",
  support_link_denied: "Intentó entrar como usuario sin permiso",
};
export const auditLabel = (action) => AUDIT_ACTIONS[action] || action;

// Campos que cambiaron entre dos versiones: [{ key, from, to }]
export function diffFields(before, after, keys) {
  return keys.filter((k) => String(before[k] ?? "") !== String(after[k] ?? "")).map((k) => ({ key: k, from: before[k] ?? null, to: after[k] ?? null }));
}

// Quién, qué, cuándo y sobre qué company o usuario.
export function buildAuditEntry({ id, actor, action, targetType, targetId, targetLabel, companyId = null, detail = null, now = new Date() }) {
  if (!actor) throw new Error("La auditoría necesita saber quién hizo la acción.");
  if (!AUDIT_ACTIONS[action]) throw new Error("Acción de auditoría desconocida: " + action);
  return { id, at: new Date(now).toISOString(), actor, action, targetType, targetId, targetLabel: targetLabel || targetId, companyId, detail };
}

// ── Soporte (entrar como usuario) ────────────────────────────────────────────────────────────────
// Genera un link de una sesión de soporte en la cuenta de un cliente. El motivo es obligatorio y queda en la auditoría;
// el link nunca se guarda ni se muestra en ningún log.
export const SUPPORT_ACTIONS = ["support_link_created", "support_link_denied"];
export const REASON_MIN = 10, REASON_MAX = 500;

// Motivo: texto real (no "aaaaaaaaaa"), sin saltos raros, entre 10 y 500 caracteres.
export function validateSupportReason(reason) {
  const value = String(reason ?? "").replace(/\s+/g, " ").trim();
  let error = null;
  if (value.length < REASON_MIN) error = `Escribí el motivo (mínimo ${REASON_MIN} caracteres). Por ejemplo: “ticket 4821: el cliente no ve sus contactos”.`;
  else if (value.length > REASON_MAX) error = `El motivo es demasiado largo (máximo ${REASON_MAX} caracteres).`;
  else if (new Set(value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).size < 4) error = "Escribí un motivo real: qué vas a revisar y por qué.";
  return { ok: !error, error, value };
}

// Cuerpo del pedido a admin/support-sessions/link
export function buildSupportRequest(user, reason) {
  const companyId = companyIdOf(user);
  if (!user || !user._id || !user.email) throw new Error("Falta el usuario al que se va a entrar.");
  if (!companyId) throw new Error("El usuario no tiene company: no se puede abrir una sesión de soporte.");
  const v = validateSupportReason(reason);
  if (!v.ok) throw new Error(v.error);
  return { targetUserId: user._id, targetEmail: user.email, companyId, reason: v.value };
}

export const SUPPORT_ERRORS = {
  SIN_PERMISO_SOPORTE: { title: "No tenés permiso de soporte", action: "Pedile a un admin que te habilite. El intento quedó registrado." },
  USUARIO_NO_ENCONTRADO: { title: "No se encontró el usuario", action: "Recargá la lista y volvé a intentar." },
  MOTIVO_INVALIDO: { title: "El motivo no es válido", action: "Escribí qué vas a revisar y por qué." },
  SIN_COMPANY: { title: "Este usuario no tiene company", action: "La sesión de soporte necesita una company. Si el usuario no terminó el registro, no hay nada para revisar." },
  SESION_NO_DISPONIBLE: { title: "Spicytool no pudo generar la sesión", action: "Probá de nuevo en un minuto; si sigue, avisá a un desarrollador." },
  SPICY_LOGIN_INVALIDO: { title: "El email o la contraseña de Spicytool no son correctos", action: "Revisalos y volvé a intentar. Es tu cuenta de Spicytool, no la del backoffice." },
  CREDENCIALES_REQUERIDAS: { title: "Faltan los datos de tu cuenta de Spicytool", action: "Escribí el email y la contraseña con los que entrás a Spicytool." },
  DEMASIADOS_INTENTOS: { title: "Demasiados intentos en un minuto", action: "Esperá un momento y volvé a intentar." },
  AUDITORIA_NO_DISPONIBLE: { title: "No se pudo guardar el registro de auditoría", action: "Por seguridad no se pidió ningún link. Probá de nuevo en un minuto." },
  RESPUESTA_INESPERADA: { title: "Spicytool respondió algo que no esperábamos", action: "Avisá a un desarrollador." },
  SOPORTE_NO_CONFIGURADO: { title: "El acceso de soporte no está configurado en el servidor", action: "Avisá a un desarrollador." },
  SIN_PERMISO_ACCIONES: { title: "Tu usuario no puede hacer cambios", action: "Pedile a un admin que te habilite las acciones de Admin Spicy." },
  ERROR: { title: "Error inesperado", action: "Avisá a un desarrollador." },
};
export const explainSupportError = (code) => SUPPORT_ERRORS[code] || SUPPORT_ERRORS.ERROR;

// Link de conexión de una conexión de WhatsApp pendiente (para mandárselo al cliente).
export const SETUP_LINK_ERRORS = {
  CONEXION_NO_ENCONTRADA: { title: "No se encontró la conexión", action: "Recargá la lista y volvé a intentar." },
  CONEXION_YA_CONECTADA: { title: "Esa conexión ya está conectada", action: "No necesita un link." },
  SIN_LINK: { title: "Esta conexión no tiene un link guardado", action: "Hay que generar uno nuevo desde Spicytool o avisar a un desarrollador." },
  LINK_VENCIDO: { title: "El link de conexión ya venció", action: "Hay que generar uno nuevo desde Spicytool o avisar a un desarrollador." },
  DEMASIADOS_INTENTOS: { title: "Demasiados pedidos seguidos", action: "Esperá un minuto y volvé a probar." },
  AUDITORIA_NO_DISPONIBLE: { title: "No se pudo guardar el registro de auditoría", action: "Por seguridad no se muestra el link. Revisá que la tabla admin_audit exista en Supabase." },
  SIN_PERMISO_ACCIONES: { title: "Tu usuario no puede hacer cambios", action: "Pedile a un admin que te habilite las acciones." },
  KAPSO_NO_CONFIGURADO: { title: "El servidor no tiene configurado este pedido", action: "Avisá a un desarrollador." },
  ERROR: { title: "Error inesperado", action: "Probá de nuevo; si sigue, avisá a un desarrollador." },
};
export const explainSetupLinkError = (code) => SETUP_LINK_ERRORS[code] || SETUP_LINK_ERRORS.ERROR;
// ¿Tiene sentido ofrecer "Ver link de conexión"? Solo en conexiones pendientes y cuyo link no venció (si no se sabe el vencimiento, se ofrece).
export const canOfferSetupLink = (app, now = Date.now()) => !!app && app.status !== "success" && !(app.setupLinkExpiresAt && new Date(app.setupLinkExpiresAt).getTime() <= new Date(now).getTime());

// "vence en 14 min" / "venció"
export function expiryText(expiresAt, now = Date.now()) {
  const ms = new Date(expiresAt).getTime() - new Date(now).getTime();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "venció";
  const min = Math.ceil(ms / 60000);
  return min === 1 ? "vence en menos de 1 min" : `vence en ${min} min`;
}

// ── WhatsApp ─────────────────────────────────────────────────────────────────────────────────────────────
// Link a la conversación de WhatsApp de un teléfono (https://wa.me/<solo dígitos con código de país>). Devuelve "" si no se puede armar uno
// confiable: sin código de país no hay forma de saber a qué país pertenece el número, y un link equivocado abre el chat de OTRA persona.
//  · Con "+" o "00" adelante, el código de país está explícito: alcanza con 8 a 15 dígitos (máximo del estándar E.164).
//  · Sin "+" ni "00", hacen falta 11 dígitos o más (así vienen los guardados como 5491155550000); 10 o menos suele ser un número local.
export function waLink(phone) {
  const raw = String(phone == null ? "" : phone).trim();
  if (!raw) return "";
  const explicit = /^(\+|00)/.test(raw);
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("00")) digits = digits.slice(2);
  if (digits.length > 15) return "";
  if (explicit ? digits.length < 8 : digits.length < 11) return "";
  return "https://wa.me/" + digits;
}

// ── Cupones ────────────────────────────────────────────────────────────────────────────────────────────
// Qué se va a cobrar con un cupón aplicado a un precio de Stripe (amount en centavos). Es solo informativo para la confirmación: el
// descuento real lo aplica Stripe. Devuelve null si no se puede calcular (por ejemplo, precio negociado que no está en la lista).
export function couponSummary(price, coupon) {
  if (!price || !coupon || !Number.isFinite(Number(price.amount))) return null;
  const full = Number(price.amount);
  let disc = full;
  if (Number.isFinite(coupon.percentOff)) disc = full * (1 - coupon.percentOff / 100);
  else if (Number.isFinite(coupon.amountOff)) disc = full - coupon.amountOff;
  disc = Math.max(0, Math.round(disc));
  const cur = price.currency || "usd", money = (c) => (c % 100 === 0 ? formatPrice(c, cur) : `${String(cur).toUpperCase()} ${(c / 100).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`); // con centavos siempre 2 decimales
  const free = disc === 0;
  let text;
  if (coupon.duration === "forever") text = free ? "Gratis para siempre (no se le cobra nunca)" : `${money(disc)}/mes para siempre`;
  else if (coupon.duration === "once" || (coupon.duration === "repeating" && coupon.months === 1)) text = `${free ? "Gratis" : money(disc)} el primer mes, después ${money(full)}/mes`;
  else text = `${free ? "Gratis" : money(disc) + "/mes"} los primeros ${coupon.months} meses, después ${money(full)}/mes`;
  return { discounted: disc, full, free, forever: coupon.duration === "forever", text };
}
