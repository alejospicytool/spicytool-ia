import { describe, it, expect } from "vitest";
import { normalizeUrl, buildAccessPayload, buildNotePayload, accessSecretText, hasSecretLook, formFromAccess, emptyAccessForm, splitRows, ACCESS_LIMITS } from "./accesosLogic.js";

describe("normalizeUrl", () => {
  it("deja vacío sin error", () => { expect(normalizeUrl("  ")).toEqual({ ok: true, value: null }); expect(normalizeUrl(undefined)).toEqual({ ok: true, value: null }); });
  it("completa https:// si falta", () => expect(normalizeUrl("www.zonaprop.com.ar/login")).toEqual({ ok: true, value: "https://www.zonaprop.com.ar/login" }));
  it("respeta http y https", () => { expect(normalizeUrl("http://x.com").value).toBe("http://x.com"); expect(normalizeUrl("https://x.com/a?b=1").value).toBe("https://x.com/a?b=1"); });
  it("rechaza otros esquemas y textos sueltos", () => {
    expect(normalizeUrl("javascript:alert(1)").ok).toBe(false);
    expect(normalizeUrl("ftp://x.com").ok).toBe(false);
    expect(normalizeUrl("no es un link").ok).toBe(false);
    expect(normalizeUrl("localhost").ok).toBe(false);
  });
});

describe("buildAccessPayload", () => {
  const base = { portal: "Zonaprop", otherPortal: "", login: " ventas@inmo.com ", url: "", notes: "" };
  it("arma el acceso recortando espacios y con null en lo vacío", () => {
    expect(buildAccessPayload(base)).toEqual({ ok: true, value: { kind: "acceso", portal: "Zonaprop", login: "ventas@inmo.com", url: null, notes: null } });
  });
  it("con 'Otro' usa el nombre escrito", () => {
    expect(buildAccessPayload({ ...base, portal: "Otro", otherPortal: " Inmuebles24 " }).value.portal).toBe("Inmuebles24");
    expect(buildAccessPayload({ ...base, portal: "Otro", otherPortal: " " }).errors.portal).toMatch(/nombre del portal/);
  });
  it("pide el portal", () => expect(buildAccessPayload({ ...base, portal: "" }).errors.portal).toMatch(/Elegí/));
  it("pide algo además del portal", () => expect(buildAccessPayload({ portal: "Kiteprop", login: "", url: "", notes: "" }).errors.login).toMatch(/al menos/));
  it("acepta solo un link o solo un comentario", () => {
    expect(buildAccessPayload({ portal: "Kiteprop", url: "kiteprop.com" }).value.url).toBe("https://kiteprop.com");
    expect(buildAccessPayload({ portal: "Kiteprop", notes: "Entra el dueño" }).ok).toBe(true);
  });
  it("valida link y largos", () => {
    expect(buildAccessPayload({ ...base, url: "nada" }).errors.url).toBeTruthy();
    expect(buildAccessPayload({ ...base, login: "x".repeat(ACCESS_LIMITS.login + 1) }).errors.login).toMatch(/muy largo/);
    expect(buildAccessPayload({ ...base, notes: "x".repeat(ACCESS_LIMITS.notes + 1) }).errors.notes).toMatch(/muy largo/);
    expect(buildAccessPayload({ ...base, portal: "Otro", otherPortal: "x".repeat(ACCESS_LIMITS.portal + 1) }).errors.portal).toMatch(/muy largo/);
  });
  it("no se rompe sin formulario", () => expect(buildAccessPayload(undefined).ok).toBe(false));
});

describe("buildNotePayload", () => {
  it("guarda la nota recortada", () => expect(buildNotePayload("  Pidió factura A  ")).toEqual({ ok: true, value: { kind: "nota", portal: null, login: null, url: null, notes: "Pidió factura A" } }));
  it("rechaza vacía y demasiado larga", () => {
    expect(buildNotePayload("   ").ok).toBe(false);
    expect(buildNotePayload("x".repeat(ACCESS_LIMITS.note + 1)).error).toMatch(/muy larga/);
  });
});

describe("contraseñas", () => {
  it("avisa si el texto parece una contraseña", () => {
    expect(hasSecretLook(accessSecretText({ login: "ventas@inmo.com", notes: "contraseña: Hola1234" }))).toBe(true);
    expect(hasSecretLook(accessSecretText({ login: "ventas@inmo.com", url: "https://zonaprop.com.ar", notes: "lo usa el dueño" }))).toBe(false);
    expect(hasSecretLook(accessSecretText(null))).toBe(false);
  });
});

describe("formularios y orden", () => {
  it("edita un portal conocido o uno propio", () => {
    expect(formFromAccess({ portal: "Argenprop", login: "a@b.com", url: null, notes: null })).toEqual({ portal: "Argenprop", otherPortal: "", login: "a@b.com", url: "", notes: "" });
    expect(formFromAccess({ portal: "Inmuebles24", login: null, url: "https://x.com", notes: "n" })).toEqual({ portal: "Otro", otherPortal: "Inmuebles24", login: "", url: "https://x.com", notes: "n" });
  });
  it("el formulario vacío arranca en Kiteprop", () => expect(emptyAccessForm().portal).toBe("Kiteprop"));
  it("separa accesos y notas y ordena", () => {
    const rows = [
      { id: 1, kind: "acceso", portal: "Mercado Libre", created_at: "2026-12-01" }, { id: 2, kind: "nota", created_at: "2026-12-01" },
      { id: 3, kind: "acceso", portal: "Inmuebles24", created_at: "2026-12-02" }, { id: 4, kind: "acceso", portal: "Kiteprop", created_at: "2026-12-03" },
      { id: 5, kind: "nota", created_at: "2026-12-05" }, { id: 6, kind: "acceso", portal: "Kiteprop", created_at: "2026-12-02" },
    ];
    const { accesses, notes } = splitRows(rows);
    expect(accesses.map((r) => r.id)).toEqual([6, 4, 1, 3]);
    expect(notes.map((r) => r.id)).toEqual([5, 2]);
    expect(splitRows(null)).toEqual({ accesses: [], notes: [] });
  });
});
