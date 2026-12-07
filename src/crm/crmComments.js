// Comentarios de un negocio del CRM, con menciones (@nombre). Tabla crm_deal_comments (supabase_crm_comentarios.sql).
// Quién ve y quién comenta lo decide la base: ve los comentarios quien ve el negocio (lo creó, es su vendedor, o lo mencionaron en un comentario).
// Acá hay dos partes: llamadas a Supabase y helpers puros (armar la etiqueta @, detectar lo que se está escribiendo, resaltar las menciones).

const newId = () => "cm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
export const MAX_BODY = 4000;

// ── Supabase ────────────────────────────────────────────────────────────────
export async function listComments(sb, dealId) {
  const { data, error } = await sb.from("crm_deal_comments").select("*").eq("deal_id", dealId).order("created_at");
  if (error) throw error;
  return data || [];
}

// Personas a las que se puede mencionar: las que tienen acceso al CRM (la función de la base ya las filtra).
export async function listMentionable(sb) {
  const { data, error } = await sb.rpc("crm_mentionable_users");
  if (error) throw error;
  return data || [];
}

// Devuelve "" si salió bien o el mensaje de error (sin lanzar).
export async function addComment(sb, dealId, body, mentions, me) {
  const text = String(body || "").trim();
  if (!text) return "Escribí un comentario.";
  if (text.length > MAX_BODY) return "El comentario es muy largo (máximo " + MAX_BODY + " caracteres).";
  const { error } = await sb.from("crm_deal_comments").insert({
    id: newId(), deal_id: dealId, body: text, mentions: mentions || [],
    author_email: (me && me.email) || null, author_name: (me && (me.first_name || String(me.email || "").split("@")[0])) || null,
  });
  return error ? error.message : "";
}

export async function updateComment(sb, id, body, mentions) {
  const text = String(body || "").trim();
  if (!text) return "Escribí un comentario.";
  if (text.length > MAX_BODY) return "El comentario es muy largo (máximo " + MAX_BODY + " caracteres).";
  const { error } = await sb.from("crm_deal_comments").update({ body: text, mentions: mentions || [] }).eq("id", id);
  return error ? error.message : "";
}

export async function deleteComment(sb, id) {
  const { error } = await sb.from("crm_deal_comments").delete().eq("id", id);
  return error ? error.message : "";
}

// ── Helpers puros ───────────────────────────────────────────────────────────
const noAccents = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const slug = (s) => noAccents(s).toLowerCase().replace(/[^a-z0-9]/g, "");

// Etiqueta que se escribe después de la @: el nombre (sin espacios) o, si no hay, la parte del mail antes de la @.
// Si dos personas comparten nombre se les agrega más del mail para distinguirlas.
export function mentionLabels(users) {
  const base = (u) => String(u.first_name || "").trim().replace(/\s+/g, "") || String(u.email || "").split("@")[0] || "usuario";
  const count = {};
  (users || []).forEach((u) => { const k = slug(base(u)); count[k] = (count[k] || 0) + 1; });
  const out = {};
  (users || []).forEach((u) => {
    const b = base(u);
    out[u.user_id] = count[slug(b)] > 1 ? String(u.email || "").split("@")[0] || b : b;
  });
  return out;
}

// Lo que se está escribiendo como mención: la @ más cercana antes del cursor, sin espacios entre ella y el cursor y pegada al inicio o a un espacio.
// Devuelve { start, query } o null.
export function activeQuery(text, caret) {
  const t = String(text ?? "");
  const pos = typeof caret === "number" ? caret : t.length;
  const before = t.slice(0, pos);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query) || query.length > 30) return null;
  return { start: at, query };
}

// Personas que coinciden con lo escrito (por nombre o por mail, sin tildes ni mayúsculas); las que empiezan igual van primero.
export function filterUsers(users, labels, query, limit = 6) {
  const q = slug(query);
  const scored = (users || []).map((u) => {
    const l = slug(labels[u.user_id] || ""), e = slug(String(u.email || "").split("@")[0]);
    if (!q) return { u, s: 2 };
    if (l.startsWith(q) || e.startsWith(q)) return { u, s: 0 };
    if (l.includes(q) || e.includes(q)) return { u, s: 1 };
    return null;
  }).filter(Boolean);
  scored.sort((a, b) => a.s - b.s || String(labels[a.u.user_id]).localeCompare(String(labels[b.u.user_id])));
  return scored.slice(0, limit).map((x) => x.u);
}

// Reemplaza lo que se escribió después de la @ por la etiqueta elegida (y deja un espacio). Devuelve { text, caret }.
export function insertMention(text, q, label, caret) {
  const t = String(text ?? "");
  const end = typeof caret === "number" ? caret : t.length;
  const ins = "@" + label + " ";
  return { text: t.slice(0, q.start) + ins + t.slice(end), caret: q.start + ins.length };
}

// Se busca "@etiqueta" como palabra entera (que no siga una letra o número).
const reMention = (label) => new RegExp("(^|\\s)@" + String(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])", "iu");

// Qué personas siguen mencionadas en el texto: de las elegidas, solo las que todavía figuran con su @etiqueta (si borró el @nombre, ya no se la avisa).
export function mentionsIn(body, picked, labels) {
  const t = String(body ?? "");
  const ids = [];
  (picked || []).forEach((id) => { if (labels[id] && reMention(labels[id]).test(t) && !ids.includes(id)) ids.push(id); });
  return ids;
}

// Parte el texto en tramos para mostrarlo: { t: "texto", m: true|false }. Resalta las @etiquetas de las personas mencionadas (las que están en `mentions`).
export function renderParts(body, mentions, labels) {
  const t = String(body ?? "");
  const labs = (mentions || []).map((id) => labels[id]).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!labs.length) return [{ t, m: false }];
  const alt = labs.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp("(^|\\s)(@(?:" + alt + "))(?![\\p{L}\\p{N}])", "giu");
  const parts = [];
  let last = 0, m;
  while ((m = re.exec(t))) {
    const start = m.index + m[1].length;
    if (start > last) parts.push({ t: t.slice(last, start), m: false });
    parts.push({ t: m[2], m: true });
    last = start + m[2].length;
  }
  if (last < t.length) parts.push({ t: t.slice(last), m: false });
  return parts;
}

// "hace 5 min", "ayer 14:30", "12 dic": tiempo corto para el hilo.
export function whenShort(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mins = Math.round((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return "recién";
  if (mins < 60) return "hace " + mins + " min";
  if (mins < 60 * 24) return "hace " + Math.round(mins / 60) + " h";
  return d.toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" });
}
