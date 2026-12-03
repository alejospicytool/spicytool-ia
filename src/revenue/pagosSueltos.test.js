import { describe, it, expect } from "vitest";
import { clasificarPagosSueltos, prefillDeSuelto } from "./pagosSueltos.js";

const inv = (o = {}) => ({ invoiceId: "in_1", customerId: "cus_a", customerKey: "stripe:cus_a", name: "Angelo", email: "angelo@x.com", amount: 180, currency: "usd", paidAt: "2026-11-28", description: "spicy-miraglia", url: null, ...o });
const manual = (o = {}) => ({ id: "manual:1", customer_key: "stripe:cus_a", source: "manual", status: "active", items: [{ priceId: "p", unitAmount: 18000, quantity: 1, interval: "month", intervalCount: 1 }], current_period_end: "2026-12-28T03:00:00.000Z", ...o });
const stripeSub = (o = {}) => ({ id: "stripe:sub_1", customer_key: "stripe:cus_a", source: "stripe", status: "active", items: [], current_period_end: null, ...o });

describe("clasificarPagosSueltos", () => {
  it("un pago sin nada cargado queda pendiente", () => {
    const r = clasificarPagosSueltos({ invoices: [inv()] });
    expect(r.items[0].status).toBe("pendiente");
    expect(r.pendientes).toBe(1);
    expect(r.items[0].known).toBe(false);
  });
  it("si ya hay un cobro manual que cubre ese día, figura cargado", () => {
    const r = clasificarPagosSueltos({ invoices: [inv()], customers: [{ key: "stripe:cus_a", email: "angelo@x.com" }], subs: [manual()] });
    expect(r.items[0].status).toBe("cubierto");
    expect(r.items[0].known).toBe(true);
    expect(r.pendientes).toBe(0);
  });
  it("un cobro manual de otro período NO lo cubre", () => {
    const r = clasificarPagosSueltos({ invoices: [inv({ paidAt: "2026-09-10" })], subs: [manual()] });
    expect(r.items[0].status).toBe("pendiente");
  });
  it("el día del pago cuenta y el del vencimiento ya no", () => {
    expect(clasificarPagosSueltos({ invoices: [inv({ paidAt: "2026-11-28" })], subs: [manual()] }).items[0].status).toBe("cubierto");
    expect(clasificarPagosSueltos({ invoices: [inv({ paidAt: "2026-12-28" })], subs: [manual()] }).items[0].status).toBe("pendiente");
  });
  it("un cobro manual anual cubre un pago de varios meses atrás", () => {
    const anual = manual({ items: [{ priceId: "p", unitAmount: 60000, quantity: 1, interval: "month", intervalCount: 12 }], current_period_end: "2027-11-28T03:00:00.000Z" });
    expect(clasificarPagosSueltos({ invoices: [inv({ paidAt: "2026-11-28" })], subs: [anual] }).items[0].status).toBe("cubierto");
  });
  it("si el cliente ya tiene una suscripción activa en Stripe se avisa y no cuenta como pendiente", () => {
    const r = clasificarPagosSueltos({ invoices: [inv()], subs: [stripeSub()] });
    expect(r.items[0].status).toBe("con_suscripcion");
    expect(r.pendientes).toBe(0);
  });
  it("una suscripción cancelada no alcanza", () => {
    expect(clasificarPagosSueltos({ invoices: [inv()], subs: [stripeSub({ status: "canceled" })] }).items[0].status).toBe("pendiente");
  });
  it("encuentra al cliente por mail aunque esté cargado como cliente por fuera", () => {
    const subs = [manual({ customer_key: "manual:abc" })];
    const customers = [{ key: "manual:abc", email: "ANGELO@x.com" }];
    expect(clasificarPagosSueltos({ invoices: [inv()], customers, subs }).items[0].status).toBe("cubierto");
  });
  it("los ocultados salen de la lista y se cuentan aparte", () => {
    const r = clasificarPagosSueltos({ invoices: [inv(), inv({ invoiceId: "in_2" })], dismissed: ["in_2"] });
    expect(r.items.map((i) => i.invoiceId)).toEqual(["in_1"]);
    expect(r.hidden).toBe(1);
  });
  it("ordena: pendientes primero (el más reciente arriba), después los demás", () => {
    const r = clasificarPagosSueltos({ invoices: [inv({ invoiceId: "a", paidAt: "2026-11-01" }), inv({ invoiceId: "b", paidAt: "2026-11-20", customerKey: "stripe:cus_b", email: "b@x.com" }), inv({ invoiceId: "c", paidAt: "2026-11-25", customerKey: "stripe:cus_c", email: "c@x.com" })], subs: [stripeSub({ customer_key: "stripe:cus_c" })] });
    expect(r.items.map((i) => i.invoiceId)).toEqual(["b", "a", "c"]);
  });
});

describe("prefillDeSuelto", () => {
  it("arma el formulario con el cliente de Stripe, el monto, la fecha de pago y 1 mes", () => {
    expect(prefillDeSuelto(inv())).toEqual({ customerKey: "stripe:cus_a", customerName: "Angelo", email: "angelo@x.com", amount: "180", currency: "usd", paidAt: "2026-11-28", months: "1", mode: "period" });
  });
});
