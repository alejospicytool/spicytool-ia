// Formularios de edición de "Admin Spicy": company, ficha de contacto y cambio de plan.
// Validan con adminLogic.js antes de enviar; el error del "servidor" se muestra dentro del diálogo.
import { useRef, useState } from "react";
import { Modal } from "../revenue/revenueUi.jsx";
import { validateCompanyEdit, validateContactEdit, validatePlanAssignment, validateCancellation, CANCEL_REASON_MAX, CANCEL_COMMENTS_MAX, PAID_PLANS, planOf, planLabel, newIdempotencyKey, formatPrice, couponSummary, explainWebhookError, explainSetupLinkError, validateSupportReason, explainSupportError, expiryText, REASON_MIN, REASON_MAX, userFullName } from "./adminLogic.js";
import { useAsync } from "./adminHooks.js";
import { listPrices, listCoupons } from "./adminApi.js";

const SPICY_EMAIL_KEY = "bo_spicy_support_email"; // solo el email de la cuenta de Spicytool (nunca la contraseña)

function useSubmit(validate, onSubmit, onClose) {
  const [errors, setErrors] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(form) {
    const v = validate(form);
    if (!v.ok) { setErrors(v.errors); return; }
    setErrors({}); setBusy(true); setError("");
    try { await onSubmit(v.value); onClose(); } catch (e) { setError(e.message || String(e)); setBusy(false); }
  }
  return { errors, busy, error, submit };
}

const Field = ({ label, error, children }) => <div className="field"><label className="field-label">{label}</label>{children}{error && <div className="err" role="alert">{error}</div>}</div>;

export function EditCompanyDialog({ company, onSubmit, onClose }) {
  // Si la company no tiene créditos cargados queda vacío (no se le escribe un 0 sin querer).
  const [f, setF] = useState({ name: company.name || "", phoneNumber: company.phoneNumber || "", credits: company.credits == null ? "" : String(company.credits) });
  const { errors, busy, error, submit } = useSubmit((v) => validateCompanyEdit(v, { currentPhone: company.phoneNumber }), onSubmit, onClose);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Editar company" onClose={onClose} footer={<><button className="btn-secondary" disabled={busy} onClick={onClose}>Cancelar</button><button className="btn-primary" disabled={busy} onClick={() => submit(f)}>{busy ? "Guardando…" : "Guardar"}</button></>}>
      <Field label="Nombre de la company" error={errors.name}><input className="inp" value={f.name} onChange={set("name")} /></Field>
      <div className="grid2">
        <Field label="Teléfono" error={errors.phoneNumber}><input className="inp" value={f.phoneNumber} onChange={set("phoneNumber")} /></Field>
        <Field label="Créditos" error={errors.credits}><input className="inp" inputMode="decimal" placeholder="Sin dato" value={f.credits} onChange={set("credits")} /></Field>
      </div>
      <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>Solo se guardan los campos que cambies. “Créditos” es el dato de la company en la base; el saldo de créditos de WhatsApp está en billing y no se toca desde acá. Dejá créditos vacío para no cambiarlo.</div>
      {error && <div className="err" role="alert">{error}</div>}
    </Modal>
  );
}

export function EditContactDialog({ user, onSubmit, onClose }) {
  const [f, setF] = useState({ name: user.name || "", surname: user.surname || "", phoneNumber: user.phoneNumber || "" });
  const { errors, busy, error, submit } = useSubmit((v) => validateContactEdit(v, { currentPhone: user.phoneNumber }), onSubmit, onClose);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Editar ficha de contacto" onClose={onClose} footer={<><button className="btn-secondary" disabled={busy} onClick={onClose}>Cancelar</button><button className="btn-primary" disabled={busy} onClick={() => submit(f)}>{busy ? "Guardando…" : "Guardar"}</button></>}>
      <div className="grid2">
        <Field label="Nombre" error={errors.name}><input className="inp" value={f.name} onChange={set("name")} /></Field>
        <Field label="Apellido" error={errors.surname}><input className="inp" value={f.surname} onChange={set("surname")} /></Field>
      </div>
      <Field label="Email"><input className="inp" type="email" value={user.email || ""} disabled aria-label="Email (no editable)" /></Field>
      <div style={{ fontSize: 11, color: "var(--muted)", margin: "-4px 0 8px" }}>El email no se puede cambiar desde acá: es el login del usuario, con él se le cobra y vincula su company, campañas y landings. Solo se guardan los campos que cambies.</div>
      <Field label="Teléfono" error={errors.phoneNumber}><input className="inp" value={f.phoneNumber} onChange={set("phoneNumber")} /></Field>
      {error && <div className="err" role="alert">{error}</div>}
    </Modal>
  );
}

