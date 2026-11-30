// Crea, finaliza y reasigna solas las tareas de Seguimiento de clientes (la regla está en src/seguimiento/followupTasks.js).
// Corre al arrancar, cada 10 minutos y cuando alguien guarda algo en Seguimiento (el front llama a POST /api/admin/followup/sync).
// Es idempotente: correrlo de más no duplica ni cambia nada. Una sola corrida a la vez; si llega un pedido mientras corre, repite al terminar.
import { planFollowupTasks } from "../src/seguimiento/followupTasks.js";
import { todayInBA } from "./calendarEvents.js";

export function makeFollowupSync({ store, onChanged = () => {}, log = console.error, now = () => Date.now() } = {}) {
  const configured = !!(store && store.configured);
  let running = null, again = false;

  async function runOnce() {
    const today = todayInBA(now());
    const [rows, tasks, links] = await Promise.all([store.listFollowup(), store.listFollowupTasks(), store.listTaskAssignees()]);
    const assignees = {};
    for (const l of links) (assignees[l.entity_id] ||= []).push(l.user_id);
    const plan = planFollowupTasks({ rows, tasks, assignees, today });
    const out = { created: 0, closed: 0, reassigned: 0, failed: 0 };
    // Cada cosa por separado: si una falla (por ejemplo una tarea borrada a mano), las demás siguen.
    const attempt = async (fn, key) => { try { await fn(); out[key]++; } catch (e) { out.failed++; log("Seguimiento → tareas:", e && e.message); } };
    for (const c of plan.create) {
      await attempt(async () => { await store.insertTaskIfNew(c.task); await store.setTaskAssignee(c.task.id, c.assigneeId); }, "created");
    }
    for (const c of plan.close) await attempt(() => store.patchTask(c.id, { stage: c.stage }), "closed");
    for (const a of plan.assign) await attempt(() => store.setTaskAssignee(a.id, a.userId), "reassigned");
    if (out.created || out.closed || out.reassigned) { try { onChanged(out); } catch { /* el aviso es de cortesía */ } }
    return out;
  }

  function sync() {
    if (!configured) return Promise.resolve({ created: 0, closed: 0, reassigned: 0, failed: 0, skipped: true });
    if (running) { again = true; return running; }
    running = (async () => {
      try { let s = await runOnce(); while (again) { again = false; s = await runOnce(); } return s; }
      finally { running = null; again = false; }
    })();
    return running;
  }

  return {
    configured, sync,
    startSchedule(intervalMs = 10 * 60_000) { const t = setInterval(() => sync().catch((e) => log("Seguimiento → tareas (programado):", e && e.message)), intervalMs); t.unref?.(); return t; },
  };
}
