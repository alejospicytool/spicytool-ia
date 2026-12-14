import { describe, it, expect } from "vitest";
import { companyOfRevCustomer, revCustomersSummary, autoRevCustomers, stripeKeyOf, nameTokens, nameScore, suggestRevCustomers, suggestDeals, suggestTicketClients, dealIdsOfCompany, ticketsOfCompany, ticketsOpen, totalMrr, subLine, subStatusInfo, stageName, refsOf, linkOf, clientOptions, linkStatus, companyOfTicketName, taskClientPatch, tasksOfCompany, sortCompanyTasks, clientsInTasks, filterTasksByClient, NO_CLIENT } from "./cliente360Logic.js";

const co = { company_id: "c1", company_name: "Terra Pueblo Inmobiliaria", contact_name: "Marcos Gil", contact_email: "marcos@terra.com", contact_phone: "+54 9 351 555-0000" };

describe("nombres parecidos", () => {
  it("ignora palabras genéricas, tildes y mayúsculas", () => {
    expect(nameTokens("Inmobiliaria Terra-Pueblo S.R.L.")).toEqual(["terra", "pueblo"]);
    expect(nameTokens("Propiedades Ñandú")).toEqual(["nandu"]);
  });
  it("puntaje: comparten las palabras del nombre más corto", () => {
    expect(nameScore("Terra Pueblo", "TERRA PUEBLO Inmobiliaria")).toBe(1);
    expect(nameScore("Terra Pueblo", "Terra Norte")).toBe(0.5);
    expect(nameScore("Inmobiliaria", "Propiedades")).toBe(0); // sin palabras útiles no hay coincidencia
    expect(nameScore("", "Terra")).toBe(0);
  });
});

describe("sugerencias de pagos (Métricas)", () => {
  const customers = [
    { key: "stripe:a", name: "Otra persona", email: "MARCOS@terra.com", mrr: 100 },
    { key: "stripe:b", name: "Terra Pueblo SRL", email: "x@y.com", mrr: 400 },
    { key: "stripe:c", name: "Casa Sur", email: "c@d.com", mrr: 50 },
    { key: "stripe:d", name: "Terra Pueblo", email: "z@z.com", mrr: 200 },
  ];
  it("mismo email primero (aunque cambien mayúsculas), después nombre parecido; sin mezclar a los que no tienen nada que ver", () => {
    const r = suggestRevCustomers(co, customers, []);
    expect(r.map((x) => [x.item.key, x.reason])).toEqual([["stripe:a", "Mismo email"], ["stripe:b", "Nombre parecido"], ["stripe:d", "Nombre parecido"]]);
  });
  it("también usa otros emails de la cuenta (el del dueño en Spicytool)", () => {
    expect(suggestRevCustomers({ ...co, contact_email: "" }, customers, [], ["Z@z.com"]).some((x) => x.item.key === "stripe:d" && x.reason === "Mismo email")).toBe(true);
  });
  it("no sugiere a quien ya está vinculado a alguna cuenta (esta u otra)", () => {
    const links = [{ company_id: "c9", kind: "rev_customer", ref: "stripe:a" }, { company_id: "c1", kind: "rev_customer", ref: "stripe:b" }];
    expect(suggestRevCustomers(co, customers, links).map((x) => x.item.key)).toEqual(["stripe:d"]);
  });
});

describe("sugerencias de deals y tickets", () => {
  const deals = [{ id: "d1", data: { empresa: "Terra Pueblo", contacto: "Marcos", telefono: "351 5550000" } }, { id: "d2", data: { empresa: "Otra", contacto: "Pepe", telefono: "+54 9 351 555-0000" } }, { id: "d3", data: { empresa: "Casa Sur" } }];
  it("deals: mismo teléfono (fuerte) o nombre parecido", () => {
    expect(suggestDeals(co, deals, []).map((x) => [x.item.id, x.reason])).toEqual([["d1", "Mismo teléfono"], ["d2", "Mismo teléfono"]]);
    expect(suggestDeals({ ...co, contact_phone: "" }, deals, []).map((x) => [x.item.id, x.reason])).toEqual([["d1", "Nombre parecido"]]);
    expect(suggestDeals(co, deals, [{ kind: "crm_deal", ref: "d2", company_id: "c9" }]).map((x) => x.item.id)).toEqual(["d1"]);
  });
  it("tickets: agrupa por el texto exacto del cliente, cuenta y no repite los vinculados", () => {
    const tickets = [{ client_name: "Terra Pueblo" }, { client_name: "Terra Pueblo" }, { client_name: "terra pueblo srl" }, { client_name: "Casa Sur" }, { client_name: "" }];
    const r = suggestTicketClients(co, tickets, []);
    expect(r.map((x) => [x.item.name, x.item.count])).toEqual([["Terra Pueblo", 2], ["terra pueblo srl", 1]]);
    expect(suggestTicketClients(co, tickets, [{ kind: "ticket_client", ref: "Terra Pueblo", company_id: "c1" }]).map((x) => x.item.name)).toEqual(["terra pueblo srl"]);
  });
});

