import { describe, it, expect } from "vitest";
import { meetingContent, cleanBlocks, hasBlocks, taggableUsers, emptyNoteForm, formFromNote, formText, buildNotePayload, canSeeNote, sortNotes, filterNotes, fmtDay, noteDay, visibilityInfo, kindInfo, fmtDayLong, switchKind } from "./notesLogic.js";

describe("bloques de reunión", () => {
  it("meetingContent arma un texto solo con los bloques que tienen algo", () => {
    expect(meetingContent({ temas: " Precios ", decisiones: "", proximos: "Mandar propuesta" })).toBe("Temas hablados:\nPrecios\n\nPróximos pasos:\nMandar propuesta");
    expect(meetingContent({})).toBe("");
    expect(meetingContent(null)).toBe("");
  });
  it("cleanBlocks y hasBlocks", () => {
    expect(cleanBlocks({ temas: " a " })).toEqual({ temas: "a", decisiones: "", proximos: "" });
    expect(hasBlocks({ temas: "  " })).toBe(false);
    expect(hasBlocks({ decisiones: "x" })).toBe(true);
  });
});

describe("taggableUsers", () => {
  it("saca a uno mismo y al vendedor (que no ve Notas)", () => {
    const users = [{ user_id: "me", role: "admin" }, { user_id: "a", role: "dev" }, { user_id: "v", role: "vendedor" }, { user_id: "b", role: "editor" }, { role: "dev" }];
    expect(taggableUsers(users, "me").map((u) => u.user_id)).toEqual(["a", "b"]);
    expect(taggableUsers(null, "me")).toEqual([]);
  });
});

describe("formularios", () => {
  it("una nota nueva arranca privada (autor, etiquetados y admins) y con la fecha de hoy", () => {
    const f = emptyNoteForm("reunion", "2026-12-03");
    expect(f).toMatchObject({ kind: "reunion", note_date: "2026-12-03", visibility: "etiquetados", tagged: [] });
  });
  it("formFromNote completa lo que falta en notas viejas", () => {
    const f = formFromNote({ title: "Accesos", content: "x", created_at: "2026-09-29" });
    expect(f).toMatchObject({ kind: "libre", visibility: "todos", tagged: [], content: "x" });
    expect(f.blocks).toEqual({ temas: "", decisiones: "", proximos: "" });
  });
  it("formText junta lo escrito según el tipo", () => {
    expect(formText({ kind: "libre", content: "hola" })).toBe("hola");
    expect(formText({ kind: "reunion", content: "ignorado", blocks: { temas: "a", decisiones: "b", proximos: "" } })).toBe("a\nb\n");
  });
});

describe("buildNotePayload", () => {
  it("pide título, y fecha en las reuniones", () => {
    expect(buildNotePayload({ kind: "libre", title: "  " }, "me").ok).toBe(false);
    expect(buildNotePayload({ kind: "reunion", title: "Reu", note_date: "" }, "me").error).toMatch(/fecha/);
  });
  it("nota libre: guarda el contenido y no tiene bloques", () => {
    const r = buildNotePayload({ kind: "libre", title: " Accesos  CRM ", note_date: "2026-12-03", visibility: "todos", tagged: [], content: " hola ", blocks: { temas: "x" } }, "me");
    expect(r.value).toEqual({ title: "Accesos CRM", kind: "libre", note_date: "2026-12-03", visibility: "todos", tagged_user_ids: [], blocks: null, content: "hola" });
  });
  it("reunión: guarda los bloques y el texto completo; saca duplicados y al autor de los etiquetados", () => {
    const r = buildNotePayload({ kind: "reunion", title: "Reu con Joaco", note_date: "2026-12-03", visibility: "etiquetados", tagged: ["a", "b", "a", "me"], content: "viejo", blocks: { temas: "Roadmap", decisiones: "", proximos: "" } }, "me");
    expect(r.value.tagged_user_ids).toEqual(["a", "b"]);
    expect(r.value.blocks).toEqual({ temas: "Roadmap", decisiones: "", proximos: "" });
    expect(r.value.content).toBe("Temas hablados:\nRoadmap");
  });
  it("reunión sin nada escrito: sin bloques ni contenido", () => {
    const r = buildNotePayload({ kind: "reunion", title: "Reu", note_date: "2026-12-03", visibility: "privada", tagged: [], blocks: {} }, "me");
    expect(r.value.blocks).toBeNull();
    expect(r.value.content).toBeNull();
  });
});

