/* global Buffer */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { urlBase64ToUint8Array, pushSupport, pushState, sidebarLabel, explain, readEnv, DOT_TONE } from "./pushLogic.js";
import { configurePushApi, pushKey, pushSubscribe, pushUnsubscribe, pushTest } from "./pushApi.js";

describe("urlBase64ToUint8Array", () => {
  it("convierte la clave pública de VAPID (65 bytes) y respeta - y _", () => {
    const bytes = Uint8Array.from([4, 251, 255, 62, 63, ...Array(60).fill(7)]);
    const b64u = Buffer.from(bytes).toString("base64url");
    const out = urlBase64ToUint8Array(b64u);
    expect(out.length).toBe(65);
    expect(Array.from(out)).toEqual(Array.from(bytes));
  });
});

describe("pushSupport", () => {
  const full = { hasServiceWorker: true, hasPush: true, hasNotification: true, isIOS: false, isStandalone: false };
  it("ok en un navegador común", () => { expect(pushSupport(full)).toBe("ok"); });
  it("iPhone: hay que agregarlo a la pantalla de inicio; ya instalado, funciona", () => {
    expect(pushSupport({ ...full, isIOS: true, isStandalone: false })).toBe("ios_instalar");
    expect(pushSupport({ ...full, isIOS: true, isStandalone: true })).toBe("ok");
    // iPhone sin instalar no muestra PushManager: tiene que seguir diciendo "instalar" y no "no soportado"
    expect(pushSupport({ hasServiceWorker: true, hasPush: false, hasNotification: false, isIOS: true, isStandalone: false })).toBe("ios_instalar");
  });
  it("sin alguna de las piezas, no soportado", () => {
    for (const k of ["hasServiceWorker", "hasPush", "hasNotification"]) expect(pushSupport({ ...full, [k]: false })).toBe("no_soportado");
    expect(pushSupport()).toBe("no_soportado");
  });
});

describe("pushState", () => {
  const base = { support: "ok", configured: true, permission: "default", subscribed: false };
  it("cada situación da su estado", () => {
    expect(pushState(base)).toBe("apagado");
    expect(pushState({ ...base, permission: "granted", subscribed: true })).toBe("activo");
    expect(pushState({ ...base, permission: "denied" })).toBe("bloqueado");
    expect(pushState({ ...base, configured: false })).toBe("sin_configurar");
    expect(pushState({ ...base, support: "ios_instalar" })).toBe("ios_instalar");
    expect(pushState({ ...base, support: "no_soportado" })).toBe("no_soportado");
  });
  it("con suscripción pero el permiso revocado NO figura activo", () => {
    expect(pushState({ ...base, permission: "default", subscribed: true })).toBe("apagado");
    expect(pushState({ ...base, permission: "denied", subscribed: true })).toBe("bloqueado");
  });
  it("todos los estados tienen texto, punto de color y explicación", () => {
    for (const st of ["activo", "apagado", "bloqueado", "ios_instalar", "no_soportado", "sin_configurar"]) {
      expect(sidebarLabel(st).length).toBeGreaterThan(3);
      expect(explain(st).length).toBeGreaterThan(30);
      expect(["ok", "warn", "off"]).toContain(DOT_TONE[st]);
    }
    expect(sidebarLabel("activo")).toBe("Avisos · activados");
  });
});

describe("readEnv", () => {
  const win = (ua, extra = {}) => ({ navigator: { userAgent: ua, maxTouchPoints: 0, serviceWorker: {}, ...extra.navigator }, PushManager: function () {}, Notification: function () {}, matchMedia: () => ({ matches: !!extra.standalone }) });
  it("reconoce iPhone, iPad pidiendo sitio de escritorio, y modo instalado", () => {
    expect(readEnv(win("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).isIOS).toBe(true);
    expect(readEnv(win("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", { navigator: { maxTouchPoints: 5 } })).isIOS).toBe(true);
    expect(readEnv(win("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)")).isIOS).toBe(false);
    expect(readEnv(win("Mozilla/5.0 (iPhone)", { standalone: true })).isStandalone).toBe(true);
    expect(readEnv(win("Chrome")).hasPush).toBe(true);
  });
  it("sin ventana devuelve vacío", () => { expect(readEnv(null)).toEqual({}); });
});

describe("pushApi", () => {
  let fetchMock;
  beforeEach(() => { fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })); vi.stubGlobal("fetch", fetchMock); configurePushApi(async () => "jwt-1"); });
  afterEach(() => vi.unstubAllGlobals());

  it("usa las rutas de avisos con el token de la sesión", async () => {
    await pushKey(); await pushSubscribe({ endpoint: "e" }); await pushUnsubscribe("e"); await pushTest();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/admin/push/key", "/api/admin/push/subscribe", "/api/admin/push/unsubscribe", "/api/admin/push/test"]);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer jwt-1");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ subscription: { endpoint: "e" } });
  });
  it("sin sesión avisa y no pide nada", async () => {
    configurePushApi(async () => null);
    await expect(pushKey()).rejects.toThrow(/sesión/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("un error del servidor llega con su mensaje", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ code: "PUSH_NO_CONFIGURADO", message: "no está" }) });
    await expect(pushSubscribe({})).rejects.toMatchObject({ message: "no está", status: 503, code: "PUSH_NO_CONFIGURADO" });
  });
});