describe("lo que ya está vinculado", () => {
  const links = [{ company_id: "c1", kind: "crm_deal", ref: "d1" }, { company_id: "c1", kind: "ticket_client", ref: "Terra Pueblo" }, { company_id: "c2", kind: "ticket_client", ref: "Otro" }];
  it("refs y vínculo puntual", () => {
    expect(refsOf(links, "c1", "crm_deal")).toEqual(["d1"]);
    expect(linkOf(links, "c1", "ticket_client", "Terra Pueblo")).toBe(links[1]);
    expect(linkOf(links, "c2", "ticket_client", "Terra Pueblo")).toBeNull();
  });
  it("deals de la cuenta: los vinculados a mano más los del onboarding vinculado (sin repetir)", () => {
    const onb = [{ spicy_company_id: "c1", deal_id: "d7" }, { spicy_company_id: "c1", deal_id: "d1" }, { spicy_company_id: "c2", deal_id: "d9" }, { spicy_company_id: "c1", deal_id: null }];
    expect(dealIdsOfCompany(links, onb, "c1")).toEqual(["d1", "d7"]);
  });
  it("tickets de la cuenta por nombre vinculado, los más nuevos primero; abiertos = no cerrados", () => {
    const tickets = [{ id: 1, client_name: "Terra Pueblo ", status: "Inicio", created_at: "2026-11-01" }, { id: 2, client_name: "Terra Pueblo", status: "Solucionado", created_at: "2026-11-10" }, { id: 3, client_name: "Otro", status: "Inicio", created_at: "2026-11-11" }];
    const l = ticketsOfCompany(tickets, links, "c1");
    expect(l.map((t) => t.id)).toEqual([2, 1]);
    expect(ticketsOpen(l).map((t) => t.id)).toEqual([1]);
  });
});

describe("pagos", () => {
  it("MRR total (números como texto también) y línea de suscripción", () => {
    expect(totalMrr([{ mrr: "400.00" }, { mrr: 100 }, { mrr: null }])).toBe(500);
    expect(subLine({ currency: "usd", items: [{ unitAmount: 40000, quantity: 1, interval: "month", intervalCount: 1 }] })).toBe("USD 400 / mes");
    expect(subLine({ currency: "usd", items: [{ unitAmount: 99000, quantity: 1, interval: "year", intervalCount: 1 }] })).toBe("USD 990 / año");
    expect(subLine({ currency: "usd", items: [{ unitAmount: 1000, quantity: 2, interval: "month", intervalCount: 3 }] })).toBe("USD 20 cada 3 meses");
    expect(subLine({ items: [] })).toBe("—");
    expect(subLine(null)).toBe("—");
  });
  it("estado de suscripción y nombre de etapa", () => {
    expect(subStatusInfo("past_due")).toEqual({ label: "Pago atrasado", tone: "red" });
    expect(subStatusInfo("rara")).toEqual({ label: "rara", tone: "muted" });
    expect(stageName([{ id: "won", name: "Ganado" }], "won")).toBe("Ganado");
    expect(stageName([], "x")).toBe("x");
  });
});

