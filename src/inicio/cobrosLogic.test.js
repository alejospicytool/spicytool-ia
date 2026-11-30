import { describe, it, expect } from "vitest";
import { cobrosRechazados, diasLabel } from "./cobrosLogic.js";

const now = new Date("2026-11-30T20:00:00Z");
const f = (id, key, first, over = {}) => ({ invoice_id: id, customer_key: key, status: "open", kind: "invoice", amount_due: 300, currency: "usd", attempt_count: 1, failure_code: "insufficient_funds", first_failed_at: first, last_failed_at: first, ...over });
const customers = [{ key: "stripe:a", name: "Sacha", mrr: 300 }, { key: "stripe:b", email: "b@x.com", mrr: 0 }, { key: "stripe:muerto", name: "Viejo", mrr: 0 }];
const subs = [{ customer_key: "stripe:a", status: "past_due" }, { customer_key: "stripe:muerto", status: "canceled" }];

describe("cobrosRechazados (Inicio)", () => {
  it("facturas de clientes con suscripción viva + cobros sin factura recientes; las facturas de clientes dados de baja no entran", () => {
    const failures = [
      f("in_a", "stripe:a", "2026-11-11T10:00:00Z"),
      f("in_viejo", "stripe:muerto", "2026-08-01T10:00:00Z"),
      f("ch_b", "stripe:b", "2026-11-30T17:10:00Z", { kind: "charge", amount_due: 200, failure_code: "do_not_honor" }),
    ];
    const r = cobrosRechazados({ failures, customers, subs, now });
    expect(r.count).toBe(2);
    expect(r.items.map((x) => x.id)).toEqual(["ch_b", "in_a"]);                       // lo más reciente primero
    expect(r.items[0]).toMatchObject({ name: "b@x.com", amount: 200, currency: "USD", reason: "El banco no autorizó", days: 0, charge: true });
    expect(r.items[1]).toMatchObject({ name: "Sacha", reason: "Fondos insuficientes", days: 19, charge: false });
  });
  it("lo ya resuelto no entra; sin datos devuelve 0", () => {
    expect(cobrosRechazados({ failures: [f("in_a", "stripe:a", "2026-11-11T10:00:00Z", { status: "recovered" })], customers, subs, now }).count).toBe(0);
    expect(cobrosRechazados()).toEqual({ count: 0, items: [] });
  });
  it("un cobro sin factura de hace más de 30 días ya es historia vieja", () => {
    const r = cobrosRechazados({ failures: [f("ch_v", "stripe:b", "2026-09-01T10:00:00Z", { kind: "charge" })], customers, subs, now });
    expect(r.count).toBe(0);
  });
  it("etiqueta de días", () => { expect([diasLabel(0), diasLabel(1), diasLabel(5)]).toEqual(["hoy", "hace 1 día", "hace 5 días"]); });
});
