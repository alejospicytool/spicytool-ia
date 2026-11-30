// Reglas de los avisos push en pantalla. Todo puro (el navegador se pasa como dato) para poder probarlo.

// La clave pública llega en base64 "url-safe"; el navegador la pide como bytes.
export function urlBase64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (String(b64).length % 4)) % 4);
  const raw = atob((String(b64) + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// ¿Este navegador puede recibir avisos? env = { hasServiceWorker, hasPush, hasNotification, isIOS, isStandalone }.
// En iPhone / iPad solo funcionan si el backoffice está agregado a la pantalla de inicio.
export function pushSupport(env = {}) {
  if (env.isIOS && !env.isStandalone) return "ios_instalar";
  if (!env.hasServiceWorker || !env.hasPush || !env.hasNotification) return "no_soportado";
  return "ok";
}

// Estado final de la pantalla: 'no_soportado' | 'ios_instalar' | 'sin_configurar' | 'bloqueado' | 'apagado' | 'activo'.
export function pushState({ support, configured, permission, subscribed }) {
  if (support !== "ok") return support;
  if (!configured) return "sin_configurar";
  if (permission === "denied") return "bloqueado";
  return subscribed && permission === "granted" ? "activo" : "apagado";
}

export const DOT_TONE = { activo: "ok", apagado: "off", bloqueado: "warn", ios_instalar: "off", no_soportado: "off", sin_configurar: "off" };

// Texto corto del renglón del menú.
export function sidebarLabel(state) {
  return { activo: "Avisos · activados", apagado: "Activar avisos", bloqueado: "Avisos · bloqueados", ios_instalar: "Avisos en el celular", no_soportado: "Avisos", sin_configurar: "Avisos" }[state] || "Avisos";
}

// Explicación para la ventanita, según el estado.
export function explain(state) {
  switch (state) {
    case "activo": return "Este dispositivo recibe un aviso cuando te asignan un ticket, una tarea o una tarea de dev (también cuando Seguimiento te asigna a quién contactar). Para desactivarlos, tocá “Desactivar”.";
    case "apagado": return "Activá los avisos para enterarte al instante cuando te asignan un ticket, una tarea o una tarea de dev, aunque tengas el backoffice cerrado. Se activan en cada dispositivo por separado.";
    case "bloqueado": return "El navegador tiene bloqueados los avisos de este sitio. Para activarlos, tocá el candado al lado de la dirección, cambiá “Notificaciones” a “Permitir” y volvé a abrir esta ventana.";
    case "ios_instalar": return "En iPhone y iPad los avisos solo funcionan si agregás el backoffice a la pantalla de inicio: abrí esta página en Safari, tocá el botón de compartir y elegí “Agregar a pantalla de inicio”. Después abrí el backoffice desde ese ícono y activá los avisos desde acá.";
    case "no_soportado": return "Este navegador no permite avisos. Probá con Chrome, Edge, Firefox o Safari actualizados.";
    case "sin_configurar": return "Los avisos todavía no están activados en el servidor (faltan las claves). Mientras tanto el resto del backoffice funciona igual.";
    default: return "";
  }
}

// Detecta el entorno real del navegador (se separa de pushSupport para que ese sea puro).
export function readEnv(win = typeof window !== "undefined" ? window : null) {
  if (!win) return {};
  const ua = (win.navigator && win.navigator.userAgent) || "";
  const touchMac = /Macintosh/.test(ua) && (win.navigator.maxTouchPoints || 0) > 1; // iPad con "sitio de escritorio"
  return {
    hasServiceWorker: !!(win.navigator && "serviceWorker" in win.navigator),
    hasPush: "PushManager" in win,
    hasNotification: "Notification" in win,
    isIOS: /iPhone|iPad|iPod/.test(ua) || touchMac,
    isStandalone: !!((win.matchMedia && win.matchMedia("(display-mode: standalone)").matches) || (win.navigator && win.navigator.standalone)),
  };
}
