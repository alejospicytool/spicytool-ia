// "Accesos y notas" de la ficha de un usuario: con qué mail / usuario se entra a cada portal (Kiteprop, Zonaprop, Argenprop, Mercado Libre…)
// y notas libres del cliente. Las contraseñas NO se guardan acá: solo el mail o usuario, el link y un comentario.
import { looksLikeSecret } from "../secrets.js";

export const PORTALS = ["Kiteprop", "Zonaprop", "Argenprop", "Mercado Libre", "Properati", "Inmuebles24", "Facebook", "Otro"];
export const ACCESS_LIMITS = { portal: 60, login: 200, url: 300, notes: 1000, note: 2000 };

const clean = (v) => String(v ?? "").trim();

// Un link sin "https://" se completa; solo se aceptan http y https (nada de javascript: ni otros esquemas).
export function normalizeUrl(raw) {
  const t = clean(raw);
  if (!t) return { ok: true, value: null };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : "https://" + t;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false };
    if (!u.hostname.includes(".")) return { ok: false };
    return { ok: true, value: withScheme };
  } catch { return { ok: false }; }
}

// form = { portal, otherPortal, login, url, notes } tal como los escribe la persona.
export function buildAccessPayload(form) {
  const f = form || {};
  const portal = f.portal === "Otro" ? clean(f.otherPortal) : clean(f.portal);
  const login = clean(f.login), notes = clean(f.notes), url = normalizeUrl(f.url);
  const errors = {};
  if (!portal) errors.portal = f.portal === "Otro" ? "Escribí el nombre del portal." : "Elegí el portal.";
  else if (portal.length > ACCESS_LIMITS.portal) errors.portal = `El nombre es muy largo (máximo ${ACCESS_LIMITS.portal} caracteres).`;
  if (login.length > ACCESS_LIMITS.login) errors.login = `Es muy largo (máximo ${ACCESS_LIMITS.login} caracteres).`;
  if (!url.ok) errors.url = "El link no es válido. Pegá la dirección completa, por ejemplo https://www.zonaprop.com.ar";
  else if (url.value && url.value.length > ACCESS_LIMITS.url) errors.url = `El link es muy largo (máximo ${ACCESS_LIMITS.url} caracteres).`;
  if (notes.length > ACCESS_LIMITS.notes) errors.notes = `El comentario es muy largo (máximo ${ACCESS_LIMITS.notes} caracteres).`;
  if (!errors.portal && !login && !(url.ok && url.value) && !notes) errors.login = "Cargá al menos el mail o usuario, el link o un comentario.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { kind: "acceso", portal, login: login || null, url: url.value, notes: notes || null } };
}

export function buildNotePayload(text) {
  const t = clean(text);
  if (!t) return { ok: false, error: "Escribí la nota." };
  if (t.length > ACCESS_LIMITS.note) return { ok: false, error: `La nota es muy larga (máximo ${ACCESS_LIMITS.note} caracteres).` };
  return { ok: true, value: { kind: "nota", portal: null, login: null, url: null, notes: t } };
}

// ¿Lo que se va a guardar parece una contraseña o una clave? Se avisa una vez antes de guardar.
export const accessSecretText = (form) => [form && form.login, form && form.url, form && form.notes].filter(Boolean).join("\n");
export const hasSecretLook = (text) => looksLikeSecret(text);

// Formulario para editar un acceso que ya existe: si el portal no es uno de la lista, queda como "Otro" con su nombre.
export function formFromAccess(row) {
  const known = PORTALS.includes(row.portal) && row.portal !== "Otro";
  return { portal: known ? row.portal : "Otro", otherPortal: known ? "" : row.portal || "", login: row.login || "", url: row.url || "", notes: row.notes || "" };
}
export const emptyAccessForm = () => ({ portal: PORTALS[0], otherPortal: "", login: "", url: "", notes: "" });

// Accesos primero (en el orden de los portales conocidos y después los otros por nombre), notas aparte de la más nueva a la más vieja.
export function splitRows(rows) {
  const list = rows || [];
  const rank = (p) => { const i = PORTALS.indexOf(p); return i === -1 || p === "Otro" ? PORTALS.length : i; };
  const accesses = list.filter((r) => r.kind === "acceso").sort((a, b) => rank(a.portal) - rank(b.portal) || String(a.portal).localeCompare(String(b.portal), "es") || String(a.created_at).localeCompare(String(b.created_at)));
  const notes = list.filter((r) => r.kind === "nota").sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return { accesses, notes };
}
