// Vendedores del CRM = usuarios del backoffice. La lista (config.sellers) guarda NOMBRES porque así trabaja todo el CRM, pero cada nombre tiene que corresponder
// a un usuario. Misma regla que la base (crm_seller_user en supabase_crm_rol_vendedor.sql): nombre sin acentos ni mayúsculas, o el inicio del mail si el usuario
// no tiene nombre cargado; solo vale si es único.
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

// Cómo se llama un usuario como vendedor: su nombre, o el inicio de su mail.
export const sellerNameOfUser = (u) => String((u && u.first_name) || "").trim() || String((u && u.email) || "").split("@")[0].trim();
const keyOf = (u) => norm(String((u && u.first_name) || "").trim() ? u.first_name : String((u && u.email) || "").split("@")[0]);

// Usuario que corresponde a un nombre de la lista (null si no hay ninguno o hay más de uno).
export function userOfSeller(name, users) {
  const k = norm(name);
  if (!k) return null;
  const hits = (users || []).filter((u) => keyOf(u) === k);
  return hits.length === 1 ? hits[0] : null;
}

// Filas de la lista de Configuración: cada vendedor con su usuario (o sin vincular).
export const sellerRows = (sellers, users) => (sellers || []).map((name) => ({ name, user: userOfSeller(name, users) }));

// Usuarios que se pueden sumar como vendedor: los que todavía no figuran, y cuyo nombre es único (si no, no se los podría distinguir).
export function sellerCandidates(users, sellers) {
  const taken = new Set((sellers || []).map(norm));
  const count = {};
  (users || []).forEach((u) => { const k = keyOf(u); count[k] = (count[k] || 0) + 1; });
  return (users || [])
    .filter((u) => { const k = keyOf(u); return k && !taken.has(k); })
    .map((u) => ({ user: u, name: sellerNameOfUser(u), ambiguous: count[keyOf(u)] > 1 }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}
