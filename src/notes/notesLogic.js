// Lógica pura de la sección Notas (sin React ni Supabase), para poder probarla con vitest.
// Una nota es "libre" (título + texto) o de "reunión" (fecha, participantes y tres bloques: temas, decisiones y próximos pasos).
// Quién la ve: lo hace cumplir la base (RLS, ver supabase_notas_reuniones.sql); canSeeNote repite la regla para la pantalla.

export const NOTE_KINDS = [
  { key: "libre", label: "Nota libre", emoji: "📝" },
  { key: "reunion", label: "Reunión", emoji: "🗓️" },
];
export const kindInfo = (k) => NOTE_KINDS.find((x) => x.key === k) || NOTE_KINDS[0];

export const NOTE_VISIBILITY = [
  { key: "privada", label: "Solo yo y los admins", short: "Privada", emoji: "🔒" },
  { key: "etiquetados", label: "Las personas etiquetadas y los admins", short: "Etiquetados", emoji: "👥" },
  { key: "todos", label: "Todo el equipo", short: "Todo el equipo", emoji: "🌐" },
];
export const visibilityInfo = (k) => NOTE_VISIBILITY.find((x) => x.key === k) || NOTE_VISIBILITY[2];

export const MEETING_BLOCKS = [
  { key: "temas", label: "Temas hablados", placeholder: "De qué se habló, en pocas líneas…" },
  { key: "decisiones", label: "Decisiones", placeholder: "Qué quedó resuelto…" },
  { key: "proximos", label: "Próximos pasos", placeholder: "Quién hace qué y para cuándo…" },
];

export const emptyBlocks = () => ({ temas: "", decisiones: "", proximos: "" });
export const cleanBlocks = (b) => Object.fromEntries(MEETING_BLOCKS.map(({ key }) => [key, String(b?.[key] ?? "").trim()]));
export const hasBlocks = (b) => MEETING_BLOCKS.some(({ key }) => String(b?.[key] ?? "").trim());

// Texto completo de la reunión en una sola pieza: lo usan el buscador y las vistas previas.
export function meetingContent(blocks) {
  const c = cleanBlocks(blocks);
  return MEETING_BLOCKS.filter(({ key }) => c[key]).map(({ key, label }) => `${label}:\n${c[key]}`).join("\n\n");
}

// Quién se puede etiquetar: cualquiera del equipo con acceso a Notas (el vendedor no la ve) menos uno mismo.
export const taggableUsers = (allUsers, meId) => (allUsers || []).filter((u) => u.user_id && u.user_id !== meId && u.role !== "vendedor");

export function emptyNoteForm(kind, todayISO) {
  return { kind, title: "", note_date: todayISO, visibility: "etiquetados", tagged: [], content: "", blocks: emptyBlocks() };
}
export function formFromNote(n) {
  return {
    kind: n.kind || "libre", title: n.title || "", note_date: n.note_date || "", visibility: n.visibility || "todos",
    tagged: [...(n.tagged_user_ids || [])], content: n.content || "", blocks: { ...emptyBlocks(), ...(n.blocks || {}) },
  };
}

// Todo el texto que escribió la persona, para revisar si parece una contraseña antes de guardar.
export const formText = (f) => (f.kind === "reunion" ? MEETING_BLOCKS.map(({ key }) => f.blocks?.[key] || "").join("\n") : f.content || "");

// Lo que se guarda en la base a partir del formulario. error = por qué no se puede guardar todavía.
export function buildNotePayload(f, meId) {
  const title = String(f.title || "").replace(/\s+/g, " ").trim();
  if (!title) return { ok: false, error: "Poné un título." };
  if (f.kind === "reunion" && !/^\d{4}-\d{2}-\d{2}$/.test(f.note_date || "")) return { ok: false, error: "Poné la fecha de la reunión." };
  const tagged = [...new Set(f.tagged || [])].filter((id) => id && id !== meId);
  const base = { title, kind: f.kind, note_date: f.note_date || null, visibility: f.visibility, tagged_user_ids: tagged };
  if (f.kind === "reunion") {
    const blocks = cleanBlocks(f.blocks);
    return { ok: true, value: { ...base, blocks: hasBlocks(blocks) ? blocks : null, content: meetingContent(blocks) || null } };
  }
  return { ok: true, value: { ...base, blocks: null, content: String(f.content || "").trim() || null } };
}

// Misma regla que la base: la ve quien la escribió, un admin, todos si es 'todos', y las etiquetadas si es 'etiquetados'.
export function canSeeNote(n, userId, isAdmin) {
  if (!n) return false;
  if (isAdmin || n.author_id === userId) return true;
  if (n.visibility === "todos") return true;
  return n.visibility === "etiquetados" && (n.tagged_user_ids || []).includes(userId);
}

export const noteDay = (n) => n.note_date || String(n.created_at || "").slice(0, 10);
// Más reciente primero según la fecha de la nota; a igual fecha, la última editada.
export const sortNotes = (notes) => [...notes].sort((a, b) => noteDay(b).localeCompare(noteDay(a)) || String(b.updated_at).localeCompare(String(a.updated_at)));

export function filterNotes(notes, { q = "", kind = "", personId = "", from = "", to = "" } = {}) {
  const s = q.trim().toLowerCase();
  return notes.filter((n) => {
    if (kind && (n.kind || "libre") !== kind) return false;
    if (personId && n.author_id !== personId && !(n.tagged_user_ids || []).includes(personId)) return false;
    const d = noteDay(n);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return !s || String(n.title || "").toLowerCase().includes(s) || String(n.content || "").toLowerCase().includes(s);
  });
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
// "3 dic 2026": la fecha corta para las tarjetas.
export const fmtDayLong = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || "") ? `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "");

// Cambiar una nota entre libre y reunión sin perder lo escrito: el texto libre pasa a "Temas hablados" y los bloques vuelven a texto corrido.
export function switchKind(f, kind) {
  if (!f || f.kind === kind) return f;
  if (kind === "reunion") return { ...f, kind, blocks: hasBlocks(f.blocks) ? f.blocks : { ...emptyBlocks(), temas: f.content || "" } };
  return { ...f, kind, content: hasBlocks(f.blocks) ? meetingContent(f.blocks) : f.content || "" };
}

export const fmtDay = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || "") ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