// Copia al portapapeles; si el navegador no deja, avisa para que se copie a mano.
function CopyButton({ text }) {
  const [state, setState] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setState("ok"); } catch { setState("fail"); }
  }
  return <button className="btn-sm" onClick={copy}>{state === "ok" ? "¡Copiado!" : state === "fail" ? "Copialo a mano" : "Copiar"}</button>;
}

const LinkBox = ({ url, label = "Link para cambiar la tarjeta" }) => (
  <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
    <input className="inp" readOnly aria-label={label} value={url} onFocus={(e) => e.target.select()} />
    <CopyButton text={url} />
  </div>
);

// Asignar o cambiar plan: el webhook COBRA la tarjeta al instante. Tres pasos: formulario → confirmación → resultado.
// Para cobrar hay que escribir esta palabra: un gesto deliberado (no basta un clic) con el cliente y el monto a la vista.
const CONFIRM_WORD = "COBRAR";
export function AssignPlanDialog({ user, onSubmit, onClose, onDone }) {
  const prices = useAsync(() => listPrices(), "prices"), coupons = useAsync(() => listCoupons(), "coupons");
  const current = planOf(user);
  const [step, setStep] = useState("form"), [plan, setPlan] = useState(PAID_PLANS.includes(current) ? current : "SpicyStart"), [priceId, setPriceId] = useState(""), [custom, setCustom] = useState(false), [manualPrice, setManualPrice] = useState("");
  const [typed, setTyped] = useState(""), [busy, setBusy] = useState(false), [errors, setErrors] = useState({}), [result, setResult] = useState(null);
  const [couponId, setCouponId] = useState("");
  const keys = useRef({}); // una clave por combinación plan+precio+cupón: reintentar la MISMA operación no cobra dos veces
  const list = prices.data || [];
  const forPlan = list.filter((p) => p.plan === plan);
  const effectivePrice = custom ? manualPrice.trim() : (priceId || (forPlan[0] && forPlan[0].id) || "");
  const known = list.find((p) => p.id === effectivePrice);
  const couponList = coupons.data || [], coupon = couponList.find((c) => c.id === couponId) || null;
  const summary = coupon && known ? couponSummary(known, coupon) : null; // qué se va a cobrar con el cupón (solo si el precio es uno de la lista)
  const wordTyped = typed.trim().toLowerCase() === CONFIRM_WORD.toLowerCase(); // escribir la palabra es la confirmación (sin distinguir mayúsculas)

  const finish = () => { if (result) onDone(); onClose(); }; // tras un intento (cobrado o no) se refresca el detalle y la auditoría
  function toConfirm() {
    const v = validatePlanAssignment({ email: user.email, plan, stripePriceId: effectivePrice });
    const errs = { ...v.errors };
    // el webhook lo rechazaría igual (YA_SUSCRIPTO): se avisa antes de llegar a la confirmación
    if (v.ok && user.stripe && user.stripe.priceId === v.value.stripePriceId) errs.stripePriceId = "El cliente ya tiene este precio. Elegí otro (otro plan, u otro precio del mismo plan).";
    setErrors(errs);
    if (Object.keys(errs).length === 0) { setTyped(""); setStep("confirm"); }
  }
  async function charge() {
    const sig = plan + "|" + effectivePrice + "|" + couponId;
    if (!keys.current[sig]) keys.current[sig] = newIdempotencyKey();
    setBusy(true);
    try { setResult({ ok: true, data: await onSubmit({ plan, stripePriceId: effectivePrice, idempotencyKey: keys.current[sig], couponId: couponId || undefined }) }); }
    catch (e) { setResult({ ok: false, code: e.code || "ERROR", message: e.message, extra: e.extra || {} }); }
    setBusy(false); setStep("result");
  }

  let body, footer;
  if (step === "form") {
    body = (<>
      <div className="confirm-text" style={{ marginBottom: 14 }}>Cliente: <b>{user.email}</b> · Plan actual: <b>{planLabel(current)}</b></div>
      <div className="field"><label className="field-label">Plan nuevo</label>
        <select className="inp" aria-label="Plan nuevo" value={plan} onChange={(e) => { setPlan(e.target.value); setPriceId(""); setCustom(false); }}>{PAID_PLANS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
        {errors.plan && <div className="err" role="alert">{errors.plan}</div>}
      </div>
      <div className="field"><label className="field-label">Precio de Stripe (decide el monto que se cobra)</label>
        <select className="inp" aria-label="Precio de Stripe" disabled={prices.loading} value={custom ? "__otro" : effectivePrice} onChange={(e) => { if (e.target.value === "__otro") setCustom(true); else { setCustom(false); setPriceId(e.target.value); } }}>
          {forPlan.map((p) => <option key={p.id} value={p.id}>{formatPrice(p.amount, p.currency)}/mes · {p.nickname}</option>)}
          <option value="__otro">Otro precio (pegar el id de Stripe)…</option>
        </select>
        {custom && <input className="inp" style={{ marginTop: 8 }} aria-label="Id del precio" placeholder="price_…" value={manualPrice} onChange={(e) => setManualPrice(e.target.value)} />}
        {errors.stripePriceId && <div className="err" role="alert">{errors.stripePriceId}</div>}
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>El mismo plan se puede vender a distintos precios (estándar, negociado, promoción).</div>
      </div>
      {couponList.length > 0 && (
        <div className="field"><label className="field-label">Cupón (opcional)</label>
          <select className="inp" aria-label="Cupón" value={couponId} onChange={(e) => setCouponId(e.target.value)}>
            <option value="">Sin cupón</option>
            {couponList.map((c) => <option key={c.id} value={c.id}>{c.label} · {c.code}</option>)}
          </select>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>El descuento lo aplica Stripe sobre el precio elegido. Elegí el precio estándar: el cupón ya hace el descuento.</div>
        </div>
      )}
    </>);
    footer = <><button className="btn-secondary" onClick={finish}>Cancelar</button><button className="btn-primary" disabled={prices.loading} onClick={toConfirm}>Continuar</button></>;
  } else if (step === "confirm") {
    body = (<>
      <dl className="kv" style={{ marginBottom: 14 }}>
        <div><dt>Cliente</dt><dd>{user.email}</dd></div><div><dt>Plan</dt><dd>{planLabel(current)} → <b>{plan}</b></dd></div>
        <div><dt>Precio</dt><dd>{known ? <><b>{formatPrice(known.amount, known.currency)}/mes</b> · {known.nickname}</> : "Monto según Stripe"}<div style={{ fontSize: 11, color: "var(--muted)" }}>{effectivePrice}</div></dd></div>
        {coupon && <div><dt>Cupón</dt><dd><b>{coupon.label}</b> · {coupon.code}<div style={{ fontSize: 12, marginTop: 2 }}>{summary ? <>Se cobra: <b>{summary.text}</b></> : "El descuento lo aplica Stripe (no se puede calcular con un precio que no está en la lista)."}</div></dd></div>}
      </dl>
      {summary && summary.free && <div className="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", marginBottom: 12 }}><span>Con este cupón el cliente <b>no paga{summary.forever ? " nunca" : " ese período"}</b>. Confirmá que es lo que querés.</span></div>}
      <div className="alert" style={{ background: "#FEF0F0", color: "#C42F2F", border: "1px solid #F8CACA" }}><span>{summary && summary.free ? "Se asigna el plan" : <>Se cobra <b>ahora</b></>} a la tarjeta que el cliente ya tiene guardada en Stripe. Esto no se puede deshacer desde el backoffice.</span></div>
      <div className="field" style={{ marginTop: 12 }}><label className="field-label">Para confirmar, escribí <b>{CONFIRM_WORD}</b> (se le cobra a {user.email})</label>
        <input className="inp" aria-label="Palabra de confirmación" autoComplete="off" placeholder={CONFIRM_WORD} value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
    </>);
    footer = <><button className="btn-secondary" disabled={busy} onClick={() => setStep("form")}>Volver</button><button className="btn-primary" disabled={!wordTyped || busy} onClick={charge}>{busy ? "Cobrando…" : "Cobrar y asignar plan"}</button></>;
  } else if (result.ok) {
    const d = result.data, warn = !d.oldSubscriptionCancelled || (d.billingFailures || []).length > 0;
    body = (<>
      <div className="alert" style={{ background: "#EDFAF3", color: "#15803D", border: "1px solid #BFE8D0" }}>Listo: se cobró y <b>{d.userEmail}</b> pasó de {planLabel(d.previousPlan)} a <b>{d.plan}</b>.</div>
      <dl className="kv"><div><dt>Suscripción nueva</dt><dd>{d.stripeSubscriptionId}</dd></div><div><dt>Precio</dt><dd>{d.stripePriceId}</dd></div>{coupon && <div><dt>Cupón</dt><dd>{coupon.label}</dd></div>}</dl>
      {!d.oldSubscriptionCancelled && <div className="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", marginTop: 12 }}>La suscripción anterior <b>no se pudo cancelar</b>: cancelala a mano en Stripe.</div>}
      {(d.billingFailures || []).length > 0 && <div className="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", marginTop: 12 }}>No se pudieron actualizar los créditos de {d.billingFailures.length} company(s).</div>}
      {d.auditWarning && <div className="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", marginTop: 12 }}>El cobro salió bien, pero <b>no se pudo guardar el registro de auditoría</b>. Avisá a un desarrollador (queda en el log del servidor).</div>}
      {!warn && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 12 }}>El equipo recibe el aviso en Discord automáticamente.</div>}
    </>);
    footer = <button className="btn-primary" onClick={finish}>Cerrar</button>;
  } else {
    const ex = explainWebhookError(result.code);
    body = (<>
      <div className="alert" style={{ background: "#FEF0F0", color: "#C42F2F", border: "1px solid #F8CACA", alignItems: "flex-start", flexDirection: "column", gap: 4 }}>
        <b>{ex.title}</b><span>{ex.action}</span>
        <span style={{ fontSize: 11 }}>{result.code}{result.extra.decline_code ? ` · ${result.extra.decline_code}` : ""}{result.message ? ` · ${result.message}` : ""}</span>
      </div>
      {result.extra.paymentMethodUpdateUrl && <div style={{ marginTop: 12 }}><div className="field-label">Link para que el cliente cargue o cambie la tarjeta</div><LinkBox url={result.extra.paymentMethodUpdateUrl} /></div>}
      {result.code === "RESULTADO_INCIERTO"
        ? <div style={{ fontSize: 11, color: "#92400E", marginTop: 12 }}><b>Puede que sí se haya cobrado.</b> Mirá Stripe antes de reintentar.</div>
        : <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 12 }}>No se cobró nada y el plan del cliente no cambió.</div>}
    </>);
    footer = <><button className="btn-secondary" onClick={finish}>Cerrar</button><button className="btn-primary" onClick={() => { setTyped(""); setStep("confirm"); }}>Reintentar</button></>;
  }
  return <Modal title="Asignar plan (cobra la tarjeta)" onClose={busy ? () => {} : finish} footer={footer}>{body}</Modal>;
}

