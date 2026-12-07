// "Te mencionaron" del Inicio: comentarios del CRM donde alguien nombró a la persona con @. Lógica pura (qué se muestra y cómo se cuenta).
export const DIAS_MENCIONES = 14;

// Los comentarios de los últimos DIAS_MENCIONES días, no escritos por la misma persona y posteriores a "marcar como vistas" (visto = ISO o ""), el más nuevo primero.
export function mencionesPendientes(rows, { meId, visto = "", now = new Date(), nombres = {} } = {}) {
  const desde = now.getTime() - DIAS_MENCIONES * 864e5;
  return (rows || [])
    .filter((r) => r && r.author_id !== meId && Array.isArray(r.mentions) && r.mentions.includes(meId) && Date.parse(r.created_at) >= desde && (!visto || r.created_at > visto))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map((r) => ({ id: r.id, dealId: r.deal_id, empresa: nombres[r.deal_id] || "un negocio", quien: String(r.author_name || "").trim() || String(r.author_email || "").split("@")[0] || "Alguien", texto: String(r.body || "").replace(/\s+/g, " ").trim(), creado: r.created_at }));
}

export const resumenMenciones = (n) => (n === 0 ? "" : n === 1 ? "1 mención sin ver" : n + " menciones sin ver");
