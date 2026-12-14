import { describe, it, expect } from "vitest";
import { planFollowupTasks, taskIdOf, refOf, parseRef, followupTaskText, isOpenTask } from "./followupTasks.js";

const HOY = "2026-11-30"; // lunes
const row = (o = {}) => ({ company_id: "c1", company_name: "Inmobiliaria Sol", responsable_id: "u-tic", frecuencia_dias: 7, semaforo: "verde", ultimo_toque: "2026-11-23", proximo_toque: null, baja_en: null, created_at: "2026-10-01T12:00:00Z", ...o });
const plan = (rows, tasks = [], assignees = {}) => planFollowupTasks({ rows, tasks, assignees, today: HOY });

describe("ids y referencias", () => {
  it("son fijos por cliente y fecha, y se pueden leer de vuelta", () => {
    expect(taskIdOf("c1", "2026-11-30")).toBe("fu_c1_2026-11-30");
    expect(refOf("c1", "2026-11-30")).toBe("c1:2026-11-30");
    expect(parseRef("c1:2026-11-30")).toEqual({ companyId: "c1", due: "2026-11-30" });
    expect(parseRef("")).toEqual({ companyId: "", due: "" });
  });
  it("isOpenTask: finalizada y archivada están cerradas", () => {
    expect(isOpenTask({ stage: "En Curso" })).toBe(true);
    expect(isOpenTask({ stage: "Finalizado" })).toBe(false);
    expect(isOpenTask({ stage: "Archivado" })).toBe(false);
  });
});

describe("crear", () => {
  it("el día que toca crea una tarea para hoy, a nombre del responsable, con la referencia del cliente y la fecha", () => {
    const { create } = plan([row()]); // último toque 23/11 + 7 = 30/11
    expect(create).toHaveLength(1);
    expect(create[0].assigneeId).toBe("u-tic");
    expect(create[0].task).toMatchObject({ id: "fu_c1_2026-11-30", title: "Seguimiento: Inmobiliaria Sol", start_date: HOY, end_date: HOY, priority: "Media", stage: "Sin Empezar", source: "followup", source_ref: "c1:2026-11-30", company_id: "c1", company_name: "Inmobiliaria Sol" });
    expect(create[0].task.description).toContain("Le toca contacto hoy");
  });
  it("si ya se pasó crea UNA sola, para hoy, y cuenta el atraso en la descripción", () => {
    const { create } = plan([row({ ultimo_toque: "2026-11-16" })]); // le tocaba el 23/11
    expect(create).toHaveLength(1);
    expect(create[0].task.start_date).toBe(HOY);
    expect(create[0].task.source_ref).toBe("c1:2026-11-23");
    expect(create[0].task.description).toContain("desde el 23/11/2026 (hace 7 días)");
  });
  it("semáforo rojo → prioridad Alta, con el motivo", () => {
    const { create } = plan([row({ semaforo: "rojo", semaforo_motivo: "Se quiere ir" })]);
    expect(create[0].task.priority).toBe("Alta");
    expect(create[0].task.description).toContain("Semáforo: rojo (Se quiere ir)");
  });
  it("no crea si todavía no le toca, si está de baja, si no tiene responsable o si no tiene rutina", () => {
    expect(plan([row({ ultimo_toque: "2026-11-27" })]).create).toEqual([]);          // le toca el 04/12
    expect(plan([row({ baja_en: "2026-11-01" })]).create).toEqual([]);
    expect(plan([row({ responsable_id: null })]).create).toEqual([]);
    expect(plan([row({ frecuencia_dias: null, proximo_toque: null })]).create).toEqual([]);
  });
  it("una fecha puntual manda sobre la frecuencia", () => {
    expect(plan([row({ proximo_toque: "2026-12-10" })]).create).toEqual([]);
    expect(plan([row({ proximo_toque: "2026-11-30", ultimo_toque: "2026-11-29" })]).create).toHaveLength(1);
  });
  it("un cliente nuevo sin ningún toque le toca desde el día que se sumó", () => {
    const { create } = plan([row({ ultimo_toque: null, created_at: "2026-11-30T13:00:00Z" })]);
    expect(create[0].task.source_ref).toBe("c1:2026-11-30");
    expect(create[0].task.description).toContain("Todavía no hubo ningún contacto");
  });
  it("no se duplica: si la tarea de esa fecha ya existe (abierta o cerrada) no se crea otra", () => {
    const open = { id: "fu_c1_2026-11-30", stage: "En Curso", source_ref: "c1:2026-11-30" };
    expect(plan([row()], [open], { [open.id]: ["u-tic"] }).create).toEqual([]);
    // Alguien la finalizó a mano sin registrar el contacto: no vuelve a aparecer para esa fecha.
    expect(plan([row()], [{ ...open, stage: "Finalizado" }]).create).toEqual([]);
  });
});

describe("cerrar", () => {
  const abierta = { id: "fu_c1_2026-11-23", stage: "Sin Empezar", source_ref: "c1:2026-11-23" };
  it("al registrar el contacto (la fecha pasó a otra) se finaliza", () => {
    const { close, create } = plan([row({ ultimo_toque: "2026-11-30" })], [abierta], { [abierta.id]: ["u-tic"] });
    expect(close).toEqual([{ id: abierta.id, stage: "Finalizado" }]);
    expect(create).toEqual([]); // el próximo toque es el 07/12
  });
  it("si se reprogramó la fecha sin que hubiera contacto, se archiva", () => {
    const { close } = plan([row({ ultimo_toque: "2026-11-16", proximo_toque: "2026-12-15" })], [abierta], { [abierta.id]: ["u-tic"] });
    expect(close).toEqual([{ id: abierta.id, stage: "Archivado" }]);
  });
  it("si el cliente se dio de baja, se archiva", () => {
    expect(plan([row({ baja_en: "2026-11-29" })], [abierta]).close).toEqual([{ id: abierta.id, stage: "Archivado" }]);
  });
  it("no toca las que ya están cerradas ni las de un cliente que no figura", () => {
    expect(plan([row({ ultimo_toque: "2026-11-30" })], [{ ...abierta, stage: "Finalizado" }]).close).toEqual([]);
    expect(plan([], [abierta]).close).toEqual([]);
  });
});

describe("reasignar", () => {
  const t = { id: "fu_c1_2026-11-30", stage: "En Curso", source_ref: "c1:2026-11-30" };
  it("si cambió el responsable, la tarea pasa a la persona nueva", () => {
    expect(plan([row({ responsable_id: "u-nuevo" })], [t], { [t.id]: ["u-tic"] }).assign).toEqual([{ id: t.id, userId: "u-nuevo" }]);
  });
  it("si el responsable ya está entre los asignados (aunque haya más gente), no se toca", () => {
    expect(plan([row()], [t], { [t.id]: ["u-otro", "u-tic"] }).assign).toEqual([]);
  });
  it("si la tarea quedó sin asignados, se asigna al responsable", () => {
    expect(plan([row()], [t], {}).assign).toEqual([{ id: t.id, userId: "u-tic" }]);
  });
  it("sin responsable en el cliente no se desasigna a nadie", () => {
    expect(plan([row({ responsable_id: null })], [t], { [t.id]: ["u-tic"] }).assign).toEqual([]);
  });
});

describe("texto", () => {
  it("incluye el contacto si lo hay", () => {
    expect(followupTaskText(row({ contact_name: "Ana", contact_phone: "+54 9 11" }), HOY, HOY)).toContain("Contacto: Ana · +54 9 11.");
  });
});