// Link de Stripe para que el cliente agregue o cambie su tarjeta. Se genera a pedido (cada uno es de un solo uso).
export function CardLinkDialog({ user, onSubmit, onClose }) {
  const [state, setState] = useState({ busy: false, data: null, error: "" });
  async function generate() {
    setState({ busy: true, data: null, error: "" });
    try { setState({ busy: false, data: await onSubmit(), error: "" }); }
    catch (e) { const ex = explainWebhookError(e.code); setState({ busy: false, data: null, error: `${ex.title}. ${ex.action}` }); }
  }
  return (
    <Modal title="Link para cambiar la tarjeta" onClose={state.busy ? () => {} : onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cerrar</button><button className="btn-primary" disabled={state.busy} onClick={generate}>{state.busy ? "Generando…" : state.data ? "Generar otro" : "Generar link"}</button></>}>
      <div className="confirm-text">Cliente: <b>{user.email}</b></div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "8px 0" }}>No cobra nada ni cambia la suscripción. El link es de un solo uso y vence a los pocos minutos: generá uno nuevo cada vez, no lo guardes.</div>
      {state.data && <LinkBox url={state.data.paymentMethodUpdateUrl} />}
      {state.error && <div className="err" role="alert">{state.error}</div>}
    </Modal>
  );
}

