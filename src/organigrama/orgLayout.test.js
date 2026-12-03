import { describe, it, expect } from "vitest";
import { ORG_SEED, cleanOrg } from "./orgData.js";
import { canvasSize, routeEdges, addNode, addGroup, setNodeText, nodeText, nodeBoldFirst, removeNode, moveItem, resizeItem, nodesInside, addEdge, removeEdge, toggleEdgeDashed, prepareSave } from "./orgLayout.js";

const org = () => cleanOrg(ORG_SEED);

describe("recorrido de flechas", () => {
  it("una flecha entre cajas alineadas es una línea recta; las demás quiebran al medio", () => {
    const r = Object.fromEntries(routeEdges(org()).map((e) => [e.id, e.points]));
    expect(r["hernan-ventas"]).toHaveLength(2);
    expect(r["ventas-santiago"]).toHaveLength(2);
    expect(r["alejo-joaquin"]).toHaveLength(4);
    expect(r["jhona-lucas"]).toHaveLength(4);
  });
  it("varias flechas que llegan a la misma caja no se encuentran en el mismo punto", () => {
    const r = routeEdges(org()).filter((e) => e.to === "lucas").map((e) => e.points.at(-1)[0]);
    expect(new Set(r).size).toBe(2);
  });
  it("hacia el costado usa los lados de las cajas", () => {
    const o = cleanOrg({ nodes: [{ id: "a", x: 0, y: 0, w: 100, h: 50 }, { id: "b", x: 200, y: 10, w: 100, h: 50 }], edges: [{ from: "a", to: "b" }] });
    expect(routeEdges(o)[0].points[0]).toEqual([100, 25]);
    expect(routeEdges(o)[0].points.at(-1)).toEqual([200, 35]);
  });
  it("hacia arriba sale por arriba y entra por abajo", () => {
    const o = cleanOrg({ nodes: [{ id: "a", x: 0, y: 200, w: 100, h: 50 }, { id: "b", x: 0, y: 0, w: 100, h: 50 }], edges: [{ from: "a", to: "b" }] });
    expect(routeEdges(o)[0].points).toEqual([[50, 200], [50, 50]]);
  });
});

describe("edición", () => {
  it("el lienzo crece si una caja queda más allá del borde", () => {
    expect(canvasSize(org())).toEqual({ width: 1200, height: 580 });
    const o = { ...org(), nodes: [...org().nodes, { id: "x", x: 1100, y: 700, w: 200, h: 80, tone: "green", align: "center", lines: [] }] };
    expect(canvasSize(o)).toEqual({ width: 1320, height: 840 });
  });
  it("agregar una caja la pone debajo de todo y no pisa a las demás", () => {
    const o = org(), r = addNode(o);
    expect(r.org.nodes).toHaveLength(o.nodes.length + 1);
    const n = r.org.nodes.find((x) => x.id === r.id);
    expect(n.y).toBeGreaterThanOrEqual(Math.max(...o.nodes.map((x) => x.y + x.h)));
    expect(o.nodes).toHaveLength(ORG_SEED.nodes.length); // no modifica el original
  });
  it("agregar un marco", () => { expect(addGroup(org()).org.groups).toHaveLength(2); });
  it("el texto se edita por renglones y la primera línea puede ir en negrita", () => {
    const o = setNodeText(org(), "jhona", "Jhona\nCTO\nTech", true);
    const n = o.nodes.find((x) => x.id === "jhona");
    expect(nodeText(n)).toBe("Jhona\nCTO\nTech");
    expect(nodeBoldFirst(n)).toBe(true);
    expect(n.lines.map((l) => !!l.b)).toEqual([true, false, false]);
    expect(nodeBoldFirst(setNodeText(o, "jhona", "Jhona", false).nodes.find((x) => x.id === "jhona"))).toBe(false);
  });
  it("borrar una caja borra también sus flechas", () => {
    const o = removeNode(org(), "lucas");
    expect(o.nodes.some((n) => n.id === "lucas")).toBe(false);
    expect(o.edges.some((e) => e.from === "lucas" || e.to === "lucas")).toBe(false);
  });
  it("mover ajusta a la grilla y no sale por arriba/izquierda; un marco lleva sus cajas", () => {
    const o = moveItem(org(), "node", "franco", 493, -20);
    expect(o.nodes.find((n) => n.id === "franco")).toMatchObject({ x: 495, y: 0 });
    const g = org().groups[0], dentro = nodesInside(org(), g);
    expect(dentro.sort()).toEqual(["alejo", "hernan", "nico"]);
    const m = moveItem(org(), "group", "comite", g.x + 10, g.y + 20, dentro);
    expect(m.nodes.find((n) => n.id === "alejo")).toMatchObject({ x: 475, y: 105 });
    expect(m.nodes.find((n) => n.id === "franco")).toMatchObject({ x: 490, y: 380 }); // lo de afuera no se mueve
  });
  it("cambiar el tamaño respeta un mínimo", () => {
    expect(resizeItem(org(), "node", "jhona", 10, 10).nodes.find((n) => n.id === "jhona")).toMatchObject({ w: 60, h: 36 });
  });
  it("las flechas no se duplican, no van de una caja a sí misma y se pueden volver punteadas o quitar", () => {
    const o = org();
    expect(addEdge(o, "franco", "franco")).toBe(o);
    expect(addEdge(o, "alejo", "jhona")).toBe(o);
    const n = addEdge(o, "franco", "lucas", true);
    expect(n.edges.at(-1)).toMatchObject({ from: "franco", to: "lucas", dashed: true });
    expect(toggleEdgeDashed(n, "franco-lucas").edges.at(-1).dashed).toBe(false);
    expect(removeEdge(n, "franco-lucas").edges).toHaveLength(o.edges.length);
  });
  it("al guardar se quitan los renglones vacíos y se completa el tamaño", () => {
    const o = setNodeText(org(), "jhona", "Jhona\n\n  \nCTO", true);
    const p = prepareSave({ ...o, title: "  ", legend: " x " });
    expect(p.nodes.find((n) => n.id === "jhona").lines.map((l) => l.t)).toEqual(["Jhona", "CTO"]);
    expect(p.title).toBe("Organigrama");
    expect(p.legend).toBe("x");
    expect(p).toMatchObject({ width: 1200, height: 580 });
  });
});
