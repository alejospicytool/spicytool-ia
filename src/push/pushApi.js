// Habla con el servidor (/api/admin/push). Las claves y la regla de a quién se avisa viven en el SERVIDOR; acá solo se activa o desactiva este dispositivo.
let tokenProvider = null;
export function configurePushApi(getToken) { tokenProvider = getToken; }

async function http(path, method = "GET", body) {
  const token = tokenProvider ? await tokenProvider() : null;
  if (!token) throw new Error("No hay sesión.");
  const res = await fetch(`/api/admin/push${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) throw Object.assign(new Error((data && (data.message || data.error)) || `Error ${res.status}`), { status: res.status, code: data && data.code });
  return data;
}

export const pushKey = () => http("/key");                                   // { configured, publicKey }
export const pushSubscribe = (subscription) => http("/subscribe", "POST", { subscription });
export const pushUnsubscribe = (endpoint) => http("/unsubscribe", "POST", { endpoint });
export const pushTest = () => http("/test", "POST", {});                     // { ok, sent, devices }