// Cancelar la suscripción: Spicytool la cancela en Stripe y pasa al cliente a Freemium AL INSTANTE (campañas y landings de las demás companies se pausan, se quitan los
// dominios propios). No hay "al final del período", no reembolsa y no se deshace desde acá. Pide un motivo y que se escriba el email del cliente.
const WARN = { background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0" };
export function CancelSubscriptionDialog({ user, onSubmit, onClose, onDone }) {
  const [reason, setReason] = useState(""), [comments, setComments] = useState(""), [typed, setTyped] = useState("");
  const [touched, setTouched] = useState(false), [busy, setBusy] = useState(false), [result, setResult] = useState(null);
  const current = planOf(user);
  const v = validateCancellation({ email: user.email, reason, comments, confirmEmail: typed });
  const finish = () => { if (result) onDone(); onClose(); }; // tras un intento (con o sin éxito) se refresca el detalle y la auditoría
  async function cancel() {
    setTouched(true);
    if (!v.ok) return;
    setBusy(true);
    try { setResult({ ok: true, data: await onSubmit({ reason: v.value.reason, comments: v.value.comments, confirmEmail: typed.trim() }) }); }
    catch (e) { setResult({ ok: false, code: e.code || "ERROR", message: e.message, extra: e.extra || {} }); }
    setBusy(false);
  }

  let body, footer;
  if (!result) {
    body = (<>
      <dl className="kv" style={{ marginBottom: 12 }}>
        <div><dt>Cliente</dt><dd>{user.email}</dd></div>
        <div><dt>Plan actual</dt><dd>{planLabel(current)}</dd></div>
        <div><dt>Suscripción en Stripe</dt><dd>{(user.stripe && user.stripe.subscriptionId) || (user.subscription && user.subscription.subscriptionId) || "—"}</dd></div>
      </dl>
      <div className="alert" style={{ background: "#FEF0F0", color: "#C42F2F", border: "1px solid #F8CACA", alignItems: "flex-start", flexDirection: "column", gap: 4, marginBottom: 12 }}>
        <b>La baja es inmediata y no se puede deshacer desde acá.</b>
        <span>Se cancela la suscripción en Stripe (sin reembolso) y el cliente pasa a <b>Freemium ahora</b>, aunque ya haya pagado el período. Queda una sola company visible: las demás se ocultan, se pausan sus campañas de Google Ads y se suspenden sus landings. Se quitan los dominios propios. Si estaba en prueba gratis, se desconectan las líneas de WhatsApp que paga Spicytool.</span>
        <span>Para volver a un plan pago hay que asignarlo de nuevo (eso cobra). Si prefieren que siga hasta el fin del período, cancelen en Stripe con “al final del período”.</span>
      </div>
      <Field label="Motivo de la baja" error={touched && v.errors.reason}>
        <input className="inp" aria-label="Motivo de la baja" maxLength={CANCEL_REASON_MAX + 50} placeholder="Ej.: Pidió la baja por WhatsApp" value={reason} onChange={(e) => setReason(e.target.value)} />
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>Queda en el registro y en el aviso de Discord (se muestran los primeros {CANCEL_REASON_MAX} caracteres).</div>
      </Field>
      <Field label="Notas (opcional)" error={touched && v.errors.comments}>
        <textarea className="inp" rows={2} aria-label="Notas" maxLength={CANCEL_COMMENTS_MAX + 100} placeholder="Ej.: Ticket #1234, confirmado con el dueño" value={comments} onChange={(e) => setComments(e.target.value)} />
      </Field>
      <Field label={<>Para confirmar, escribí el email del cliente: <b>{user.email}</b></>} error={touched && v.errors.confirmEmail}>
        <input className="inp" aria-label="Email de confirmación" autoComplete="off" placeholder={user.email} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </Field>
    </>);
    footer = <><button className="btn-secondary" disabled={busy} onClick={onClose}>Volver sin cancelar</button><button className="btn-danger" disabled={busy || !v.ok} onClick={cancel}>{busy ? "Cancelando…" : "Cancelar suscripción ahora"}</button></>;
  } else if (result.ok) {
    const d = result.data, steps = d.failedSteps || [], kerr = d.kapsoLineErrors || [];
    body = (<>
      {d.alreadyFreemium
        ? <div className="alert" style={WARN}>Este cliente <b>ya estaba en Freemium</b>: no se cambió nada.</div>
        : <div className="alert" style={{ background: "#EDFAF3", color: "#15803D", border: "1px solid #BFE8D0" }}>Listo: <b>{d.userEmail}</b> pasó de {planLabel(d.previousPlan)} a <b>Freemium</b>{d.stripeSubscriptionCancelled ? " y su suscripción de Stripe quedó cancelada" : ""}.</div>}
      {!d.alreadyFreemium && <dl className="kv" style={{ marginTop: 12 }}><div><dt>Suscripción cancelada</dt><dd>{d.stripeSubscriptionId || "—"}</dd></div>{d.kapsoLinesReleased != null && <div><dt>Líneas de WhatsApp liberadas</dt><dd>{d.kapsoLinesReleased}</dd></div>}</dl>}
      {steps.length > 0 && <div className="alert" style={{ ...WARN, marginTop: 12, alignItems: "flex-start", flexDirection: "column", gap: 4 }}><b>El cliente ya está en Freemium, pero estos pasos no se completaron y hay que resolverlos a mano:</b><ul style={{ margin: 0, paddingLeft: 18 }}>{steps.map((t, i) => <li key={i}>{String(t)}</li>)}</ul></div>}
      {kerr.length > 0 && <div className="alert" style={{ ...WARN, marginTop: 12, alignItems: "flex-start", flexDirection: "column", gap: 4 }}><b>No se pudieron liberar algunas líneas de WhatsApp:</b><ul style={{ margin: 0, paddingLeft: 18 }}>{kerr.map((t, i) => <li key={i}>{String(t)}</li>)}</ul></div>}
      {d.auditWarning && <div className="alert" style={{ ...WARN, marginTop: 12 }}>La baja salió bien, pero <b>no se pudo guardar el registro de auditoría</b>. Avisá a un desarrollador (queda en el log del servidor).</div>}
      {!d.alreadyFreemium && steps.length === 0 && !d.auditWarning && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 12 }}>El equipo recibe el aviso en Discord automáticamente. Métricas se actualiza sola cuando Stripe lo informa.</div>}
    </>);
    footer = <button className="btn-primary" onClick={finish}>Cerrar</button>;
  } else {
    const ex = explainWebhookError(result.code);
    body = (<>
      <div className="alert" style={{ background: "#FEF0F0", color: "#C42F2F", border: "1px solid #F8CACA", alignItems: "flex-start", flexDirection: "column", gap: 4 }}>
        <b>{ex.title}</b><span>{ex.action}</span>
        <span style={{ fontSize: 11 }}>{result.code}{result.message ? ` · ${result.message}` : ""}</span>
      </div>
      {result.code === "CANCELACION_INCIERTA"
        ? <div style={{ fontSize: 11, color: "#92400E", marginTop: 12 }}><b>Puede que sí se haya cancelado.</b> Mirá Discord y Stripe antes de reintentar.</div>
        : <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 12 }}>No se cambió nada: el cliente sigue con su plan.</div>}
    </>);
    footer = <><button className="btn-secondary" onClick={finish}>Cerrar</button><button className="btn-primary" onClick={() => setResult(null)}>Volver al formulario</button></>;
  }
  return <Modal title="Cancelar suscripción (pasa a Freemium)" onClose={busy ? () => {} : finish} footer={footer}>{body}</Modal>;
}

