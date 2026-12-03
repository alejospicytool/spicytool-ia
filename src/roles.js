// Roles de la app y qué puede hacer cada uno en las tablas de trabajo (tickets, tareas, tareas de devs, onboarding).
// La protección REAL está en la base (supabase_roles_editor.sql: can_write_ops / can_delete_ops); esto solo decide qué botones se muestran.
//   admin   todo.
//   dev     crea, edita y borra.
//   editor  igual que dev (desde el 30/11/2026).
//   reader  solo lee.
//   vendedor  solo Inicio, CRM y el organigrama (Equipo), y en el CRM solo los negocios y tareas que creó o que tienen su nombre (la base lo hace cumplir: supabase_crm_rol_vendedor.sql).
export const ROLES = ["admin", "dev", "editor", "reader", "vendedor"];
export const ROLE_HELP = {
  admin: "Todo",
  dev: "Crea, edita y borra tickets, tareas y onboarding",
  editor: "Igual que dev: crea, edita y borra tickets, tareas y onboarding",
  reader: "Solo lectura",
  vendedor: "Solo Inicio y CRM: ve, crea y edita solo sus negocios y tareas (no borra)",
};
export const isVendedor = (role) => role === "vendedor";
// Secciones del menú que ve un vendedor (todo lo demás queda cerrado, también en la base).
export const VENDEDOR_SECTIONS = ["Inicio", "CRM", "Equipo"]; // Equipo = organigrama: lo ve todo el mundo
// true/false si el rol decide por sí solo si ve una sección; null = el rol no decide (se aplica la regla de siempre: admin, sección habilitada, secciones libres).
export const sectionAllowedByRole = (role, label) => (isVendedor(role) ? VENDEDOR_SECTIONS.includes(label) : null);
export const canWriteOps = (role) => role === "admin" || role === "dev" || role === "editor";
export const canDeleteOps = (role) => role === "admin" || role === "dev" || role === "editor";
