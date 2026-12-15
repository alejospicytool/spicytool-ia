import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lateness, agendaTareas, agendaOnboarding, agendaCrm, agendaBloqueantes, buildAgenda, agendaResumen, agendaGrupos, saludoNombre, tilesInicio } from "./inicioLogic.js";
import HoyCard from "./HoyCard.jsx";

const HOY = "2026-11-30";
const tarea = (o = {}) => ({ id: "t1", title: "Armar informe", start_date: "2026-11-28", end_date: "2026-11-30", priority: "Media", stage: "En Curso", source: null, ...o });

describe("lateness", () => {
  it("vencida, de hoy o futura", () => {
    expect(lateness("2026-11-27", HOY)).toMatchObject({ late: true, days: 3, label: "vencida hace 3 días" });
    expect(lateness("2026-11-29", HOY).label).toBe("vencida hace 1 día");
    expect(lateness(HOY, HOY)).toMatchObject({ late: false, label: "hoy" });
    expect(lateness("2026-12-04", HOY)).toMatchObject({ late: false, label: "hasta el 04/12" });
    expect(lateness(null, HOY).label).toBe("");
  });
});

describe("agendaTareas", () => {
  it("entran las abiertas que ya empezaron (en curso o vencidas); no las futuras, finalizadas, archivadas ni en Stand By", () => {
    const r = agendaTareas([
      tarea({ id: "venc", end_date: "2026-11-27" }), tarea({ id: "hoy" }), tarea({ id: "futura", start_date: "2026-12-02", end_date: "2026-12-03" }),
      tarea({ id: "fin", stage: "Finalizado" }), tarea({ id: "arch", stage: "Archivado" }), tarea({ id: "pausa", stage: "Stand By" }),
    ], HOY);
    expect(r.map((x) => x.id).sort()).toEqual(["hoy", "venc"]);
    expect(r.find((x) => x.id === "venc")).toMatchObject({ late: true, days: 3 });
  });
  it("las que se crean solas desde Seguimiento figuran como seguimiento", () => {
    expect(agendaTareas([tarea({ source: "followup" })], HOY)[0].kind).toBe("seguimiento");
    expect(agendaTareas([tarea()], HOY)[0].kind).toBe("tarea");
  });
});

describe("otras fuentes", () => {
  it("Onboarding: título con el cliente y el paso, y cuánto está vencido", () => {
    const [x] = agendaOnboarding([{ id: "o1", client_name: "Sol", proximo_paso: "Llamar", proximo_paso_fecha: "2026-11-28", etapa_actual: "Setup" }], HOY);
    expect(x).toMatchObject({ kind: "onboarding", title: "Sol: Llamar", late: true, label: "vencido hace 2 días", open: { type: "onboarding", id: "o1" } });
  });
  it("CRM: solo lo no hecho de hoy o vencido; una próxima acción abre el deal y una tarea abre la pestaña Tareas", () => {
    const r = agendaCrm([
      { k: "task", id: "k1", titulo: "Llamar", fecha: HOY, hora: "10:00", deal: { empresa: "Casa X" }, done: false },
      { k: "deal", id: "d1", titulo: "Seguir", fecha: "2026-11-25", hora: "09:00", deal: { empresa: "Y" }, done: false },
      { k: "task", id: "k2", titulo: "Hecha", fecha: HOY, done: true }, { k: "task", id: "k3", titulo: "Mañana", fecha: "2026-12-01", done: false },
    ], HOY);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.id === "k1")).toMatchObject({ title: "Llamar · Casa X", sub: "10:00", open: { type: "crm", id: "tareas" } });
    expect(r.find((x) => x.id === "d1")).toMatchObject({ late: true, open: { type: "crm", id: "d1" } });
  });
  it("tickets: solo los bloqueantes", () => {
    const r = agendaBloqueantes([{ id: "a", title: "Caído", category: "Bloqueante", status: "Inicio" }, { id: "b", title: "Duda", category: "Consulta", status: "Inicio" }]);
    expect(r.map((x) => x.id)).toEqual(["a"]);
    expect(r[0].kind).toBe("bloqueante");
  });
});

