import { describe, it, expect } from "vitest";
import { conciliarCuentas, resumenConciliacion, pagosSinCuenta, filtrarConciliacion, sinMrrReason, KINDS } from "./conciliacion.js";

const acc = (id, name, plan, ids = [], extra = {}) => ({ companyId: id, name, status: "active", ownerEmail: `${name.toLowerCase().replace(/\s/g, "")}@x.com`, plan, stripeCustomerIds: ids, stripeSubscriptionId: null, ...extra });
const cust = (key, name, mrr, email = "") => ({ key, name, mrr, email });
const customers = [cust("stripe:cus_1", "Alfa Inmuebles", 400), cust("stripe:cus_2", "Beta", 0), cust("stripe:cus_3", "Gamma", 0), cust("manual:g", "Delta Propiedades", 300), cust("stripe:cus_9", "Épsilon SA", 100, "eps@x.com")];
const subs = [{ customer_key: "stripe:cus_2", status: "canceled" }, { customer_key: "stripe:cus_3", status: "active" }];

describe("conciliarCuentas", () => {
  const accounts = [
    acc("c1", "Alfa", "SpicyPro", ["cus_1"]),
    acc("c2", "Beta", "SpicyStart", ["cus_2"]),
    acc("c3", "Gamma", "SpicyOne", ["cus_3"]),
    acc("c4", "Delta", "Custom"),
    acc("c5", "Zeta", "SpicyPro", ["cus_77"]),
    acc("c6", "Epsilon", "SpicyPro", [], { ownerEmail: "eps@x.com" }),
  ];
  const rows = conciliarCuentas({ accounts, customers, subs, manualLinks: [{ company_id: "c4", ref: "manual:g" }], stripeLinks: [{ customerId: "cus_1", companyId: "c1" }] });
  const kindOf = (id) => rows.find((r) => r.account.companyId === id).kind;
  it("clasifica cada cuenta", () => {
    expect(["c1", "c2", "c3", "c4", "c5", "c6"].map(kindOf)).toEqual(["ok", "sin_mrr", "sin_mrr", "ok", "stripe_ausente", "sin_stripe"]);
  });
  it("suma el MRR de sus clientes (por Stripe y por vínculo manual)", () => {
    expect(rows.find((r) => r.account.companyId === "c1").mrr).toBe(400);
    expect(rows.find((r) => r.account.companyId === "c4").mrr).toBe(300);
  });
  it("ordena primero lo que hay que revisar y deja lo que está bien al final", () => {
    expect(rows.map((r) => r.kind)).toEqual(["stripe_ausente", "sin_stripe", "sin_mrr", "sin_mrr", "ok", "ok"]);
  });
  it("explica por qué no suma: cancelada vs activa sin clasificar", () => {
    expect(rows.find((r) => r.account.companyId === "c2").reason).toMatch(/cancelada en Stripe/);
    expect(rows.find((r) => r.account.companyId === "c3").reason).toMatch(/Métricas → Planes/);
    expect(sinMrrReason(["x"], [{ customer_key: "x", status: "past_due" }], "SpicyPro")).toMatch(/atrasado/);
    expect(sinMrrReason(["x"], [], "SpicyPro")).toMatch(/sin ninguna suscripción/);
  });
  it("sugiere el cliente de Métricas por email (y no a los que ya tienen dueño)", () => {
    const s = rows.find((r) => r.account.companyId === "c6").suggestions;
    expect(s.map((x) => x.item.key)).toEqual(["stripe:cus_9"]);
    expect(s[0]).toMatchObject({ reason: "Mismo email", strong: true });
    expect(rows.find((r) => r.account.companyId === "c1").suggestions).toEqual([]);
  });
  it("resumen y filtros", () => {
    expect(resumenConciliacion(rows)).toEqual({ total: 6, ok: 2, sin_mrr: 2, stripe_ausente: 1, sin_stripe: 1, revisar: 4 });
    expect(filtrarConciliacion(rows).map((r) => r.account.name)).toEqual(["Zeta", "Epsilon", "Beta", "Gamma"]);
    expect(filtrarConciliacion(rows, { kind: "ok" }).length).toBe(2);
    expect(filtrarConciliacion(rows, { kind: "todas" }).length).toBe(6);
    expect(filtrarConciliacion(rows, { kind: "todas", q: "DELTA" }).map((r) => r.account.name)).toEqual(["Delta"]);
    expect(KINDS.ok.label).toBe("Todo en orden");
  });
  it("las pausadas quedan afuera salvo que se pidan", () => {
    const r2 = conciliarCuentas({ accounts: [acc("p", "Pausada", "SpicyPro", [], { status: "paused" })], customers: [] });
    expect(filtrarConciliacion(r2).length).toBe(0);
    expect(filtrarConciliacion(r2, { paused: true }).length).toBe(1);
  });
  it("entradas vacías no rompen", () => {
    expect(conciliarCuentas()).toEqual([]);
    expect(resumenConciliacion(null).total).toBe(0);
  });
});

describe("pagosSinCuenta", () => {
  it("clientes que pagan y no tienen cuenta: sin Stripe ni vínculo, mayor MRR primero", () => {
    const r = pagosSinCuenta({ customers, stripeLinks: [{ customerId: "cus_1", companyId: "c1" }], manualLinks: [{ kind: "rev_customer", ref: "manual:g", company_id: "c4" }] });
    expect(r.map((c) => c.key)).toEqual(["stripe:cus_9"]);
    expect(pagosSinCuenta({ customers }).map((c) => c.key)).toEqual(["stripe:cus_1", "manual:g", "stripe:cus_9"]);
    expect(pagosSinCuenta()).toEqual([]);
  });
});
