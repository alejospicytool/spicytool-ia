import { describe, it, expect, vi } from "vitest";
import { createECDH, createDecipheriv, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { b64u, fromB64u, generateVapidKeys, vapidAuthorization, encryptPayload, cleanSubscription, makeWebPush } from "./webPush.js";

// El "navegador": descifra según RFC 8291, escrito aparte del emisor. (Este mismo cifrado se comparó a mano contra la librería estándar web-push.)
function decrypt(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16), idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const uaPublic = uaEcdh.getPublicKey();
  const ikm = Buffer.from(hkdfSync("sha256", uaEcdh.computeSecret(asPublic), authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let i = plain.length - 1; while (plain[i] === 0) i--;
  expect(plain[i]).toBe(2);
  return { text: plain.subarray(0, i).toString("utf8"), recordSize: body.readUInt32BE(16) };
}
function device() {
  const ua = createECDH("prime256v1"); ua.generateKeys();
  const authSecret = randomBytes(16);
  return { ua, authSecret, sub: { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) } } };
}

describe("claves VAPID", () => {
  it("la pública mide 65 bytes (formato que pide el navegador) y la privada 32", () => {
    const k = generateVapidKeys();
    expect(fromB64u(k.publicKey).length).toBe(65);
    expect(fromB64u(k.publicKey)[0]).toBe(4);
    expect(fromB64u(k.privateKey).length).toBe(32);
    expect(generateVapidKeys().privateKey).not.toBe(k.privateKey);
  });
  it("la firma es válida, apunta al servicio de push y dura 12 horas", () => {
    const k = generateVapidKeys();
    const h = vapidAuthorization({ endpoint: "https://fcm.googleapis.com/fcm/send/x", subject: "https://backoffice.test", publicKey: k.publicKey, privateKey: k.privateKey, nowMs: 1_700_000_000_000 });
    const [, jwt, pubInHeader] = h.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(pubInHeader).toBe(k.publicKey);
    const [head, claims, sig] = jwt.split(".");
    expect(JSON.parse(Buffer.from(head, "base64url"))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(Buffer.from(claims, "base64url"))).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_700_000_000 + 43200, sub: "https://backoffice.test" });
    const pub = fromB64u(k.publicKey);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(head + "." + claims), { key, dsaEncoding: "ieee-p1363" }, fromB64u(sig))).toBe(true);
  });
  it("con una clave pública rota avisa claro", () => {
    expect(() => vapidAuthorization({ endpoint: "https://fcm.googleapis.com/x", subject: "s", publicKey: "abc", privateKey: "def" })).toThrow(/pública/);
  });
});

describe("cifrado del aviso", () => {
  it("el dispositivo puede leer lo que se manda (acentos y emojis incluidos) y cada envío cifra distinto", () => {
    const d = device();
    const msg = JSON.stringify({ title: "Te asignaron un ticket", body: "Ñandú 🚀 — señal caída" });
    const a = encryptPayload({ plaintext: msg, p256dh: d.sub.keys.p256dh, auth: d.sub.keys.auth });
    const b = encryptPayload({ plaintext: msg, p256dh: d.sub.keys.p256dh, auth: d.sub.keys.auth });
    expect(decrypt(a, d.ua, d.authSecret)).toEqual({ text: msg, recordSize: 4096 });
    expect(decrypt(b, d.ua, d.authSecret).text).toBe(msg);
    expect(a.equals(b)).toBe(false);
  });
  it("otro dispositivo no lo puede leer", () => {
    const d = device(), otro = device();
    const body = encryptPayload({ plaintext: "secreto", p256dh: d.sub.keys.p256dh, auth: d.sub.keys.auth });
    expect(() => decrypt(body, otro.ua, otro.authSecret)).toThrow();
  });
  it("rechaza suscripciones rotas y avisos demasiado largos", () => {
    const d = device();
    expect(() => encryptPayload({ plaintext: "x", p256dh: "corta", auth: d.sub.keys.auth })).toThrow(/suscripción/);
    expect(() => encryptPayload({ plaintext: "x".repeat(4000), p256dh: d.sub.keys.p256dh, auth: d.sub.keys.auth })).toThrow(/largo/);
  });
});

describe("cleanSubscription (solo servicios de push reales)", () => {
  const ok = () => device().sub;
  it("acepta Google, Mozilla, Apple y Microsoft", () => {
    for (const host of ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "wns2-par02p.notify.windows.com"]) {
      const s = ok(); s.endpoint = `https://${host}/x/y`;
      expect(cleanSubscription(s)).toEqual({ endpoint: s.endpoint, keys: s.keys });
    }
  });
  it("rechaza direcciones internas, http, con puerto o con usuario (para que el servidor no le pegue a cualquier lado)", () => {
    for (const ep of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://169.254.169.254/latest", "https://fcm.googleapis.com:8443/x", "https://user:pw@fcm.googleapis.com/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "no es una url", ""]) {
      const s = ok(); s.endpoint = ep;
      expect(cleanSubscription(s), ep).toBeNull();
    }
  });
  it("rechaza claves que no son las de un navegador", () => {
    expect(cleanSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "abc", auth: "def" } })).toBeNull();
    expect(cleanSubscription(null)).toBeNull();
    expect(cleanSubscription({ endpoint: "https://fcm.googleapis.com/x" })).toBeNull();
  });
});

describe("makeWebPush.send", () => {
  const keys = generateVapidKeys();
  it("sin claves no manda nada", async () => {
    const wp = makeWebPush({}); const f = vi.fn();
    expect(wp.configured).toBe(false);
    expect(await makeWebPush({ fetchImpl: f }).send(device().sub, { a: 1 })).toMatchObject({ ok: false, error: "no_configurado" });
    expect(f).not.toHaveBeenCalled();
  });
  it("manda el pedido con la firma, el cifrado y el vencimiento, y el dispositivo lo lee", async () => {
    const d = device();
    const fetchImpl = vi.fn(async () => ({ status: 201 }));
    const wp = makeWebPush({ ...keys, subject: "https://backoffice.test", fetchImpl });
    const r = await wp.send(d.sub, { title: "Hola", body: "Mundo" }, { ttl: 120, urgency: "high" });
    expect(r).toEqual({ ok: true, status: 201, gone: false });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe(d.sub.endpoint);
    expect(opts.method).toBe("POST");
    expect(opts.headers).toMatchObject({ "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "120", Urgency: "high" });
    expect(opts.headers.Authorization).toMatch(/^vapid t=.+, k=/);
    expect(JSON.parse(decrypt(opts.body, d.ua, d.authSecret).text)).toEqual({ title: "Hola", body: "Mundo" });
  });
  it("404 y 410 significan que el dispositivo ya no existe; otros errores no", async () => {
    const d = device();
    for (const [status, gone] of [[404, true], [410, true], [500, false], [429, false]]) {
      const r = await makeWebPush({ ...keys, fetchImpl: async () => ({ status }) }).send(d.sub, { a: 1 });
      expect(r).toEqual({ ok: false, status, gone });
    }
  });
  it("si falla la red no tira error", async () => {
    const r = await makeWebPush({ ...keys, fetchImpl: async () => { throw new Error("sin red"); } }).send(device().sub, { a: 1 });
    expect(r).toMatchObject({ ok: false, gone: false });
  });
});