describe("buildAgenda", () => {
  const parts = () => ({
    bloqueantes: agendaBloqueantes([{ id: "a", title: "Caído", category: "Bloqueante", status: "Inicio" }]),
    tareas: agendaTareas([tarea({ id: "hoyBaja", title: "B", priority: "Baja" }), tarea({ id: "hoyAlta", title: "A", priority: "Alta" }), tarea({ id: "viejo", title: "V1", end_date: "2026-11-20" }), tarea({ id: "reciente", title: "V2", end_date: "2026-11-27" })], HOY),
    onboarding: [], crm: [],
  });
  it("orden: bloqueantes, vencidas (la más vieja primero), después hoy con prioridad alta primero", () => {
    expect(buildAgenda(parts()).items.map((i) => i.id)).toEqual(["a", "viejo", "reciente", "hoyAlta", "hoyBaja"]);
  });
  it("cuenta vencidas, de hoy, bloqueantes y por tipo", () => {
    const a = buildAgenda(parts());
    expect(a).toMatchObject({ total: 5, vencidas: 2, hoy: 2, bloqueantes: 1, porTipo: { tarea: 4, bloqueante: 1, seguimiento: 0 } });
  });
  it("el resumen se lee bien, con y sin cosas", () => {
    expect(agendaResumen(buildAgenda(parts()))).toBe("Tenés 5 cosas para hacer, 1 bloqueante, 2 vencidas.");
    expect(agendaResumen(buildAgenda({}))).toContain("Estás al día");
  });
});

describe("HoyCard", () => {
  it("dibuja la lista y el aviso del equipo; sin nada, el mensaje de que está al día", () => {
    const a = buildAgenda({ tareas: agendaTareas([tarea({ title: "Armar informe", end_date: "2026-11-27" })], HOY) });
    const html = renderToStaticMarkup(createElement(HoyCard, { agenda: a, equipoOnboarding: 2, onOpen: () => {} }));
    expect(html).toContain("Para hacer hoy");
    expect(html).toContain("Armar informe");
    expect(html).toContain("vencida hace 3 días");
    expect(html).toContain("El resto del equipo tiene 2 pasos de Onboarding");
    expect(renderToStaticMarkup(createElement(HoyCard, { agenda: buildAgenda({}), onOpen: () => {} }))).toContain("Estás al día");
  });
  it("con más de 8 cosas muestra un botón para ver el resto", () => {
    const many = Array.from({ length: 10 }, (_, i) => tarea({ id: "t" + i, title: "Tarea " + i }));
    const html = renderToStaticMarkup(createElement(HoyCard, { agenda: buildAgenda({ tareas: agendaTareas(many, HOY) }), onOpen: () => {} }));
    expect(html).toContain("Ver las 2 restantes");
  });
});

describe("agendaGrupos", () => {
  const agenda = buildAgenda({
    bloqueantes: agendaBloqueantes([{ id: "t1", title: "Caído", category: "Bloqueante", status: "Inicio" }]),
    tareas: agendaTareas([
      { id: "a", title: "Vieja", stage: "En Curso", start_date: "2026-11-01", end_date: "2026-11-05", priority: "Alta" },
      { id: "b", title: "De hoy", stage: "En Curso", start_date: "2026-12-02", end_date: "2026-12-02", priority: "Media" },
    ], "2026-12-02"),
  });
  it("reparte en bloqueantes, vencido y para hoy, en ese orden", () => {
    expect(agendaGrupos(agenda).map((g) => [g.key, g.items.map((i) => i.title)])).toEqual([["bloqueante", ["Caído"]], ["vencida", ["Vieja"]], ["hoy", ["De hoy"]]]);
  });
  it("filtra por tipo y no devuelve grupos vacíos", () => {
    expect(agendaGrupos(agenda, "tarea").map((g) => g.key)).toEqual(["vencida", "hoy"]);
    expect(agendaGrupos(agenda, "crm")).toEqual([]);
    expect(agendaGrupos(null)).toEqual([]);
  });
});