// Link para que el cliente termine de conectar su número de WhatsApp (conexión pendiente de Kapso). Se pide recién al apretar el botón (queda registrado
// quién lo vio) y solo se muestra acá: no se guarda en ningún lado. Si hay un error, se explica con qué hacer.
export function KapsoSetupLinkDialog({ app, onSubmit, onClose }) {
  const [state, setState] = useState({ busy: false, data: null, error: "" });
  async function show() {
    setState({ busy: true, data: null, error: "" });
    try { setState({ busy: false, data: await onSubmit(), error: "" }); }
    catch (e) { const ex = explainSetupLinkError(e.code); setState({ busy: false, data: null, error: `${ex.title}. ${ex.action}` }); }
  }
  const name = [app.alias || "Sin nombre", app.displayPhoneNumber].filter(Boolean).join(" · ");
  return (
    <Modal title="Link de conexión de WhatsApp" onClose={state.busy ? () => {} : onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cerrar</button>{!state.data && <button className="btn-primary" disabled={state.busy} onClick={show}>{state.busy ? "Buscando…" : "Mostrar link"}</button>}</>}>
      <div className="confirm-text">Conexión: <b>{name}</b>{app.companyName ? <> · {app.companyName}</> : null}</div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "8px 0" }}>Es el link que el cliente usa para terminar de conectar su número. Mandáselo a esa persona y a nadie más: con él se conecta un número a esta cuenta. Queda registrado quién lo vio.</div>
      {state.data && (
        <>
          <LinkBox url={state.data.url} label="Link de conexión de WhatsApp" />
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>{state.data.expiresAt ? `Vence el ${new Date(state.data.expiresAt).toLocaleString("es-AR", { dateStyle: "medium", timeStyle: "short" })}.` : "No se sabe cuándo vence."}</div>
        </>
      )}
      {state.error && <div className="err" role="alert">{state.error}</div>}
    </Modal>
  );
}

