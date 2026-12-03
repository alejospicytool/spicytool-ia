import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ORG_SEED, cleanOrg } from "./orgData.js";
import OrgChart from "./OrgChart.jsx";
import { routeEdges } from "./orgLayout.js";

describe("organigrama", () => {
  it("el dibujo inicial no pierde nada al limpiarlo", () => {
    const o = cleanOrg(ORG_SEED);
    expect(o.nodes).toHaveLength(ORG_SEED.nodes.length);
    expect(o.edges).toHaveLength(ORG_SEED.edges.length);
    expect(o.groups).toHaveLength(1);
  });
  it("todas las cajas caben en el lienzo y no se pisan entre sí", () => {
    const o = cleanOrg(ORG_SEED);
    for (const n of o.nodes) { expect(n.x).toBeGreaterThanOrEqual(0); expect(n.y).toBeGreaterThanOrEqual(0); expect(n.x + n.w).toBeLessThanOrEqual(o.width); expect(n.y + n.h).toBeLessThanOrEqual(o.height); }
    for (let i = 0; i < o.nodes.length; i++) for (let j = i + 1; j < o.nodes.length; j++) {
      const a = o.nodes[i], b = o.nodes[j];
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} se pisa con ${b.id}`).toBe(false);
    }
  });
  it("cada flecha empieza y termina pegada al borde de una caja", () => {
    const o = cleanOrg(ORG_SEED);
    const borde = (p) => o.nodes.some((n) => p[0] >= n.x - 1 && p[0] <= n.x + n.w + 1 && p[1] >= n.y - 1 && p[1] <= n.y + n.h + 1 && (Math.abs(p[1] - n.y) < 1 || Math.abs(p[1] - (n.y + n.h)) < 1 || Math.abs(p[0] - n.x) < 1 || Math.abs(p[0] - (n.x + n.w)) < 1));
    const rutas = routeEdges(o);
    expect(rutas).toHaveLength(o.edges.length);
    for (const e of rutas) { expect(borde(e.points[0]), `inicio de ${e.id}`).toBe(true); expect(borde(e.points.at(-1)), `fin de ${e.id}`).toBe(true); }
  });
  it("datos rotos no tiran error y se ignora lo que no se puede dibujar", () => {
    const o = cleanOrg({ nodes: [{ id: "a", x: "x" }, { id: "b" }, { nope: 1 }], edges: [{ from: "a", to: "zzz" }, { from: "a", to: "a" }, { from: "a", to: "b", dashed: 1 }, { from: "a", to: "b" }] });
    expect(o.nodes).toHaveLength(2);
    expect(o.edges).toEqual([{ id: "a-b", from: "a", to: "b", dashed: true }]);
    expect(cleanOrg(null).nodes).toEqual([]);
  });
  it("dibuja los nombres, la vacante y la línea punteada", () => {
    const html = renderToStaticMarkup(createElement(OrgChart, { org: cleanOrg(ORG_SEED) }));
    for (const s of ["Alejo Dogliani", "Nicolás Eliceche", "Hernán Racciatti", "Vacante", "Comité de socios", "stroke-dasharray"]) expect(html).toContain(s);
  });
});
