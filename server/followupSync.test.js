import { describe, it, expect, vi } from "vitest";
import { makeFollowupSync } from "./followupSync.js";

// 30/11/2026 15:00 en Argentina
const NOW = Date.parse("2026-11-30T18:00:00Z");
const row = (o = {}) => ({ company_id: "c1", company_name: "Sol", responsable_id: "u1", frecuencia_dias: 7, semaforo: "verde", ultimo_toque: "2026-11-23", proximo_toque: null, baja_en: null, created_at: "2026-10-01T12:00:00Z", ...o });

function fakeStore({ rows = [row()], tasks = [], links = [] } = {}) {
  const s = {
    configured: true, rows, tasks, links,
    listFollowup: vi.fn(async () => s.rows), listFollowupTasks: vi.fn(async () => s.tasks), listTaskAssignees: vi.fn(async () => s.links),
    insertTaskIfNew: vi.fn(async (t) => { if (!s.tasks.some((x) => x.id === t.id)) s.tasks.push({ ...t }); }),
    patchTask: vi.fn(async (id, p) => { Object.assign(s.tasks.find((x) => x.id === id), p); }),
    setTaskAssignee: vi.fn(async (id, u) => { s.links = s.links.filter((l) => l.entity_id !== id).concat({ entity_id: id, user_id: u }); }),
  };
  return s;
}
const make = (store, extra = {}) => makeFollowupSync({ store, now: () => NOW, log: () => {}, ...extra });

describe("followupSync", () => {
  it("sin la clave de servicio no hace nada", async () => {
    const r = await makeFollowupSync({ store: { configured: false } }).sync();
    expect(r).toMatchObject({ created: 0, skipped: true });
  });

  it("crea la tarea del día, la asigna y avisa que hubo cambios", async () => {
    const store = fakeStore(), onChanged = vi.fn();
    const r = await make(store, { onChanged }).sync();
    expect(r).toMatchObject({ created: 1, closed: 0, reassigned: 0, failed: 0 });
    expect(store.insertTaskIfNew).toHaveBeenCalledWith(expect.objectContaining({ id: "fu_c1_2026-11-30", start_date: "2026-11-30", source: "followup" }));
    expect(store.setTaskAssignee).toHaveBeenCalledWith("fu_c1_2026-11-30", "u1");
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("es idempotente: la segunda corrida no hace nada ni avisa", async () => {
    const store = fakeStore(), onChanged = vi.fn(), fu = make(store, { onChanged });
    await fu.sync(); onChanged.mockClear(); store.insertTaskIfNew.mockClear();
    const r = await fu.sync();
    expect(r).toMatchObject({ created: 0, closed: 0, reassigned: 0 });
    expect(store.insertTaskIfNew).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("al registrar el contacto, la finaliza", async () => {
    const store = fakeStore(); const fu = make(store);
    await fu.sync();
    store.rows = [row({ ultimo_toque: "2026-11-30" })];
    const r = await fu.sync();
    expect(r.closed).toBe(1);
    expect(store.tasks[0].stage).toBe("Finalizado");
  });

  it("al cambiar el responsable, la pasa a la persona nueva", async () => {
    const store = fakeStore(); const fu = make(store);
    await fu.sync();
    store.rows = [row({ responsable_id: "u2" })];
    const r = await fu.sync();
    expect(r.reassigned).toBe(1);
    expect(store.links).toEqual([{ entity_id: "fu_c1_2026-11-30", user_id: "u2" }]);
  });

  it("si una falla, las demás siguen y se cuenta el error", async () => {
    const store = fakeStore({ rows: [row(), row({ company_id: "c2", company_name: "Luna" })] });
    store.insertTaskIfNew.mockRejectedValueOnce(new Error("boom"));
    const log = vi.fn();
    const r = await make(store, { log }).sync();
    expect(r).toMatchObject({ created: 1, failed: 1 });
    expect(log).toHaveBeenCalled();
  });

  it("si una asignación quedó a medias, la corrida siguiente la completa", async () => {
    const store = fakeStore(); const fu = make(store);
    store.setTaskAssignee.mockRejectedValueOnce(new Error("corte"));
    await fu.sync();                       // la tarea se creó pero quedó sin asignar
    const r = await fu.sync();
    expect(r.reassigned).toBe(1);
    expect(store.links).toEqual([{ entity_id: "fu_c1_2026-11-30", user_id: "u1" }]);
  });

  it("dos pedidos a la vez se juntan: nunca corren en paralelo", async () => {
    const store = fakeStore();
    let inFlight = 0, max = 0;
    store.listFollowup.mockImplementation(async () => { inFlight++; max = Math.max(max, inFlight); await new Promise((r) => setTimeout(r, 10)); inFlight--; return store.rows; });
    const fu = make(store);
    await Promise.all([fu.sync(), fu.sync(), fu.sync()]);
    expect(max).toBe(1);
  });
});
