// Renglón "Avisos" del menú lateral + ventanita para activar o desactivar los avisos push en ESTE dispositivo.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { pushKey, pushSubscribe, pushUnsubscribe, pushTest } from "./pushApi.js";
import { pushSupport, pushState, readEnv, urlBase64ToUint8Array, sidebarLabel, explain, DOT_TONE } from "./pushLogic.js";

const DOT = { ok: "#16A34A", warn: "#D97706", off: "#C4C4CC" };
const RED = "#EF3E3E";

// Lee cómo está este dispositivo: soporte, si el servidor tiene claves, permiso del navegador y si ya hay una suscripción.
async function inspect() {
  const support = pushSupport(readEnv());
  if (support !== "ok") return { state: pushState({ support }), publicKey: null };
  let key = { configured: false, publicKey: null };
  try { key = await pushKey(); } catch { /* sin servidor: queda como "sin configurar" */ }
  let sub = null;
  try { const reg = await navigator.serviceWorker.getRegistration("/sw.js"); sub = reg ? await reg.pushManager.getSubscription() : null; } catch { sub = null; }
  const permission = Notification.permission;
  // Si el navegador tiene la suscripción pero el servidor la perdió (por ejemplo la borró por vencida), se vuelve a registrar sin molestar.
  if (sub && permission === "granted" && key.configured) pushSubscribe(sub.toJSON()).catch(() => { /* se reintenta la próxima vez */ });
  return { state: pushState({ support, configured: key.configured, permission, subscribed: !!sub }), publicKey: key.publicKey };
}

export default function PushToggle() {
  const [info, setInfo] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);

  const reload = async () => setInfo(await inspect());
  useEffect(() => {
    let alive = true;
    inspect().then((i) => { if (alive) setInfo(i); }).catch(() => { if (alive) setInfo({ state: "no_soportado", publicKey: null }); });
    return () => { alive = false; };
  }, []);

  async function run(kind, fn) {
    setBusy(kind); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ tone: "bad", text: e.message || "No se pudo completar." }); }
    setBusy("");
  }
  const activar = () => run("on", async () => {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { await reload(); setMsg({ tone: "bad", text: perm === "denied" ? "El navegador bloqueó los avisos. Revisá el permiso de este sitio y volvé a intentar." : "No diste el permiso, así que no se activó nada." }); return; }
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(info.publicKey) });
    await pushSubscribe(sub.toJSON());
    await reload();
    setMsg({ tone: "ok", text: "Listo, los avisos quedaron activados en este dispositivo. Tocá “Probar” para ver cómo llegan." });
  });
  const desactivar = () => run("off", async () => {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) { await pushUnsubscribe(sub.endpoint).catch(() => { /* aunque el servidor no responda, se desactiva acá */ }); await sub.unsubscribe(); }
    await reload();
    setMsg({ tone: "ok", text: "Se desactivaron los avisos en este dispositivo." });
  });
  const probar = () => run("test", async () => {
    const r = await pushTest();
    setMsg(r.sent > 0 ? { tone: "ok", text: "Te mandamos un aviso de prueba. Si no lo ves en unos segundos, revisá los permisos del navegador y el modo “No molestar”." } : { tone: "bad", text: "No se pudo mandar el aviso de prueba. Probá desactivar y volver a activar los avisos." });
  });

  const state = info ? info.state : "no_soportado";
  return (
    <>
      <button type="button" onClick={() => { setMsg(null); setOpen(true); reload(); }} title="Avisos en tu dispositivo cuando te asignan algo"
        style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", background: "none", border: "none", cursor: "pointer", color: "rgba(255,255,255,0.7)", fontSize: 12.5, fontFamily: "inherit", padding: "9px 12px", textAlign: "left" }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: DOT[DOT_TONE[state]], flexShrink: 0 }} aria-hidden="true"/>
        {sidebarLabel(state)}
      </button>

      {open && createPortal(
        <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 250, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div role="dialog" aria-label="Avisos" onClick={(e) => e.stopPropagation()} style={{ background: "white", borderRadius: 16, width: "100%", maxWidth: 460, padding: 24, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#111" }}>Avisos en este dispositivo</div>
            {msg && <div role="status" style={{ fontSize: 13, borderRadius: 10, padding: "9px 12px", color: msg.tone === "ok" ? "#166534" : RED, background: msg.tone === "ok" ? "#EDFAF3" : "#FEF0F0" }}>{msg.text}</div>}
            <div style={{ fontSize: 13, color: "#555", lineHeight: 1.5 }}>{explain(state)}</div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              {state === "activo" && <button className="spicy-btn-secondary" disabled={!!busy} onClick={desactivar} style={{ color: RED, borderColor: "#FBD5D5" }}>{busy === "off" ? "Desactivando…" : "Desactivar"}</button>}
              {state === "activo" && <button className="spicy-btn-secondary" disabled={!!busy} onClick={probar}>{busy === "test" ? "Mandando…" : "Probar"}</button>}
              {state === "apagado" && <button className="spicy-btn-primary" disabled={!!busy} onClick={activar}>{busy === "on" ? "Activando…" : "Activar avisos"}</button>}
              <button className="spicy-btn-secondary" onClick={() => setOpen(false)}>Cerrar</button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