describe("canSeeNote (misma regla que la base)", () => {
  const n = (visibility, tagged = []) => ({ author_id: "au", visibility, tagged_user_ids: tagged });
  it("el autor y los admins siempre la ven", () => {
    expect(canSeeNote(n("privada"), "au", false)).toBe(true);
    expect(canSeeNote(n("privada"), "x", true)).toBe(true);
  });
  it("privada: nadie más; etiquetados: solo los etiquetados; todos: todos", () => {
    expect(canSeeNote(n("privada", ["t"]), "t", false)).toBe(false);
    expect(canSeeNote(n("etiquetados", ["t"]), "t", false)).toBe(true);
    expect(canSeeNote(n("etiquetados", ["t"]), "o", false)).toBe(false);
    expect(canSeeNote(n("todos"), "o", false)).toBe(true);
    expect(canSeeNote(null, "o", true)).toBe(false);
  });
});

describe("orden y filtros", () => {
  const notes = [
    { id: "vieja", title: "Accesos", content: "url del CRM", author_id: "a", kind: "libre", note_date: "2026-09-29", updated_at: "2026-11-01T10:00:00Z" },
    { id: "reu1", title: "Reu Joaco", content: "Temas hablados:\nroadmap", author_id: "a", kind: "reunion", note_date: "2026-12-03", tagged_user_ids: ["j"], updated_at: "2026-12-03T10:00:00Z" },
    { id: "reu2", title: "Reu Lucas", author_id: "b", kind: "reunion", note_date: "2026-12-03", tagged_user_ids: [], updated_at: "2026-12-03T15:00:00Z" },
    { id: "sinfecha", title: "Sin fecha", author_id: "a", created_at: "2026-10-10T12:00:00Z", updated_at: "2026-10-10T12:00:00Z" },
  ];
  it("sortNotes: por fecha de la nota y a igual fecha la última editada; si no tiene fecha, la de creación", () => {
    expect(sortNotes(notes).map((x) => x.id)).toEqual(["reu2", "reu1", "sinfecha", "vieja"]);
    expect(noteDay(notes[3])).toBe("2026-10-10");
  });
  it("filtra por tipo, persona (autor o etiquetada), fechas y texto", () => {
    const ids = (o) => filterNotes(notes, o).map((x) => x.id);
    expect(ids({ kind: "reunion" })).toEqual(["reu1", "reu2"]);
    expect(ids({ kind: "libre" })).toEqual(["vieja", "sinfecha"]);
    expect(ids({ personId: "j" })).toEqual(["reu1"]);
    expect(ids({ personId: "b" })).toEqual(["reu2"]);
    expect(ids({ from: "2026-10-01", to: "2026-11-30" })).toEqual(["sinfecha"]);
    expect(ids({ q: "ROADMAP" })).toEqual(["reu1"]);
    expect(ids({ q: "crm" })).toEqual(["vieja"]);
  });
});

describe("etiquetas", () => {
  it("fmtDay, visibilityInfo y kindInfo", () => {
    expect(fmtDay("2026-12-03")).toBe("03/12/2026");
    expect(fmtDay(null)).toBe("");
    expect(visibilityInfo("privada").emoji).toBe("🔒");
    expect(visibilityInfo("rara").key).toBe("todos");
    expect(kindInfo("reunion").label).toBe("Reunión");
    expect(kindInfo(undefined).key).toBe("libre");
  });
});

describe("fecha corta y cambio de tipo", () => {
  it("fmtDayLong", () => {
    expect(fmtDayLong("2026-12-03")).toBe("3 dic 2026");
    expect(fmtDayLong("2026-11-30")).toBe("30 nov 2026");
    expect(fmtDayLong("")).toBe("");
  });
  it("libre → reunión: el texto pasa a Temas hablados y no se pierde", () => {
    const f = switchKind({ kind: "libre", title: "x", content: "- punto 1\n- punto 2", blocks: { temas: "", decisiones: "", proximos: "" } }, "reunion");
    expect(f.kind).toBe("reunion");
    expect(f.blocks.temas).toBe("- punto 1\n- punto 2");
  });
  it("reunión → libre: los bloques vuelven a texto corrido; si no hay bloques queda el contenido", () => {
    expect(switchKind({ kind: "reunion", content: "", blocks: { temas: "A", decisiones: "B", proximos: "" } }, "libre").content).toBe("Temas hablados:\nA\n\nDecisiones:\nB");
    expect(switchKind({ kind: "reunion", content: "viejo", blocks: { temas: "", decisiones: "", proximos: "" } }, "libre").content).toBe("viejo");
  });
  it("mismo tipo: no cambia nada", () => {
    const f = { kind: "libre", content: "z" };
    expect(switchKind(f, "libre")).toBe(f);
  });
});