describe("saludoNombre", () => {
  it("usa el nombre cargado o, si no hay, el inicio del mail", () => {
    expect(saludoNombre({ first_name: " Nico " }, "x@y.com")).toBe("Nico");
    expect(saludoNombre(null, "nicolas@spicytool.net")).toBe("Nicolas");
    expect(saludoNombre(null, "")).toBe("");
  });
});

describe("tilesInicio", () => {
  const agenda = { bloqueantes: 0, vencidas: 8, hoy: 1 };
  it("siempre trae los cuatro de arriba, con el tono según haya o no algo", () => {
    const t = tilesInicio({ agenda, asignadas: 14 });
    expect(t.map((x) => [x.key, x.value, x.tone, x.target])).toEqual([["bloqueantes", 0, "neutral", "hoy"], ["vencidas", 8, "red", "hoy"], ["hoy", 1, "amber", "hoy"], ["asignadas", 14, "neutral", "pendientes"]]);
  });
  it("sin permisos ni datos no aparecen seguimiento, cobros ni avisos", () => {
    expect(tilesInicio({ agenda }).length).toBe(4);
    expect(tilesInicio({ agenda, seguimiento: { total: 0 } }).length).toBe(4);
  });
  it("seguimiento: cuántos hay que contactar y cuántos ya se contactaron; al día queda en verde", () => {
    const s = tilesInicio({ agenda, seguimiento: { total: 11, toca: 3, vencidos: 2, tocadosSemana: 8 } }).find((x) => x.key === "seguimiento");
    expect(s).toMatchObject({ value: 3, tone: "amber", target: "seguimiento", label: "Clientes para contactar" });
    expect(s.sub).toBe("2 con el contacto atrasado · 8 de 11 ya contactados");
    const ok = tilesInicio({ agenda, seguimiento: { total: 5, toca: 0, vencidos: 0, tocadosSemana: 5 } }).find((x) => x.key === "seguimiento");
    expect(ok).toMatchObject({ value: 0, tone: "green", sub: "Estás al día con tus 5" });
  });
  it("cobros rechazados: cantidad, nombres y total en USD; sin ninguno, verde", () => {
    const items = [{ name: "Sebastian Biglieri", amount: 200, currency: "USD" }, { name: "Matias Ordano", amount: 200, currency: "USD" }, { name: "Otro", amount: 50, currency: "ARS" }];
    const c = tilesInicio({ agenda, cobros: { count: 3, items } }).find((x) => x.key === "cobros");
    expect(c).toMatchObject({ value: 3, tone: "red", target: "metrics_failed", label: "Cobros rechazados" });
    expect(c.sub).toBe("Sebastian Biglieri, Matias Ordano y 1 más · USD 400");
    expect(tilesInicio({ agenda, cobros: { count: 0, items: [] } }).find((x) => x.key === "cobros")).toMatchObject({ value: 0, tone: "green", sub: "ninguno para recuperar" });
  });
  it("métricas: bajas programadas y precios sin clasificar, solo si hay", () => {
    const avisos = { bajas: { count: 1, mrr: 40, items: [{ name: "Sergio Ruiz", date: "2026-12-07" }] }, precios: [{ priceId: "p1" }, { priceId: "p2" }] };
    const t = tilesInicio({ agenda, avisos });
    expect(t.find((x) => x.key === "bajas")).toMatchObject({ value: 1, label: "Baja programada", target: "metrics_churn", sub: "Sergio Ruiz (07/12) · −USD 40 de MRR" });
    expect(t.find((x) => x.key === "precios")).toMatchObject({ value: 2, label: "Precios sin clasificar", target: "metrics_plans" });
    expect(tilesInicio({ agenda, avisos: { bajas: { count: 0, items: [] }, precios: [] } }).length).toBe(4);
    const rev = tilesInicio({ agenda, avisos: { bajas: { count: 0, items: [] }, precios: [], revisar: [{ priceId: "p1", name: "Spicy Pascual" }] } }).find((x) => x.key === "precios_revisar");
    expect(rev).toMatchObject({ value: 1, label: "Precio nuevo a revisar", target: "metrics_plans" });
    expect(rev.sub).toContain("Spicy Pascual");
  });
});
