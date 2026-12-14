// Tareas que se crean solas desde Seguimiento de clientes. Todo puro (sin red ni base) para poder probarlo; lo ejecuta server/followupSync.js.
//
// Regla: el día que a un cliente le toca el contacto (o ya se pasó) y tiene responsable, se crea UNA tarea en Tareas a nombre de esa persona.
//  · Al registrar el contacto la tarea se finaliza sola. Si en cambio se reprogramó la fecha o el cliente se dio de baja, se archiva.
//  · Si cambia el responsable del cliente, la tarea pasa a la persona nueva.
//  · Si alguien finaliza la tarea a mano sin registrar el contacto, NO se vuelve a crear para esa fecha (el cliente sigue "vencido" en Seguimiento).
// La tarea es de ese cliente Y de esa fecha: source_ref = "<company_id>:<fecha en que le tocaba>", y el id es fijo, así nunca se duplica.
import { proximoToque, fmtFecha, diasEntre } from "./seguimientoLogic.js";

export const FOLLOWUP_SOURCE = "followup";
export const CERRADAS = ["Finalizado", "Archivado"];

export const taskIdOf = (companyId, due) => `fu_${companyId}_${due}`;
export const refOf = (companyId, due) => `${companyId}:${due}`;
// "<company_id>:<fecha>" → { companyId, due }. La fecha es lo último (el id de la company no tiene ":" pero así es más seguro).
export function parseRef(ref) {
  const s = String(ref || "");
  const i = s.lastIndexOf(":");
  return i > 0 ? { companyId: s.slice(0, i), due: s.slice(i + 1) } : { companyId: s, due: "" };
}
export const isOpenTask = (t) => !!t && !CERRADAS.includes(t.stage);

// Lo que dice la tarea: de quién es, desde cuándo le tocaba y cómo venía el cliente.
export function followupTaskText(row, due, today) {
  const atraso = diasEntre(due, today);
  const lines = [];
  lines.push(due < today ? `Le tocaba contacto desde el ${fmtFecha(due)} (hace ${atraso} día${atraso === 1 ? "" : "s"}).` : `Le toca contacto hoy (${fmtFecha(due)}).`);
  lines.push(row.ultimo_toque ? `Último contacto: ${fmtFecha(row.ultimo_toque)}.` : "Todavía no hubo ningún contacto registrado.");
  if (row.semaforo === "rojo") lines.push("Semáforo: rojo" + (row.semaforo_motivo ? ` (${String(row.semaforo_motivo).replace(/\s+/g, " ").trim()})` : "") + ".");
  const contacto = [row.contact_name, row.contact_phone].filter(Boolean).join(" · ");
  if (contacto) lines.push(`Contacto: ${contacto}.`);
  lines.push("", "Esta tarea se creó sola desde Seguimiento de clientes: se finaliza sola cuando registrás el contacto ahí.");
  return lines.join("\n");
}

// rows: filas de client_followup · tasks: tareas con source='followup' (de cualquier etapa) · assignees: { task_id → [user_id] } · today: YYYY-MM-DD en Argentina.
// Devuelve { create: [{ task, assigneeId }], close: [{ id, stage }], assign: [{ id, userId }] }.
export function planFollowupTasks({ rows = [], tasks = [], assignees = {}, today }) {
  const byCompany = new Map(rows.map((r) => [String(r.company_id), r]));
  const haveRef = new Set(tasks.map((t) => t.source_ref));
  const create = [], close = [], assign = [];

  // 1) Las tareas abiertas que ya no corresponden se cierran; a las que siguen se les revisa el responsable.
  for (const t of tasks) {
    if (!isOpenTask(t)) continue;
    const { companyId, due } = parseRef(t.source_ref);
    const row = byCompany.get(companyId);
    if (!row) continue; // el cliente no está (no debería pasar): no se toca nada
    if (row.baja_en) { close.push({ id: t.id, stage: "Archivado" }); continue; }
    const cur = proximoToque(row);
    if (cur !== due) {
      // Cambió la fecha del próximo contacto: si ya hubo un contacto desde esa fecha, se cumplió; si no, se reprogramó.
      close.push({ id: t.id, stage: row.ultimo_toque && row.ultimo_toque >= due ? "Finalizado" : "Archivado" });
      continue;
    }
    const mine = assignees[t.id] || [];
    if (row.responsable_id && !mine.includes(row.responsable_id)) assign.push({ id: t.id, userId: row.responsable_id });
  }

  // 2) Los clientes a los que les toca (o ya se pasó) y todavía no tienen la tarea de esa fecha.
  for (const row of rows) {
    if (row.baja_en || !row.responsable_id) continue;
    const due = proximoToque(row);
    if (!due || due > today) continue;
    const ref = refOf(row.company_id, due);
    if (haveRef.has(ref)) continue;
    create.push({
      assigneeId: row.responsable_id,
      task: {
        id: taskIdOf(row.company_id, due), title: `Seguimiento: ${row.company_name}`,
        // Siempre para hoy: si le tocaba antes, el atraso se ve en la descripción, y mañana (si sigue sin hacerse) figura vencida.
        start_date: today, end_date: today,
        priority: row.semaforo === "rojo" ? "Alta" : "Media", stage: "Sin Empezar",
        description: followupTaskText(row, due, today), source: FOLLOWUP_SOURCE, source_ref: ref,
        company_id: String(row.company_id), company_name: row.company_name,
      },
    });
  }
  return { create, close, assign };
}
