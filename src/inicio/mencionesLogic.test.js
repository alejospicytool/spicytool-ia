import { describe, it, expect } from "vitest";
import { mencionesPendientes, resumenMenciones } from "./mencionesLogic.js";

const NOW = new Date("2026-12-07T15:00:00Z");
const r = (o = {}) => ({ id: "c1", deal_id: "d1", author_id: "otro", author_name: "Hernán", author_email: "h@x.com", body: "mirá\n esto", mentions: ["yo"], created_at: "2026-12-06T10:00:00Z", ...o });

describe("mencionesPendientes", () => {
  it("devuelve lo que me mencionó otra persona, con empresa, quién y texto limpio", () => {
    expect(mencionesPendientes([r()], { meId: "yo", now: NOW, nombres: { d1: "Sol" } })).toEqual([{ id: "c1", dealId: "d1", empresa: "Sol", quien: "Hernán", texto: "mirá esto", creado: "2026-12-06T10:00:00Z" }]);
  });
  it("ignora lo mío, lo que no me nombra y lo de hace más de 14 días", () => {
    const rows = [r({ id: "a", author_id: "yo" }), r({ id: "b", mentions: ["otro"] }), r({ id: "c", created_at: "2026-11-20T10:00:00Z" }), r({ id: "d" })];
    expect(mencionesPendientes(rows, { meId: "yo", now: NOW }).map((x) => x.id)).toEqual(["d"]);
  });
  it("después de marcar como vistas solo quedan las posteriores; el más nuevo va primero", () => {
    const rows = [r({ id: "v", created_at: "2026-12-05T10:00:00Z" }), r({ id: "n1", created_at: "2026-12-06T10:00:00Z" }), r({ id: "n2", created_at: "2026-12-07T09:00:00Z" })];
    expect(mencionesPendientes(rows, { meId: "yo", now: NOW, visto: "2026-12-05T12:00:00Z" }).map((x) => x.id)).toEqual(["n2", "n1"]);
  });
  it("sin datos o sin nombre de negocio no rompe", () => {
    expect(mencionesPendientes(null, { meId: "yo" })).toEqual([]);
    expect(mencionesPendientes([r({ author_name: null, author_email: null })], { meId: "yo", now: NOW })[0]).toMatchObject({ empresa: "un negocio", quien: "Alguien" });
  });
});

describe("resumenMenciones", () => {
  it("singular, plural y nada", () => { expect(resumenMenciones(0)).toBe(""); expect(resumenMenciones(1)).toBe("1 mención sin ver"); expect(resumenMenciones(3)).toBe("3 menciones sin ver"); });
});
