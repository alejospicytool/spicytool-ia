import { describe, it, expect } from "vitest";
import { subMrr, bajasProgramadas, preciosSinClasificarEnUso, preciosARevisarEnUso, avisosMetricas } from "./avisosMetricas.js";

const now = new Date("2026-12-01T15:00:00Z");
const plans = [
  { price_id: "p_saas", name: "Spicy Start", category: "saas", counts_in_mrr: true },
  { price_id: "p_serv", name: "Landing", category: "servicio", counts_in_mrr: false },
  { price_id: "p_nuevo", name: "Pro promo", category: "sin_clasificar", counts_in_mrr: false },
];
const it_ = (priceId, unitAmount, o = {}) => ({ priceId, unitAmount, quantity: 1, interval: "month", intervalCount: 1, ...o });
const sub = (id, key, items, o = {}) => ({ id, customer_key: key, status: "active", currency: "usd", items, discount: null, cancel_at_period_end: false, current_period_end: "2026-12-20T15:00:00Z", ...o });
const customers = [{ key: "stripe:a", name: "Ana", mrr: 200 }, { key: "stripe:b", email: "b@x.com", mrr: 400 }];

describe("subMrr", () => {
  const by = new Map(plans.map((p) => [p.price_id, p]));
  it("suma solo los planes que cuentan, anualiza a mensual y aplica el descuento", () => {
    expect(subMrr(sub("s", "k", [it_("p_saas", 20000)]), by, now)).toBe(200);
    expect(subMrr(sub("s", "k", [it_("p_saas", 120000, { interval: "year" })]), by, now)).toBe(100);   // 1.200 por año = 100 por mes
    expect(subMrr(sub("s", "k", [it_("p_saas", 20000), it_("p_serv", 50000)]), by, now)).toBe(200);
    expect(subMrr(sub("s", "k", [it_("p_saas", 20000)], { discount: { percentOff: 50 } }), by, now)).toBe(100);
    expect(subMrr(sub("s", "k", [it_("p_saas", 20000)], { discount: { percentOff: 50, endsAt: "2026-11-01T00:00:00Z" } }), by, now)).toBe(200); // el descuento ya venció
  });
  it("un plan sin clasificar no suma; otra moneda devuelve null (no se inventa un tipo de cambio)", () => {
    expect(subMrr(sub("s", "k", [it_("p_nuevo", 20000)]), by, now)).toBe(0);
    expect(subMrr(sub("s", "k", [it_("p_saas", 20000)], { currency: "ars" }), by, now)).toBeNull();
  });
});

describe("bajasProgramadas", () => {
  const subs = [
    sub("s1", "stripe:a", [it_("p_saas", 20000)], { cancel_at_period_end: true, current_period_end: "2026-12-07T15:00:00Z" }),
    sub("s2", "stripe:b", [it_("p_saas", 40000)], { cancel_at_period_end: true, current_period_end: "2026-12-03T15:00:00Z" }),
    sub("s3", "stripe:a", [it_("p_saas", 10000)]),                                                  // se renueva: no es una baja programada
    sub("s4", "stripe:b", [it_("p_saas", 10000)], { cancel_at_period_end: true, status: "canceled" }), // ya cancelada: no entra
  ];
  const r = bajasProgramadas({ subs, customers, plans, now });
  it("lista las que se cancelan al final del período, la que vence antes primero, con MRR y total", () => {
    expect(r.count).toBe(2);
    expect(r.items.map((x) => x.id)).toEqual(["s2", "s1"]);
    expect(r.items[0]).toMatchObject({ name: "b@x.com", date: "2026-12-03", days: 2, mrr: 400, vencida: false });
    expect(r.items[1]).toMatchObject({ name: "Ana", date: "2026-12-07", days: 6, mrr: 200 });
    expect(r.mrr).toBe(600);
  });
  it("sin datos no inventa nada", () => { expect(bajasProgramadas()).toEqual({ count: 0, mrr: 0, items: [] }); });
});

describe("preciosSinClasificarEnUso", () => {
  it("solo los precios sin clasificar que tienen suscripciones vivas, con clientes y monto mensual", () => {
    const subs = [
      sub("s1", "stripe:a", [it_("p_nuevo", 30000)]),
      sub("s2", "stripe:b", [it_("p_nuevo", 30000), it_("p_saas", 20000)]),
      sub("s3", "stripe:b", [it_("p_nuevo", 99900)], { status: "canceled" }),                     // cancelada: no cuenta
    ];
    expect(preciosSinClasificarEnUso({ plans, subs })).toEqual([{ priceId: "p_nuevo", name: "Pro promo", customers: 2, monthly: 600, currency: "USD" }]);
  });
  it("un precio sin clasificar que nadie usa no avisa", () => {
    expect(preciosSinClasificarEnUso({ plans, subs: [sub("s", "k", [it_("p_saas", 100)])] })).toEqual([]);
  });
});

describe("preciosARevisarEnUso", () => {
  const conRevisar = [...plans, { price_id: "p_auto", name: "Spicy Pascual", category: "saas", counts_in_mrr: true, por_revisar: true }, { price_id: "p_ok", name: "Ya confirmado", category: "saas", counts_in_mrr: true, por_revisar: false }];
  it("solo los precios nuevos que ya suman como SaaS y nadie confirmó, con su monto mensual", () => {
    const subs = [sub("s1", "stripe:a", [it_("p_auto", 50000)]), sub("s2", "stripe:b", [it_("p_ok", 10000), it_("p_nuevo", 30000)])];
    expect(preciosARevisarEnUso({ plans: conRevisar, subs })).toEqual([{ priceId: "p_auto", name: "Spicy Pascual", customers: 1, monthly: 500, currency: "USD" }]);
  });
  it("sin suscripciones vivas no avisa, y no se mezcla con los sin clasificar", () => {
    expect(preciosARevisarEnUso({ plans: conRevisar, subs: [sub("s", "k", [it_("p_auto", 100)], { status: "canceled" })] })).toEqual([]);
    expect(preciosSinClasificarEnUso({ plans: conRevisar, subs: [sub("s", "k", [it_("p_auto", 100)])] })).toEqual([]);
  });
  it("cuenta en el total de avisos", () => {
    const r = avisosMetricas({ subs: [sub("s1", "stripe:a", [it_("p_auto", 50000)])], customers, plans: conRevisar, now });
    expect(r.revisar).toHaveLength(1); expect(r.total).toBe(1);
  });
});

describe("avisosMetricas", () => {
  it("junta ambos y cuenta cuántas cosas hay para mirar", () => {
    const subs = [sub("s1", "stripe:a", [it_("p_nuevo", 30000)], { cancel_at_period_end: true })];
    const r = avisosMetricas({ subs, customers, plans, now });
    expect(r.bajas.count).toBe(1); expect(r.precios).toHaveLength(1); expect(r.total).toBe(2);
  });
});
