// Avisos push del navegador (Web Push, RFC 8030 / 8291 / 8292) sin librerías: solo node:crypto y fetch.
// Cada dispositivo que activa los avisos le da al servidor una "suscripción" { endpoint, keys: { p256dh, auth } }; el servidor le manda un mensaje cifrado
// que solo ese navegador puede leer, firmado con las claves VAPID del backoffice (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en /etc/spicytool-backoffice.env).
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

export const b64u = (buf) => Buffer.from(buf).toString("base64url");
export const fromB64u = (s) => Buffer.from(String(s || ""), "base64url");

// Un par de claves nuevo (se genera UNA vez y se guarda en el archivo de variables del servidor).
export function generateVapidKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

// Firma que le dice al servicio de push (Google, Apple, Mozilla) que el mensaje viene de este backoffice. Dura 12 horas.
export function vapidAuthorization({ endpoint, subject, publicKey, privateKey, nowMs = Date.now() }) {
  const pub = fromB64u(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("La clave pública VAPID no es válida.");
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: b64u(fromB64u(privateKey)) }, format: "jwk" });
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject }));
  const sig = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

// Cifrado del contenido (aes128gcm, RFC 8291). `salt` y `ephemeral` solo se pasan en las pruebas; en uso real son aleatorios.
export function encryptPayload({ plaintext, p256dh, auth, salt = randomBytes(16), ephemeral = null }) {
  const uaPublic = fromB64u(p256dh), authSecret = fromB64u(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("La suscripción no es válida.");
  const ecdh = ephemeral || (() => { const e = createECDH("prime256v1"); e.generateKeys(); return e; })();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(hkdfSync("sha256", secret, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const data = Buffer.from(plaintext);
  if (data.length > 3900) throw new Error("El aviso es demasiado largo.");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]); // 0x02 = último (y único) bloque
  const head = Buffer.alloc(21 + 65); // salt (16) + tamaño de bloque (4) + largo de la clave (1) + clave pública del servidor (65)
  salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = 65; asPublic.copy(head, 21);
  return Buffer.concat([head, body]);
}

// Solo se aceptan suscripciones de los servicios de push reales (Google, Mozilla, Apple, Microsoft). Si no, cualquiera con sesión podría hacer que el servidor
// le mande pedidos a una dirección cualquiera (por ejemplo una interna). Devuelve la suscripción limpia o null.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function cleanSubscription(sub) {
  try {
    const endpoint = String(sub && sub.endpoint || "");
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || endpoint.length > 600 || u.port || u.username || u.password || !PUSH_HOSTS.some((re) => re.test(u.hostname))) return null;
    const p256dh = String(sub.keys && sub.keys.p256dh || ""), auth = String(sub.keys && sub.keys.auth || "");
    if (fromB64u(p256dh).length !== 65 || fromB64u(p256dh)[0] !== 4 || fromB64u(auth).length < 16 || auth.length > 64) return null;
    return { endpoint, keys: { p256dh, auth } };
  } catch { return null; }
}

export function makeWebPush({ publicKey, privateKey, subject = "https://backoffice.wearespicy.net", fetchImpl = globalThis.fetch, timeoutMs = 10_000, now = () => Date.now() } = {}) {
  const configured = !!(publicKey && privateKey);
  return {
    configured, publicKey: configured ? publicKey : null,
    // Manda un aviso a una suscripción. Devuelve { ok, status, gone }: gone = el dispositivo ya no existe (hay que borrar la suscripción).
    async send(subscription, payload, { ttl = 3600, urgency = "normal" } = {}) {
      if (!configured) return { ok: false, status: 0, gone: false, error: "no_configurado" };
      try {
        const keys = (subscription && subscription.keys) || {};
        const body = encryptPayload({ plaintext: JSON.stringify(payload), p256dh: keys.p256dh, auth: keys.auth });
        const res = await fetchImpl(subscription.endpoint, {
          method: "POST", signal: AbortSignal.timeout(timeoutMs), body,
          headers: { Authorization: vapidAuthorization({ endpoint: subscription.endpoint, subject, publicKey, privateKey, nowMs: now() }), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: urgency },
        });
        return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410 };
      } catch (e) { return { ok: false, status: 0, gone: false, error: String((e && e.message) || e).slice(0, 200) }; }
    },
  };
}
