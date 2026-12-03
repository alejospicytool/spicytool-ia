import { describe, it, expect } from "vitest";
import { periodoRango, cobrosManuales, cobrosDelPeriodo, resumenCobros, resumenPorTipo, cobrosCsv } from "./cobrosCobrados.js";

const NOW = new Date("2026-12-03T15:00:00Z");
describe("periodoRango", () => {
  it("este mes, mes pasado, 3 meses y año, en fechas de Buenos Aires", () => {
    expect(periodoRango("mes", NOW)).toEqual({ from: "2026-12-01", to: "2026-12-03" });
    expect(periodoRango("mes_pasado", NOW)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodoRango("3m", NOW)).toEqual({ from: "2026-09-03", to: "2026-12-03" });
    expect(periodoRango("anio", NOW)).toEqual({ from: "2026-01-01", to: "2026-12-03" });
    expect(periodoRango("custom", NOW)).toBeNull();
  });
  it("mes pasado en enero cae en diciembre del año anterior", () => {
    expect(periodoRango("mes_pasado", new Date("2027-01-10T15:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});

const doc = (o = {}) => ({ id: "manual:1", source: "manual", status: "active", currency: "usd", customerKey: "manual:c1", items: [{ unitAmount: 72000, intervalCount: 12, interval: "month" }], currentPeriodEnd: "2027-11-20T03:00:00.000Z", ...o });
const customers = [{ key: "manual:c1", name: "Inmo Sur", email: "sur@x.com" }, { key: "stripe:cus_a", name: "Angelo", email: "a@x.com" }];

describe("cobrosManuales", () => {
  it("el día de pago es el vencimiento menos los meses cubiertos, con el monto total pagado", () => {
    const r = cobrosManuales({ audit: [{ subscription_id: "manual:1", after: doc() }], customers });
    expect(r).toEqual([expect.objectContaining({ id: "manual:manual:1", paidAt: "2026-11-20", amount: 720, currency: "usd", name: "Inmo Sur", description: "Cobro manual de 12 meses", kind: "manual" })]);
  });
  it("una edición del mismo cobro no lo duplica: manda la última grabación", () => {
    const audit = [{ subscription_id: "manual:1", after: doc() }, { subscription_id: "manual:1", after: doc({ items: [{ unitAmount: 60000, intervalCount: 12 }] }) }];
    const r = cobrosManuales({ audit, customers });
    expect(r.length).toBe(1);
    expect(r[0].amount).toBe(600);
  });
  it("un cobro renovado (reemplazado) cuenta; uno quitado a mano no", () => {
    const reemplazado = [{ subscription_id: "manual:1", after: doc() }, { subscription_id: "manual:1", after: doc({ status: "canceled", cancelReason: "reemplazado", currentPeriodEnd: null }) }];
    expect(cobrosManuales({ audit: reemplazado, customers }).length).toBe(1);
    const quitado = [{ subscription_id: "manual:1", after: doc() }, { subscription_id: "manual:1", after: doc({ status: "canceled", currentPeriodEnd: null }) }];
    expect(cobrosManuales({ audit: quitado, customers }).length).toBe(0);
  });
  it("toma los de la tabla de suscripciones aunque no tengan auditoría, y ignora los de Stripe y los mensuales sin vencimiento", () => {
    const subs = [{ id: "manual:2", source: "manual", status: "active", currency: "usd", items: [{ unitAmount: 9000, intervalCount: 1 }], customer_key: "manual:c1", current_period_end: "2026-12-28T03:00:00.000Z" },
      { id: "stripe:sub_1", source: "stripe", status: "active", items: [], customer_key: "stripe:cus_a", current_period_end: "2026-12-28T03:00:00.000Z" },
      { id: "manual:3", source: "manual", status: "active", items: [{ unitAmount: 5000, intervalCount: 1 }], customer_key: "manual:c1", current_period_end: null }];
    const r = cobrosManuales({ subs, customers });
    expect(r.map((x) => [x.id, x.paidAt, x.amount])).toEqual([["manual:manual:2", "2026-11-28", 90]]);
  });
});

const sp = (o = {}) => ({ chargeId: "ch_1", paidAt: "2026-11-28", customerKey: "stripe:cus_a", name: "Angelo", email: "a@x.com", amount: 180, refunded: 0, currency: "usd", kind: "directo", description: "Alta", receiptUrl: "https://r", disputed: false, ...o });
const man = (o = {}) => ({ id: "manual:x", source: "manual", kind: "manual", paidAt: "2026-11-20", customerKey: "manual:c1", name: "Inmo Sur", email: "sur@x.com", amount: 720, refunded: 0, currency: "usd", description: "Cobro manual de 12 meses", ...o });

describe("cobrosDelPeriodo", () => {
  it("junta Stripe y manuales, más reciente primero, y respeta el rango de fechas de los manuales", () => {
    const { rows } = cobrosDelPeriodo({ stripe: [sp()], manuales: [man(), man({ id: "manual:old", paidAt: "2026-10-01" })], from: "2026-11-01", to: "2026-11-30" });
    expect(rows.map((r) => r.id)).toEqual(["ch_1", "manual:x"]);
  });
  it("un manual que es el mismo pago que ya figura en Stripe no se suma dos veces (cargado desde el cliente de Stripe o con el mismo monto)", () => {
    const desdeStripe = man({ customerKey: "stripe:cus_a", email: "a@x.com", amount: 150, paidAt: "2026-11-28" });
    const mismoMonto = man({ id: "manual:y", customerKey: "manual:z", email: "a@x.com", amount: 180, paidAt: "2026-11-29" });
    const otroMonto = man({ id: "manual:w", customerKey: "manual:z", email: "a@x.com", amount: 500, paidAt: "2026-11-28" });
    const r = cobrosDelPeriodo({ stripe: [sp()], manuales: [desdeStripe, mismoMonto, otroMonto], from: "2026-11-01", to: "2026-11-30" });
    expect(r.duplicados).toBe(2);
    expect(r.rows.map((x) => x.id)).toEqual(["ch_1", "manual:w"]);
  });
  it("filtra por fuente y por texto", () => {
    const base = { stripe: [sp()], manuales: [man()], from: "2026-11-01", to: "2026-11-30" };
    expect(cobrosDelPeriodo({ ...base, fuente: "stripe" }).rows.map((r) => r.source)).toEqual(["stripe"]);
    expect(cobrosDelPeriodo({ ...base, fuente: "manual" }).rows.map((r) => r.source)).toEqual(["manual"]);
    expect(cobrosDelPeriodo({ ...base, q: "ANGELO" }).rows.length).toBe(1);
    expect(cobrosDelPeriodo({ ...base, q: "nadie" }).rows.length).toBe(0);
  });
});

describe("resumenCobros", () => {
  it("suma bruto, devuelto y neto en USD y deja las otras monedas aparte", () => {
    const rows = [{ amount: 100, refunded: 20, currency: "usd", kind: "directo" }, { amount: 50, refunded: 0, currency: "usd", kind: "suscripcion" }, { amount: 9000, refunded: 0, currency: "ars", kind: "factura" }];
    const r = resumenCobros(rows);
    expect(r.count).toBe(3);
    expect(r.usd).toEqual({ currency: "usd", count: 2, gross: 150, refunded: 20, net: 130 });
    expect(r.otras).toEqual([{ currency: "ars", count: 1, gross: 9000, refunded: 0, net: 9000 }]);
    expect(resumenPorTipo(rows)).toEqual({ directo: 80, suscripcion: 50 });
    expect(resumenCobros([]).usd.net).toBe(0);
  });
});

describe("cobrosCsv", () => {
  it("separador ;, decimales con coma, fecha dd/mm/aaaa y BOM", () => {
    const csv = cobrosCsv([{ ...sp(), id: "ch_1", source: "stripe", amount: 180.5, description: 'Alta "Pro"; extra' }]);
    const [head, line] = csv.replace("﻿", "").split("\r\n");
    expect(csv.startsWith("﻿")).toBe(true);
    expect(head).toBe("Fecha;Cliente;Email;Tipo;Fuente;Monto;Devuelto;Neto;Moneda;Detalle");
    expect(line).toBe('28/11/2026;Angelo;a@x.com;Cobro directo;Stripe;180,5;0;180,5;USD;"Alta ""Pro""; extra"');
  });
});
