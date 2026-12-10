// API del backoffice. Casi todo es LECTURA. Escribe solo: el cambio y la baja de suscripción y el link de tarjeta (billing.js, vía los webhooks
// de Spicytool) pausar/activar/editar una company (companies.js) y editar la ficha de un usuario (users.js): todos un $set en Mongo. Cada pedido exige un admin autenticado; los errores nunca devuelven detalles internos.
// "queries" y "authenticate" se inyectan: así se prueba sin Mongo ni Supabase (app.test.js).
import express from "express";

const ID_RE = /^[0-9a-f]{24}$/i;
const int = (v, def, min, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; };
const text = (v) => String(v ?? "").slice(0, 100);
const flag = (v) => v === "1" || v === "true";

export function createApp({ queries, authenticate, authenticateUser = null, calendar = null, followup = null, push = null, appUrl = "https://backoffice.wearespicy.net", billing, companies, users, audit, kapso = null, support = null, prices = [], log = console.error }) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

  // Google Calendar: lo usa cualquier persona con sesión del backoffice (no hace falta ser admin de Admin Spicy), por eso va ANTES del control de admin.
  // La vuelta de Google (/callback) no trae sesión: se identifica con el "state" firmado que se armó al empezar.
  if (calendar) {
    const cal = express.Router();
    cal.use(express.json({ limit: "2kb" }));
    cal.get("/callback", async (req, res, next) => {
      try {
        const base = String(appUrl).replace(/\/+$/, "");
        // Si la persona canceló en la pantalla de Google, vuelve con ?error=…: no hay nada que guardar.
        if (req.query.error) return res.redirect(302, `${base}/?calendar=denegado`);
        const r = await calendar.finishConnect({ code: String(req.query.code || ""), state: String(req.query.state || "") });
        res.redirect(302, `${base}/?calendar=${r.ok ? "ok" : encodeURIComponent(r.error || "error")}`);
      } catch (e) { next(e); }
    });
    cal.use(async (req, res, next) => {
      try {
        const user = authenticateUser ? await authenticateUser(req.headers.authorization) : null;
        if (!user) return res.status(401).json({ error: "No autorizado" });
        req.calUser = user;
        next();
      } catch (e) { next(e); }
    });
    const wrap = (h) => async (req, res, next) => { try { await h(req, res); } catch (e) { next(e); } };
    cal.get("/status", wrap(async (req, res) => res.json(await calendar.status(req.calUser.id))));
    cal.post("/connect", wrap(async (req, res) => { const r = calendar.startConnect(req.calUser); res.status(r.status).json(r.body); }));
    cal.post("/disconnect", wrap(async (req, res) => res.json(await calendar.disconnect(req.calUser.id))));
    // Concilia todo (tareas y pasos de todas las personas conectadas). El front lo pide después de guardar; no espera el resultado.
    cal.post("/sync", wrap(async (req, res) => { const s = await calendar.reconcile(); res.json({ ok: true, ...s }); }));
    app.use("/api/admin/calendar", cal);
  }

  // Seguimiento de clientes → tareas: lo dispara cualquier persona con sesión después de guardar algo en Seguimiento, para que la tarea aparezca (o se finalice) al instante.
  // La regla vive en el servidor (server/followupSync.js); el pedido no manda ningún dato, solo pide "conciliar".
  if (followup) {
    const fu = express.Router();
    fu.use(async (req, res, next) => {
      try {
        const user = authenticateUser ? await authenticateUser(req.headers.authorization) : null;
        if (!user) return res.status(401).json({ error: "No autorizado" });
        next();
      } catch (e) { next(e); }
    });
    fu.post("/sync", async (req, res, next) => { try { res.json({ ok: true, ...(await followup.sync()) }); } catch (e) { next(e); } });
    app.use("/api/admin/followup", fu);
  }

  // Avisos push: cada persona activa / desactiva los suyos en cada dispositivo. Todo va con la sesión de quien lo pide: nadie toca la suscripción de otro.
  if (push) {
    const pr = express.Router();
    pr.use(express.json({ limit: "4kb" }));
    pr.use(async (req, res, next) => {
      try {
        const user = authenticateUser ? await authenticateUser(req.headers.authorization) : null;
        if (!user) return res.status(401).json({ error: "No autorizado" });
        req.pushUser = user;
        next();
      } catch (e) { next(e); }
    });
    const wrap = (h) => async (req, res, next) => { try { await h(req, res); } catch (e) { next(e); } };
    // La clave pública la necesita el navegador para suscribirse; si el servidor no tiene claves, "configured" es false y la pantalla lo avisa.
    pr.get("/key", wrap(async (req, res) => res.json({ configured: push.configured, publicKey: push.publicKey })));
    pr.post("/subscribe", wrap(async (req, res) => {
      if (!push.configured) return res.status(503).json({ code: "PUSH_NO_CONFIGURADO", message: "Los avisos todavía no están configurados en el servidor." });
      const sub = push.clean(req.body && req.body.subscription);
      if (!sub) return res.status(400).json({ code: "SUSCRIPCION_INVALIDA", message: "El navegador mandó una suscripción que no se puede usar." });
      await push.subscribe(req.pushUser.id, sub, String(req.headers["user-agent"] || ""));
      res.json({ ok: true });
    }));
    pr.post("/unsubscribe", wrap(async (req, res) => { await push.unsubscribe(req.pushUser.id, String((req.body && req.body.endpoint) || "")); res.json({ ok: true }); }));
    pr.post("/test", wrap(async (req, res) => res.json(await push.sendTest(req.pushUser.id))));
    app.use("/api/admin/push", pr);
  }

  app.use("/api/admin", async (req, res, next) => {
    try {
      const admin = await authenticate(req.headers.authorization);
      if (!admin) return res.status(401).json({ error: "No autorizado" });
      req.admin = admin;
      req.token = String(req.headers.authorization).trim().replace(/^Bearer\s+/, ""); // el mismo token del admin, para escribir la auditoría a su nombre
      // Quien solo tiene permiso de ver ("read") puede consultar pero no hacer ningún cambio: todo lo que no sea lectura se frena acá.
      if (req.method !== "GET" && req.method !== "HEAD" && !admin.canAct) {
        return res.status(403).json({ code: "SIN_PERMISO_ACCIONES", message: "Tu usuario puede ver Admin Spicy pero no hacer cambios. Pedile a un admin que te habilite las acciones." });
      }
      next();
    } catch (e) { next(e); }
  });
  app.use("/api/admin", express.json({ limit: "10kb" }));

  const route = (handler) => async (req, res, next) => { try { await handler(req, res); } catch (e) { next(e); } };
  const needId = (req, res) => { if (!ID_RE.test(req.params.id)) { res.status(400).json({ error: "Id inválido" }); return false; } return true; };
  const orNotFound = (res, v) => (v == null ? res.status(404).json({ error: "No encontrado" }) : res.json(v));

  app.get("/api/admin/health", route(async (req, res) => res.json(await queries.health())));
  // Qué puede hacer quien está conectado (el front deshabilita los botones de cambios si no puede). La que manda es esta API: el front solo lo refleja.
  app.get("/api/admin/me", route(async (req, res) => res.json({ email: req.admin.email, level: req.admin.level, canAct: !!req.admin.canAct, support: !!(support && support.isAllowed(req.admin)) })));

  app.get("/api/admin/users", route(async (req, res) => res.json(await queries.listUsers({
    search: text(req.query.search), page: int(req.query.page, 1, 1, 100000), pageSize: int(req.query.pageSize, 8, 1, 50), owners: flag(req.query.owners), activeOnly: flag(req.query.activeOnly), plan: text(req.query.plan),
  }))));
  app.get("/api/admin/users/:id", route(async (req, res) => { if (needId(req, res)) orNotFound(res, await queries.getUser(req.params.id)); }));

  app.get("/api/admin/companies", route(async (req, res) => res.json(await queries.listCompanies({
    status: req.query.status === "paused" ? "paused" : "active", search: text(req.query.search), plan: text(req.query.plan), page: int(req.query.page, 1, 1, 100000), pageSize: int(req.query.pageSize, 8, 1, 50),
  }))));
  app.get("/api/admin/companies/:id", route(async (req, res) => { if (needId(req, res)) orNotFound(res, await queries.getCompanyBundle(req.params.id)); }));
  app.get("/api/admin/companies/:id/users", route(async (req, res) => { if (needId(req, res)) orNotFound(res, await queries.listCompanyUsers(req.params.id)); }));

  // Conexiones de WhatsApp (Kapso) de todas las companies: por defecto las pendientes de conexión, de companies activas.
  app.get("/api/admin/kapso-apps", route(async (req, res) => res.json(await queries.listKapsoApps({
    status: ["connected", "all"].includes(req.query.status) ? req.query.status : "pending", search: text(req.query.search),
    activeOnly: req.query.activeOnly === undefined ? true : flag(req.query.activeOnly), page: int(req.query.page, 1, 1, 100000), pageSize: int(req.query.pageSize, 10, 1, 50),
  }))));

  app.get("/api/admin/stripe-customers", route(async (req, res) => res.json(await queries.listStripeCustomers())));
  // Cuentas con plan que cobra (para ver cuáles no están en Métricas).
  app.get("/api/admin/billing-accounts", route(async (req, res) => res.json(await queries.listBillingAccounts())));

  app.get("/api/admin/pipelines/:id/stages", route(async (req, res) => { if (needId(req, res)) res.json(await queries.getPipelineStages(req.params.id)); }));

  app.get("/api/admin/support-sessions", route(async (req, res) => res.json(await queries.listSupportSessions({
    search: text(req.query.search), page: int(req.query.page, 1, 1, 100000), pageSize: int(req.query.pageSize, 10, 1, 50),
  }))));

  // Precios estándar de los planes (los negociados se pegan a mano en el formulario)
  app.get("/api/admin/prices", route(async (req, res) => res.json(prices)));
  // Cupones disponibles para "Asignar plan" (vacío hasta que el servidor esté configurado para mandarlos al webhook)
  app.get("/api/admin/coupons", route(async (req, res) => res.json(billing.couponList())));

  // Registro de auditoría (acciones hechas desde el backoffice)
  app.get("/api/admin/audit", route(async (req, res) => {
    const companyId = req.query.companyId ? String(req.query.companyId) : null;
    if (companyId && !ID_RE.test(companyId)) return res.status(400).json({ error: "Id inválido" });
    res.json(await audit.list(req.token, { companyId, limit: int(req.query.limit, 50, 1, 200) }));
  }));

  // ÚNICAS escrituras de suscripción: cambian el plan (COBRA), lo cancelan (pasa a Freemium) o generan el link de tarjeta, vía webhooks de Spicytool.
  const billed = (fn) => route(async (req, res) => { if (!needId(req, res)) return; const r = await fn(req); res.status(r.status).json(r.body); });
  app.post("/api/admin/users/:id/subscription", billed((req) => billing.assignPlan(req.admin, req.token, req.params.id, req.body)));
  app.post("/api/admin/users/:id/cancel-subscription", billed((req) => billing.cancelSubscription(req.admin, req.token, req.params.id, req.body)));
  app.post("/api/admin/users/:id/payment-method-url", billed((req) => billing.paymentMethodUrl(req.admin, req.token, req.params.id)));
  // "Entrar como usuario": devuelve un link de un solo uso a la cuenta de un cliente. La contraseña de Spicytool de quien lo pide viaja solo en este pedido
  // y no se guarda ni se loguea (ver server/support.js). La respuesta nunca se cachea (Cache-Control: no-store más arriba).
  app.post("/api/admin/users/:id/support-link", billed((req) => (support ? support.createLink(req.admin, req.token, req.params.id, req.body || {}) : { status: 503, body: { code: "SOPORTE_NO_CONFIGURADO", message: "El servidor todavía no tiene configurado el acceso de soporte." } })));

  // Pausar / activar una company (escribe solo el campo status en Mongo, con auditoría previa).
  app.post("/api/admin/companies/:id/status", route(async (req, res) => {
    if (!needId(req, res)) return;
    const r = await companies.setStatus(req.admin, req.token, req.params.id, req.body && req.body.status);
    res.status(r.status).json(r.body);
  }));

  // Editar nombre, teléfono y créditos de una company (solo los campos que cambiaron, con auditoría previa).
  app.post("/api/admin/companies/:id", route(async (req, res) => {
    if (!needId(req, res)) return;
    const r = await companies.edit(req.admin, req.token, req.params.id, req.body);
    res.status(r.status).json(r.body);
  }));

  // Editar la ficha de contacto de un usuario: nombre, apellido y teléfono (el email NO se edita desde acá).
  app.post("/api/admin/users/:id", route(async (req, res) => {
    if (!needId(req, res)) return;
    const r = await users.editContact(req.admin, req.token, req.params.id, req.body);
    res.status(r.status).json(r.body);
  }));

  // Cambiar qué conexión de WhatsApp (Kapso) usa un usuario: escribe solo users.kapso.kapsoAppId, con auditoría previa (server/kapso.js).
  app.post("/api/admin/users/:id/kapso-app", route(async (req, res) => {
    if (!needId(req, res)) return;
    const r = kapso ? await kapso.setUserApp(req.admin, req.token, req.params.id, req.body && req.body.appId) : { status: 503, body: { code: "KAPSO_NO_CONFIGURADO", message: "El servidor todavía no tiene configurado este cambio." } };
    res.status(r.status).json(r.body);
  }));

  // Link de conexión de una conexión de WhatsApp pendiente (para mandárselo al cliente). Es POST a propósito: queda detrás del permiso de acciones y la respuesta no se cachea.
  app.post("/api/admin/kapso-apps/:id/setup-link", route(async (req, res) => {
    if (!needId(req, res)) return;
    const r = kapso ? await kapso.getSetupLink(req.admin, req.token, req.params.id) : { status: 503, body: { code: "KAPSO_NO_CONFIGURADO", message: "El servidor todavía no tiene configurado este pedido." } };
    res.status(r.status).json(r.body);
  }));

  // Todo lo demás (cualquier otro POST/PATCH/PUT/DELETE) no existe.
  app.use("/api/admin", (req, res) => res.status(404).json({ error: "No existe" }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "Cuerpo inválido" });
    log("Error en la API:", err && err.message);
    res.status(500).json({ error: "Error del servidor" });
  });
  return app;
}
