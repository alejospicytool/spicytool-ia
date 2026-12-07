import { describe, it, expect } from "vitest";
import { periodRange, previousRange, rangeLabel, dealTimeline, computeStats, compare, enteredStageAt, groupStats, matchOrigin, SIN_FUENTE, originOptions, bucketRanges, bucketLabel, timeSeries } from "./crmMetrics.js";

const stages = [
  { id: "lead", name: "Lead", kind: "open" }, { id: "demo_ag", name: "Demo agendada", kind: "open" }, { id: "demo_re", name: "Reunión realizada", kind: "open" },
  { id: "prop", name: "Propuesta", kind: "open" }, { id: "nego", name: "Negociación", kind: "open" },
  { id: "won", name: "Ganado", kind: "won" }, { id: "noshow", name: "No show", kind: "hold" }, { id: "lost", name: "Lost", kind: "lost" },
];
const deal = (id, stage, trail, extra = {}) => ({ id, empresa: "E" + id, stage, mrr: 200, vendedor: "Ana", origen: "Evento", trail: trail.map(([s, at]) => ({ s, at })), ...extra });

describe("períodos", () => {
  it("semana de lunes a domingo", () => {
    expect(periodRange("semana", "2026-12-03")).toEqual({ kind: "semana", from: "2026-11-30", to: "2026-12-06" });
    expect(periodRange("semana", "2026-12-06").from).toBe("2026-11-30"); // domingo
    expect(periodRange("semana", "2026-11-30").from).toBe("2026-11-30"); // lunes
  });
  it("mes, cuatrimestre y año", () => {
    expect(periodRange("mes", "2026-02-10")).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodRange("cuatrimestre", "2026-12-03")).toMatchObject({ from: "2026-09-01", to: "2026-12-31" });
    expect(periodRange("cuatrimestre", "2026-04-30")).toMatchObject({ from: "2026-01-01", to: "2026-04-30" });
    expect(periodRange("cuatrimestre", "2026-05-01")).toMatchObject({ from: "2026-05-01", to: "2026-08-31" });
    expect(periodRange("anio", "2026-12-03")).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("rango propio: valida las fechas", () => {
    expect(periodRange("rango", "2026-12-03", { from: "2026-11-01", to: "2026-11-15" })).toMatchObject({ from: "2026-11-01", to: "2026-11-15" });
    expect(periodRange("rango", "2026-12-03", { from: "2026-11-15", to: "2026-11-01" })).toBeNull();
    expect(periodRange("rango", "2026-12-03", { from: "", to: "2026-11-01" })).toBeNull();
  });
  it("período anterior completo", () => {
    const hoy = "2026-12-20";
    expect(previousRange(periodRange("mes", "2026-11-10"), hoy)).toMatchObject({ from: "2026-10-01", to: "2026-10-31", partial: false });
    expect(previousRange(periodRange("cuatrimestre", "2026-06-10"), hoy)).toMatchObject({ from: "2026-01-01", to: "2026-04-30" });
    expect(previousRange(periodRange("anio", "2026-06-10"), "2027-01-05")).toMatchObject({ from: "2025-01-01", to: "2025-12-31", partial: false });
    expect(previousRange(periodRange("anio", "2026-06-10"), hoy)).toMatchObject({ from: "2025-01-01", to: "2025-12-20", partial: true });
    expect(previousRange({ kind: "rango", from: "2026-11-10", to: "2026-11-19" }, hoy)).toMatchObject({ from: "2026-10-31", to: "2026-11-09" });
  });
  it("período en curso: se compara contra el mismo tramo del anterior", () => {
    const hoy = "2026-12-03";
    expect(previousRange(periodRange("mes", hoy), hoy)).toMatchObject({ from: "2026-11-01", to: "2026-11-03", partial: true });
    expect(previousRange(periodRange("semana", hoy), hoy)).toMatchObject({ from: "2026-11-23", to: "2026-11-26", partial: true });
  });
  it("etiquetas", () => {
    expect(rangeLabel(periodRange("mes", "2026-12-03"))).toBe("Diciembre 2026");
    expect(rangeLabel(periodRange("cuatrimestre", "2026-12-03"))).toBe("Cuatrimestre sep–dic 2026");
    expect(rangeLabel(periodRange("anio", "2026-12-03"))).toBe("Año 2026");
    expect(rangeLabel(periodRange("semana", "2026-12-03"))).toBe("Semana del 30 nov al 6 dic");
  });
});

describe("recorrido de un deal", () => {
  it("llegó a las etapas anteriores aunque se las haya salteado", () => {
    const t = dealTimeline(deal("a", "prop", [["lead", "2026-11-01"], ["prop", "2026-11-10"]]), stages);
    expect(t.reached).toMatchObject({ lead: "2026-11-01", demo_ag: "2026-11-10", demo_re: "2026-11-10", prop: "2026-11-10" });
    expect(t.reached.nego).toBeUndefined();
    expect(t.startedAt).toBe("2026-11-01");
  });
  it("usa la fecha más antigua si pasó por varias", () => {
    const t = dealTimeline(deal("a", "nego", [["lead", "2026-11-01"], ["demo_ag", "2026-11-03"], ["demo_re", "2026-11-05"], ["prop", "2026-11-08"], ["nego", "2026-11-12"]]), stages);
    expect(t.reached.demo_ag).toBe("2026-11-03");
    expect(t.reached.demo_re).toBe("2026-11-05");
  });
  it("ganado y perdido solo cuentan si hoy están en esa etapa", () => {
    const w = dealTimeline(deal("w", "won", [["lead", "2026-10-01"], ["prop", "2026-10-10"], ["won", "2026-10-20"]]), stages);
    expect(w.wonAt).toBe("2026-10-20");
    expect(w.reached.won).toBe("2026-10-20");
    const reabierto = dealTimeline(deal("r", "prop", [["lead", "2026-10-01"], ["won", "2026-10-20"], ["prop", "2026-10-25"]]), stages);
    expect(reabierto.wonAt).toBe("");
    expect(reabierto.reached.won).toBeUndefined();
    const l = dealTimeline(deal("l", "lost", [["lead", "2026-10-01"], ["demo_ag", "2026-10-02"], ["lost", "2026-10-09"]]), stages);
    expect(l.lostAt).toBe("2026-10-09");
    expect(l.reached.demo_ag).toBe("2026-10-02");
    expect(l.reached.demo_re).toBeUndefined();
  });
  it("no show se cuenta aunque después se reagende", () => {
    const t = dealTimeline(deal("n", "demo_ag", [["lead", "2026-10-01"], ["demo_ag", "2026-10-02"], ["noshow", "2026-10-05"], ["demo_ag", "2026-10-07"]]), stages);
    expect(t.noShowAt).toBe("2026-10-05");
  });
  it("sin recorrido usa la fecha de la etapa actual", () => {
    const t = dealTimeline({ id: "x", stage: "won", trail: [], cerradoEn: "2026-11-02", stageSince: "2026-11-02" }, stages);
    expect(t.wonAt).toBe("2026-11-02");
  });
  it("ignora entradas sin fecha válida", () => {
    const t = dealTimeline({ id: "x", stage: "lead", trail: [{ s: "lead" }, { s: "prop", at: "mañana" }], stageSince: "2026-11-02" }, stages);
    expect(t.startedAt).toBe("2026-11-02");
    expect(t.reached.prop).toBeUndefined();
  });
});

describe("métricas del período", () => {
  const nov = { kind: "mes", from: "2026-11-01", to: "2026-11-30" };
  const deals = [
    deal("1", "won", [["lead", "2026-11-02"], ["demo_ag", "2026-11-04"], ["demo_re", "2026-11-06"], ["prop", "2026-11-10"], ["won", "2026-11-22"]], { mrr: 400, origen: "Inbound web" }),
    deal("2", "prop", [["lead", "2026-11-03"], ["demo_ag", "2026-11-05"], ["demo_re", "2026-11-09"], ["prop", "2026-11-20"]], { vendedor: "Beto" }),
    deal("3", "lost", [["lead", "2026-11-03"], ["demo_ag", "2026-11-12"], ["demo_re", "2026-11-14"], ["lost", "2026-11-18"]], { motivo: "Precio", mrr: 300 }),
    deal("4", "demo_ag", [["lead", "2026-11-25"], ["demo_ag", "2026-11-26"]]),
    deal("5", "noshow", [["lead", "2026-11-25"], ["demo_ag", "2026-11-26"], ["noshow", "2026-11-28"]]),
    deal("6", "won", [["lead", "2026-10-01"], ["prop", "2026-10-15"], ["won", "2026-10-30"]]), // cerrado en octubre
    deal("7", "lost", [["lead", "2026-11-20"], ["lost", "2026-11-21"]], { motivo: "" }),
  ];
  const s = computeStats(deals, stages, nov);
  it("cuenta las entradas a cada etapa dentro del período", () => {
    expect(s.counts).toEqual({ nuevos: 6, agendadas: 5, realizadas: 3, propuestas: 2, ganados: 1, perdidos: 2, noShow: 1 });
    expect(s.lists.ganado.map((x) => x.id)).toEqual(["1"]);
    expect(s.lists.propuesta.map((x) => x.id)).toEqual(["2", "1"]); // la más reciente primero
  });
  it("monto cerrado y tiempo promedio de cierre", () => {
    expect(s.mrrWon).toBe(400);
    expect(s.avgCloseDays).toBe(20); // del 2/11 al 22/11
    expect(s.closeSample).toBe(1);
  });
  it("conversión entre etapas por cohorte", () => {
    expect(s.conv.agReal).toEqual({ base: 5, ok: 3, pct: 0.6 });
    expect(s.conv.realProp).toEqual({ base: 3, ok: 2, pct: 2 / 3 });
    expect(s.conv.propCierre).toEqual({ base: 2, ok: 1, pct: 0.5 });
    expect(s.conv.realCierre).toEqual({ base: 3, ok: 1, pct: 1 / 3 });
  });
  it("motivos de pérdida, con los que no tienen motivo", () => {
    expect(s.lost.map((x) => [x.motivo, x.deals, x.mrr, x.pct])).toEqual([["Precio", 1, 300, 50], ["Sin motivo cargado", 1, 200, 50]]);
  });
  it("sin datos no inventa porcentajes", () => {
    const v = computeStats(deals, stages, { kind: "mes", from: "2025-01-01", to: "2025-01-31" });
    expect(v.counts.ganados).toBe(0);
    expect(v.conv.realProp.pct).toBeNull();
    expect(v.avgCloseDays).toBeNull();
    expect(v.lost).toEqual([]);
  });
  it("sin la etapa de reunión realizada configurada no rompe", () => {
    const sin = stages.filter((x) => x.id !== "demo_re");
    const r = computeStats(deals, sin, nov);
    expect(r.counts.realizadas).toBe(0);
    expect(r.counts.propuestas).toBe(2);
  });
});

describe("comparación, filtros y grupos", () => {
  it("compare", () => {
    expect(compare(8, 5)).toEqual({ diff: 3, pct: 0.6, dir: "up" });
    expect(compare(2, 5)).toMatchObject({ diff: -3, dir: "down" });
    expect(compare(0, 0)).toEqual({ diff: 0, pct: null, dir: "same" });
    expect(compare(3, 0)).toMatchObject({ pct: null, dir: "up" });
    expect(compare(null, 4)).toBeNull();
  });
  it("matchOrigin", () => {
    expect(matchOrigin({ origen: "Evento" }, "")).toBe(true);
    expect(matchOrigin({ origen: "Evento" }, "Evento")).toBe(true);
    expect(matchOrigin({ origen: "Evento" }, "Outbound")).toBe(false);
    expect(matchOrigin({ origen: "" }, SIN_FUENTE)).toBe(true);
    expect(matchOrigin({ origen: "Evento" }, SIN_FUENTE)).toBe(false);
  });
  it("enteredStageAt: última entrada a la etapa actual", () => {
    expect(enteredStageAt(deal("a", "demo_ag", [["demo_ag", "2026-11-02"], ["noshow", "2026-11-04"], ["demo_ag", "2026-11-09"]]))).toBe("2026-11-09");
    expect(enteredStageAt({ id: "z", stage: "lead", trail: [], stageSince: "2026-11-01" })).toBe("2026-11-01");
    expect(enteredStageAt({ id: "z", stage: "lead", trail: [] })).toBe("");
  });
  it("groupStats: una fila por fuente, solo con actividad", () => {
    const nov = { kind: "mes", from: "2026-11-01", to: "2026-11-30" };
    const ds = [
      deal("1", "won", [["lead", "2026-11-02"], ["demo_re", "2026-11-06"], ["won", "2026-11-22"]], { origen: "Inbound web" }),
      deal("2", "lead", [["lead", "2026-11-03"]], { origen: "" }),
      deal("3", "lead", [["lead", "2026-01-03"]], { origen: "Evento" }), // sin actividad en noviembre
    ];
    const rows = groupStats(ds, stages, nov, (d) => d.origen, "Sin fuente");
    expect(rows.map((r) => [r.key, r.counts.ganados, r.counts.nuevos])).toEqual([["Inbound web", 1, 1], ["Sin fuente", 0, 1]]);
  });
  it("originOptions: las de la config más las que solo están en deals, sin repetir", () => {
    expect(originOptions({ sources: ["Evento", "Outbound"] }, [{ origen: "Outbound" }, { origen: "Antigua" }, { origen: "" }])).toEqual(["Evento", "Outbound", "Antigua"]);
    expect(originOptions(null, [])).toEqual([]);
  });
});

describe("trimestre y evolución", () => {
  it("trimestre: rango, anterior y etiqueta", () => {
    expect(periodRange("trimestre", "2026-12-03")).toEqual({ kind: "trimestre", from: "2026-10-01", to: "2026-12-31" });
    expect(periodRange("trimestre", "2026-03-31")).toMatchObject({ from: "2026-01-01", to: "2026-03-31" });
    expect(previousRange(periodRange("trimestre", "2026-05-10"), "2027-01-01")).toMatchObject({ from: "2026-01-01", to: "2026-03-31" });
    expect(previousRange(periodRange("trimestre", "2026-02-10"), "2027-01-01")).toMatchObject({ from: "2025-10-01", to: "2025-12-31" });
    expect(rangeLabel(periodRange("trimestre", "2026-12-03"))).toBe("Trimestre oct–dic 2026");
  });
  it("bucketRanges: los últimos N períodos, el actual al final y sin huecos", () => {
    const w = bucketRanges("semana", "2026-12-03", 3);
    expect(w.map((r) => r.from)).toEqual(["2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(w[2].to).toBe("2026-12-06");
    expect(bucketRanges("mes", "2026-02-10", 3).map((r) => r.from)).toEqual(["2025-12-01", "2026-01-01", "2026-02-01"]);
    expect(bucketRanges("trimestre", "2026-12-03", 2).map((r) => [r.from, r.to])).toEqual([["2026-07-01", "2026-09-30"], ["2026-10-01", "2026-12-31"]]);
    expect(bucketRanges("cuatrimestre", "2026-12-03", 3).map((r) => r.from)).toEqual(["2026-01-01", "2026-05-01", "2026-09-01"]);
  });
  it("bucketLabel", () => {
    expect(bucketLabel({ kind: "semana", from: "2026-11-30", to: "2026-12-06" })).toBe("30 nov");
    expect(bucketLabel({ kind: "mes", from: "2026-12-01", to: "2026-12-31" })).toBe("dic 26");
    expect(bucketLabel({ kind: "trimestre", from: "2026-10-01", to: "2026-12-31" })).toBe("T4 2026");
    expect(bucketLabel({ kind: "cuatrimestre", from: "2026-09-01", to: "2026-12-31" })).toBe("sep–dic 26");
  });
  it("timeSeries: cuenta por período, sin períodos anteriores al primer registro y marca el actual", () => {
    const ds = [
      deal("1", "prop", [["lead", "2026-11-03"], ["demo_ag", "2026-11-04"], ["demo_re", "2026-11-05"], ["prop", "2026-11-12"]]),
      deal("2", "prop", [["lead", "2026-11-18"], ["prop", "2026-12-01"]], { vendedor: "Beto" }),
      deal("3", "won", [["lead", "2026-11-19"], ["prop", "2026-11-20"], ["won", "2026-12-02"]], { mrr: 300 }),
    ];
    const s = timeSeries(ds, stages, "semana", "2026-12-03");
    expect(s[0].range.from).toBe("2026-11-02"); // la semana del primer registro (3/11); antes no hay datos
    expect(s.map((x) => x.counts.propuestas)).toEqual([0, 1, 1, 0, 1]); // semanas del 2, 9, 16, 23 y 30 de nov
    expect(s[s.length - 1]).toMatchObject({ current: true, mrrWon: 300 });
    expect(s.slice(0, -1).every((x) => !x.current)).toBe(true);
    const m = timeSeries(ds, stages, "mes", "2026-12-03");
    expect(m.map((x) => [x.label, x.counts.propuestas])).toEqual([["nov 26", 2], ["dic 26", 1]]);
    expect(timeSeries([], stages, "mes", "2026-12-03")).toHaveLength(12); // sin datos no recorta
  });
});
