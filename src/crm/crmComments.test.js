import { describe, it, expect } from "vitest";
import { mentionLabels, activeQuery, filterUsers, insertMention, mentionsIn, renderParts, whenShort, addComment, listComments } from "./crmComments.js";

const U = [
  { user_id: "a", email: "alejo@spicytool.net", first_name: "Alejo" },
  { user_id: "b", email: "hernan@spicytool.net", first_name: "Hernán" },
  { user_id: "c", email: "sin@spicytool.net", first_name: null },
  { user_id: "d", email: "ana.perez@x.com", first_name: "Ana María" },
];
const L = mentionLabels(U);

describe("mentionLabels", () => {
  it("usa el nombre sin espacios o, si no hay, el mail", () => {
    expect(L).toEqual({ a: "Alejo", b: "Hernán", c: "sin", d: "AnaMaría" });
  });
  it("si dos comparten nombre, los distingue por el mail", () => {
    const l = mentionLabels([{ user_id: "x", email: "uno@a.com", first_name: "Juan" }, { user_id: "y", email: "dos@a.com", first_name: "juan" }]);
    expect(l).toEqual({ x: "uno", y: "dos" });
  });
});

describe("activeQuery", () => {
  it("detecta la @ que se está escribiendo", () => {
    expect(activeQuery("hola @he", 8)).toEqual({ start: 5, query: "he" });
    expect(activeQuery("@", 1)).toEqual({ start: 0, query: "" });
  });
  it("no es mención si la @ va pegada a una palabra (un mail) o si ya hay un espacio", () => {
    expect(activeQuery("mail a@b", 8)).toBeNull();
    expect(activeQuery("hola @Hernán gracias", 20)).toBeNull();
    expect(activeQuery("sin arroba", 10)).toBeNull();
  });
  it("usa la posición del cursor, no el final", () => {
    expect(activeQuery("@he resto del texto", 3)).toEqual({ start: 0, query: "he" });
  });
});

describe("filterUsers", () => {
  it("busca sin tildes ni mayúsculas y pone primero a quien empieza igual", () => {
    expect(filterUsers(U, L, "hern").map((u) => u.user_id)).toEqual(["b"]);
    expect(filterUsers(U, L, "ANA").map((u) => u.user_id)).toEqual(["d"]);
    expect(filterUsers(U, L, "a").map((u) => u.user_id)[0]).toBe("a");
  });
  it("sin texto muestra a todos (hasta el límite)", () => {
    expect(filterUsers(U, L, "", 2)).toHaveLength(2);
  });
  it("también encuentra por mail", () => {
    expect(filterUsers(U, L, "perez").map((u) => u.user_id)).toEqual(["d"]);
  });
});

describe("insertMention", () => {
  it("reemplaza lo escrito por la etiqueta y deja el cursor después del espacio", () => {
    const q = activeQuery("hola @he y más", 8);
    expect(insertMention("hola @he y más", q, "Hernán", 8)).toEqual({ text: "hola @Hernán  y más", caret: 13 });
  });
});

describe("mentionsIn", () => {
  it("conserva solo a quienes siguen con su @ en el texto", () => {
    expect(mentionsIn("che @Alejo mirá esto", ["a", "b"], L)).toEqual(["a"]);
  });
  it("no confunde un nombre con otro que empieza igual", () => {
    const labs = { x: "Ana", y: "Anabel" };
    expect(mentionsIn("hola @Anabel", ["x", "y"], labs)).toEqual(["y"]);
  });
  it("sin duplicados y sin tildes obligatorias en mayúsculas", () => {
    expect(mentionsIn("@alejo @ALEJO", ["a", "a"], L)).toEqual(["a"]);
  });
  it("una @ dentro de un mail no cuenta", () => {
    expect(mentionsIn("mandalo a juan@Alejo", ["a"], L)).toEqual([]);
  });
});

describe("renderParts", () => {
  it("resalta solo las menciones de personas elegidas", () => {
    expect(renderParts("hola @Alejo y @Pepe", ["a"], L)).toEqual([{ t: "hola ", m: false }, { t: "@Alejo", m: true }, { t: " y @Pepe", m: false }]);
  });
  it("sin menciones devuelve el texto entero", () => {
    expect(renderParts("nada", [], L)).toEqual([{ t: "nada", m: false }]);
  });
  it("las menciones pegadas al inicio también se resaltan", () => {
    expect(renderParts("@Hernán ok", ["b"], L)).toEqual([{ t: "@Hernán", m: true }, { t: " ok", m: false }]);
  });
});

describe("whenShort", () => {
  const now = new Date("2026-12-07T15:00:00Z");
  it("minutos, horas y fecha", () => {
    expect(whenShort("2026-12-07T14:59:40Z", now)).toBe("recién");
    expect(whenShort("2026-12-07T14:30:00Z", now)).toBe("hace 30 min");
    expect(whenShort("2026-12-07T09:00:00Z", now)).toBe("hace 6 h");
    expect(whenShort("2026-12-01T09:00:00Z", now)).toMatch(/dic/);
    expect(whenShort("basura", now)).toBe("");
  });
});

describe("Supabase", () => {
  it("addComment valida vacío y largo antes de llamar a la base", async () => {
    const sb = { from: () => { throw new Error("no debería llamarse"); } };
    expect(await addComment(sb, "d1", "   ", [], null)).toMatch(/Escribí/);
    expect(await addComment(sb, "d1", "x".repeat(4001), [], null)).toMatch(/largo/);
  });
  it("addComment guarda autor y menciones", async () => {
    let row;
    const sb = { from: (t) => ({ insert: async (r) => { row = { t, ...r }; return { error: null }; } }) };
    expect(await addComment(sb, "d1", " hola @Alejo ", ["a"], { email: "nico@spicytool.net", first_name: "Nico" })).toBe("");
    expect(row).toMatchObject({ t: "crm_deal_comments", deal_id: "d1", body: "hola @Alejo", mentions: ["a"], author_email: "nico@spicytool.net", author_name: "Nico" });
    expect(row.id).toMatch(/^cm_/);
  });
  it("addComment devuelve el mensaje de error de la base", async () => {
    const sb = { from: () => ({ insert: async () => ({ error: { message: "nope" } }) }) };
    expect(await addComment(sb, "d1", "hola", [], null)).toBe("nope");
  });
  it("listComments lanza si falla", async () => {
    const sb = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: null, error: new Error("boom") }) }) }) }) };
    await expect(listComments(sb, "d1")).rejects.toThrow("boom");
  });
});