describe("selector de cliente para tickets", () => {
  const f = [
    { company_id: "c1", company_name: "Terra Pueblo", contact_name: "Marcos Gil", contact_email: "marcos@terra.com" },
    { company_id: "c2", company_name: "Casa Terra Sur", contact_name: "Ana", contact_email: "a@x.com" },
    { company_id: "c3", company_name: "Álamo Propiedades", contact_name: "Luis", contact_email: "l@y.com" },
    { company_id: "c4", company_name: "Terraza Norte", contact_name: "", contact_email: "", baja_en: "2026-11-01" },
  ];
  it("sin texto: los primeros por nombre, sin los dados de baja", () => {
    expect(clientOptions(f, "").map((r) => r.company_id)).toEqual(["c3", "c2", "c1"]);
  });
  it("busca por empresa, dueño o email, sin tildes ni mayúsculas; los que empiezan igual primero", () => {
    expect(clientOptions(f, "terra").map((r) => r.company_id)).toEqual(["c1", "c2"]);
    expect(clientOptions(f, "alamo").map((r) => r.company_id)).toEqual(["c3"]);
    expect(clientOptions(f, "MARCOS").map((r) => r.company_id)).toEqual(["c1"]);
    expect(clientOptions(f, "l@y").map((r) => r.company_id)).toEqual(["c3"]);
    expect(clientOptions(f, "zzz")).toEqual([]);
  });
  it("respeta el límite y tolera datos vacíos", () => {
    expect(clientOptions(f, "", 2)).toHaveLength(2);
    expect(clientOptions(undefined, "x")).toEqual([]);
  });
  it("estado del vínculo nombre → cuenta", () => {
    const links = [{ kind: "ticket_client", ref: "Terra Pueblo", company_id: "c1" }, { kind: "crm_deal", ref: "Otro", company_id: "c9" }];
    expect(linkStatus(links, "c1", "Terra Pueblo")).toBe("ok");
    expect(linkStatus(links, "c2", "Terra Pueblo")).toBe("conflict");
    expect(linkStatus(links, "c2", "Casa Terra Sur")).toBe("create");
    expect(linkStatus(links, "c9", "Otro")).toBe("create"); // un vínculo de deal no cuenta como nombre de ticket
  });
  it("la cuenta de un nombre de ticket ya vinculado", () => {
    const links = [{ kind: "ticket_client", ref: "Terra Pueblo", company_id: "c1" }];
    expect(companyOfTicketName(links, " Terra Pueblo ")).toBe("c1");
    expect(companyOfTicketName(links, "Otro")).toBeNull();
    expect(companyOfTicketName(links, "")).toBeNull();
  });
});

describe("pagos que se unen solos por el cliente de Stripe", () => {
  const customers = [{ key: "stripe:cus_1", name: "A" }, { key: "stripe:cus_2", name: "B" }, { key: "stripe:cus_3", name: "C" }, { key: "manual:x", name: "M" }];
  const users = [
    { email: "owner@x.com", companies: ["c1"], stripe: { customerId: "cus_1" } },
    { email: "otro@x.com", companies: ["c1"], stripe: { customerId: "cus_2" } },
    { email: "colab@x.com", companies: ["c9"], companiesWhereICollaborate: ["c1"], stripe: { customerId: "cus_3" } },
    { email: "sin@x.com", companies: ["c1"], stripe: { customerId: null } },
  ];
  it("stripeKeyOf arma la clave de Métricas", () => {
    expect(stripeKeyOf("cus_1")).toBe("stripe:cus_1");
    expect(stripeKeyOf(null)).toBe("");
  });
  it("une los clientes de Stripe de los usuarios de la cuenta, sin los colaboradores", () => {
    const r = autoRevCustomers(users, "c1", customers);
    expect(r.map((x) => [x.customer.key, x.via])).toEqual([["stripe:cus_1", "owner@x.com"], ["stripe:cus_2", "otro@x.com"]]);
  });
  it("sin datos de Spicytool, sin usuarios o sin company no une nada", () => {
    expect(autoRevCustomers([], "c1", customers)).toEqual([]);
    expect(autoRevCustomers(null, "c1", customers)).toEqual([]);
    expect(autoRevCustomers(users, "", customers)).toEqual([]);
    expect(autoRevCustomers(users, "c1", null)).toEqual([]);
  });
});