// Entrar como usuario (sesión de soporte). Pide un motivo obligatorio y avisa que queda registrado. El link se ve una sola vez.
export function SupportSessionDialog({ user, onSubmit, onClose, onDone, needsCredentials = false }) {
  const [reason, setReason] = useState(""), [ack, setAck] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [touched, setTouched] = useState(false), [result, setResult] = useState(null);
  // Con el servidor real hace falta la cuenta de Spicytool de quien pide el acceso. El email se recuerda en este navegador; la contraseña NUNCA se guarda y se borra apenas se usa.
  const [spicyEmail, setSpicyEmail] = useState(() => { try { return localStorage.getItem(SPICY_EMAIL_KEY) || ""; } catch { return ""; } }), [spicyPass, setSpicyPass] = useState("");
  const v = validateSupportReason(reason);
  const credsOk = !needsCredentials || (spicyEmail.trim() !== "" && spicyPass !== "");
  const finish = () => { if (result || error) onDone(); onClose(); };
  async function generate() {
    setTouched(true);
    if (!v.ok || !credsOk) return;
    setBusy(true); setError("");
    const creds = needsCredentials ? { email: spicyEmail.trim(), password: spicyPass } : null;
    setSpicyPass(""); // la contraseña no se queda en pantalla ni en memoria del formulario
    try {
      setResult(await onSubmit(v.value, creds));
      if (creds) { try { localStorage.setItem(SPICY_EMAIL_KEY, creds.email); } catch { /* sin almacenamiento: se escribe de nuevo la próxima vez */ } }
    }
    catch (e) { const ex = explainSupportError(e.code); setError(`${ex.title}. ${ex.action}`); }
    setBusy(false);
  }
  const footer = result
    ? <><button className="btn-secondary" onClick={finish}>Cerrar</button><a className="btn-primary" style={{ textDecoration: "none", display: "inline-block" }} href={result.url} target="_blank" rel="noopener noreferrer">Abrir sesión</a></>
    : <><button className="btn-secondary" disabled={busy} onClick={finish}>Cancelar</button><button className="btn-primary" disabled={busy || !ack || !credsOk} onClick={generate}>{busy ? "Generando…" : "Generar link de soporte"}</button></>;
  return (
    <Modal title="Entrar como usuario (soporte)" onClose={busy ? () => {} : finish} footer={footer}>
      <dl className="kv" style={{ marginBottom: 14 }}>
        <div><dt>Usuario</dt><dd>{userFullName(user)}<div style={{ fontSize: 11, color: "var(--muted)" }}>{user.email}</div></dd></div>
      </dl>
      {result ? (<>
        <div className="alert" style={{ background: "#EDFAF3", color: "#15803D", border: "1px solid #BFE8D0" }}>Link generado: {expiryText(result.expiresAt)}.</div>
        <LinkBox url={result.url} />
        <ul style={{ fontSize: 12, color: "var(--muted)", margin: "12px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
          <li>Abrilo en una <b>ventana privada</b>, para que la sesión del cliente no pise la tuya.</li>
          <li>Es una llave a esa cuenta: no lo pegues en chats ni tickets.</li>
          <li>Quedó registrado quién entró, a qué cuenta y por qué. El link no se guarda.</li>
        </ul>
      </>) : (<>
        <div className="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", alignItems: "flex-start" }}>Vas a poder ver y actuar en la cuenta de un cliente. Entrá solo para resolver un caso concreto: queda registrado con tu nombre y el motivo.</div>
        <div className="field" style={{ marginTop: 14 }}>
          <label className="field-label" htmlFor="support-reason">Motivo (obligatorio)</label>
          <textarea id="support-reason" className="inp" rows={3} maxLength={REASON_MAX + 50} placeholder="Ej: ticket 4821: el cliente no ve sus contactos" value={reason} onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} />
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted)", marginTop: 4 }}><span>{touched && !v.ok ? <span className="err" role="alert">{v.error}</span> : `Mínimo ${REASON_MIN} caracteres`}</span><span>{v.value.length}/{REASON_MAX}</span></div>
        </div>
        {needsCredentials && (
          <div className="field" style={{ marginTop: 12 }}>
            <div className="field-label">Tu cuenta de Spicytool</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="inp" type="email" aria-label="Email de tu cuenta de Spicytool" autoComplete="off" placeholder="Email con el que entrás a Spicytool" value={spicyEmail} onChange={(e) => setSpicyEmail(e.target.value)} style={{ flex: "1 1 200px" }} />
              <input className="inp" type="password" aria-label="Contraseña de tu cuenta de Spicytool" autoComplete="off" placeholder="Contraseña de Spicytool" value={spicyPass} onChange={(e) => setSpicyPass(e.target.value)} style={{ flex: "1 1 160px" }} />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>Se usa solo para pedir este link y se descarta: no se guarda en ningún lado. Es la cuenta de Spicytool, no la del backoffice.</div>
          </div>
        )}
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />Entiendo que esta sesión queda registrada a mi nombre.</label>
        {error && <div className="err" role="alert" style={{ marginTop: 10 }}>{error}</div>}
      </>)}
    </Modal>
  );
}