describe("cuenta de Spicytool de un cliente de Métricas", () => {
  const stripe = [{ customerId: "cus_1", companyId: "c1", companyName: "Alfa" }, { customerId: "cus_2", companyId: "c2", companyName: "" }];
  const manual = [{ kind: "rev_customer", ref: "manual:x", company_id: "c3" }, { kind: "rev_customer", ref: "stripe:cus_9", company_id: "c9" }];
  it("por el cliente de Stripe (exacto) y, si no, por el vínculo a mano", () => {
    expect(companyOfRevCustomer("stripe:cus_1", stripe, manual)).toEqual({ companyId: "c1", companyName: "Alfa", via: "auto" });
    expect(companyOfRevCustomer("manual:x", stripe, manual)).toEqual({ companyId: "c3", companyName: "", via: "manual" });
    expect(companyOfRevCustomer("stripe:cus_9", stripe, manual)).toMatchObject({ companyId: "c9", via: "manual" });
  });
  it("lo automático gana sobre el vínculo a mano; sin nada, null", () => {
    expect(companyOfRevCustomer("stripe:cus_1", stripe, [{ kind: "rev_customer", ref: "stripe:cus_1", company_id: "otra" }]).companyId).toBe("c1");
    expect(companyOfRevCustomer("stripe:cus_7", stripe, manual)).toBeNull();
    expect(companyOfRevCustomer("manual:y", stripe, manual)).toBeNull();
    expect(companyOfRevCustomer("", null, null)).toBeNull();
  });
  it("revCustomersSummary cuenta automáticos, a mano y sin cuenta", () => {
    expect(revCustomersSummary(["stripe:cus_1", "stripe:cus_2", "manual:x", "stripe:cus_7", "manual:y"], stripe, manual)).toEqual({ auto: 2, manual: 1, sin: 2 });
    expect(revCustomersSummary(null, null, null)).toEqual({ auto: 0, manual: 0, sin: 0 });
  });
});

describe("tareas con cliente", () => {
  it("arma el cambio: las dos columnas juntas o las dos vacías", () => {
    expect(taskClientPatch(" Sol ", 12)).toEqual({ company_id: "12", company_name: "Sol" });
    expect(taskClientPatch("", null)).toEqual({ company_id: null, company_name: null });
    expect(taskClientPatch("Sol", null)).toEqual({ company_id: null, company_name: null });
    expect(taskClientPatch("  ", "c1")).toEqual({ company_id: null, company_name: null });
  });
  it("separa las tareas de un cliente y las ordena", () => {
    const t = [
      { id: 1, company_id: "c1", stage: "Finalizado", end_date: "2026-12-01", title: "a" },
      { id: 2, company_id: "c1", stage: "En Curso", end_date: "2026-12-20", title: "b" },
      { id: 3, company_id: "c2", stage: "En Curso", end_date: "2026-12-05", title: "c" },
      { id: 4, company_id: "c1", stage: "Sin Empezar", end_date: "2026-12-10", title: "d" },
      { id: 5, company_id: null, stage: "Sin Empezar", end_date: "2026-12-10", title: "e" },
      { id: 6, company_id: "c1", stage: "Archivado", end_date: "2026-12-08", title: "f" },
    ];
    expect(tasksOfCompany(t, "c1").map((x) => x.id)).toEqual([1, 2, 4, 6]);
    expect(sortCompanyTasks(tasksOfCompany(t, "c1")).map((x) => x.id)).toEqual([4, 2, 6, 1]);
    expect(tasksOfCompany(t, null)).toEqual([]);
    expect(tasksOfCompany(t, "zzz")).toEqual([]);
  });
});

describe("filtro de tareas por cliente", () => {
  const t = [
    { id: 1, company_id: "c2", company_name: "Zeta" }, { id: 2, company_id: "c1", company_name: "alfa" },
    { id: 3, company_id: "c2", company_name: "Zeta" }, { id: 4, company_id: null, company_name: null },
  ];
  it("lista los clientes con su cantidad, por nombre y sin contar las internas", () => {
    expect(clientsInTasks(t)).toEqual([{ id: "c1", name: "alfa", count: 1 }, { id: "c2", name: "Zeta", count: 2 }]);
    expect(clientsInTasks([])).toEqual([]);
  });
  it("filtra por cliente, solo internas o todo", () => {
    expect(filterTasksByClient(t, "c2").map((x) => x.id)).toEqual([1, 3]);
    expect(filterTasksByClient(t, NO_CLIENT).map((x) => x.id)).toEqual([4]);
    expect(filterTasksByClient(t, "").map((x) => x.id)).toEqual([1, 2, 3, 4]);
    expect(filterTasksByClient(t, "nada")).toEqual([]);
  });
});

describe("clientOptions con clientes de baja", () => {
  const rows = [{ company_id: "a", company_name: "Activa SA" }, { company_id: "b", company_name: "Baja SRL", baja_en: "2026-11-27" }];
  it("por defecto no ofrece a los de baja (tickets); con withBaja sí (tareas)", () => {
    expect(clientOptions(rows, "").map((o) => o.company_id)).toEqual(["a"]);
    expect(clientOptions(rows, "", 8, true).map((o) => o.company_id)).toEqual(["a", "b"]);
    expect(clientOptions(rows, "baja", 8, true).map((o) => o.company_id)).toEqual(["b"]);
    expect(clientOptions(rows, "baja")).toEqual([]);
  });
});
