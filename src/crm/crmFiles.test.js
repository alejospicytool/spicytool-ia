import { describe, it, expect, vi } from "vitest";
import { listDealFiles, uploadDealFile, addDealLink, fileUrl, deleteDealFile, deleteAllDealFiles } from "./crmFiles.js";

// sb de mentira: guarda las filas y los archivos; `fail` fuerza el error de una operación.
function fakeSb({ fail = {}, rows = [] } = {}) {
  const st = { rows: [...rows], files: [], removed: [], inserted: [] };
  const q = (table) => {
    let filters = [], op = null, payload = null;
    const run = () => {
      if (fail[table + ":" + op]) return { data: null, error: { message: fail[table + ":" + op] } };
      if (op === "insert") { st.rows.push(payload); st.inserted.push(payload); return { error: null }; }
      const match = (r) => filters.every(([k, v]) => r[k] === v);
      if (op === "delete") { st.rows = st.rows.filter((r) => !match(r)); return { error: null }; }
      return { data: st.rows.filter(match), error: null };
    };
    const api = { select: () => { op = "select"; return api; }, insert: (p) => { op = "insert"; payload = p; return api; }, delete: () => { op = "delete"; return api; }, eq: (k, v) => { filters.push([k, v]); return api; }, order: () => api, then: (a, b) => Promise.resolve(run()).then(a, b) };
    return api;
  };
  const storage = { from: () => ({
    upload: vi.fn(async (path) => (fail.upload ? { error: { message: fail.upload } } : (st.files.push(path), { error: null }))),
    remove: vi.fn(async (paths) => { st.removed.push(...paths); return { error: fail.remove ? { message: fail.remove } : null }; }),
    createSignedUrl: vi.fn(async (path) => (fail.sign ? { error: { message: fail.sign } } : { data: { signedUrl: "https://signed/" + path }, error: null })),
  }) };
  return { st, from: q, storage };
}
const pdf = (over = {}) => ({ name: "Propuesta Pérez.pdf", size: 1_000_000, type: "application/pdf", ...over });

describe("uploadDealFile", () => {
  it("sube a crm_deal/<negocio>/… y registra la fila con tipo, tamaño y quién la subió", async () => {
    const sb = fakeSb();
    expect(await uploadDealFile(sb, "d_1", pdf(), "ana@x.com")).toBe("");
    expect(sb.st.files[0]).toMatch(/^crm_deal\/d_1\/\d+-[a-z0-9]+-Propuesta_Perez\.pdf$/);
    expect(sb.st.inserted[0]).toMatchObject({ entity_type: "crm_deal", entity_id: "d_1", file_name: "Propuesta Pérez.pdf", content_type: "application/pdf", size_bytes: 1_000_000, uploaded_by: "ana@x.com", storage_path: sb.st.files[0] });
  });
  it("un archivo de más de 20 MB o de un tipo no permitido se rechaza SIN tocar el almacén", async () => {
    const sb = fakeSb();
    expect(await uploadDealFile(sb, "d_1", pdf({ size: 21 * 1024 * 1024 }), "a")).toMatch(/20MB/);
    expect(await uploadDealFile(sb, "d_1", pdf({ type: "application/zip" }), "a")).toMatch(/no permitido/);
    expect(sb.st.files).toEqual([]); expect(sb.st.inserted).toEqual([]);
  });
  it("si falla la subida devuelve el motivo y no registra nada; si falla el registro, intenta quitar el archivo", async () => {
    const a = fakeSb({ fail: { upload: "sin permiso" } });
    expect(await uploadDealFile(a, "d_1", pdf(), "a")).toBe("sin permiso"); expect(a.st.inserted).toEqual([]);
    const b = fakeSb({ fail: { "attachments:insert": "RLS" } });
    expect(await uploadDealFile(b, "d_1", pdf(), "a")).toBe("RLS"); expect(b.st.removed).toHaveLength(1);
  });
});

describe("addDealLink", () => {
  it("guarda el link (agrega https://) con el sitio como nombre si no se pone uno, sin archivo", async () => {
    const sb = fakeSb();
    expect(await addDealLink(sb, "d_1", "www.canva.com/design/x", "", "ana@x.com")).toBe("");
    expect(sb.st.inserted[0]).toMatchObject({ entity_type: "crm_deal", entity_id: "d_1", file_name: "canva.com", storage_path: null, content_type: "link", url: "https://www.canva.com/design/x", uploaded_by: "ana@x.com" });
  });
  it("rechaza links peligrosos o vacíos sin guardar nada", async () => {
    const sb = fakeSb();
    expect(await addDealLink(sb, "d_1", "javascript:alert(1)", "x", "a")).toBeTruthy();
    expect(await addDealLink(sb, "d_1", "  ", "x", "a")).toBeTruthy();
    expect(sb.st.inserted).toEqual([]);
  });
});

describe("listar, abrir y borrar", () => {
  const rows = [{ id: "a1", entity_type: "crm_deal", entity_id: "d_1", file_name: "p.pdf", storage_path: "crm_deal/d_1/1-x-p.pdf" }, { id: "a2", entity_type: "crm_deal", entity_id: "d_1", file_name: "Canva", url: "https://canva.com/x", storage_path: null }, { id: "a3", entity_type: "crm_deal", entity_id: "d_2", file_name: "otro.pdf", storage_path: "crm_deal/d_2/1-x-o.pdf" }];
  it("lista solo los del negocio", async () => { expect((await listDealFiles(fakeSb({ rows }), "d_1")).map((r) => r.id)).toEqual(["a1", "a2"]); });
  it("un archivo se abre con una dirección temporal; un link, con su dirección (solo si es http/https)", async () => {
    const sb = fakeSb({ rows });
    expect(await fileUrl(sb, rows[0])).toEqual({ url: "https://signed/crm_deal/d_1/1-x-p.pdf" });
    expect(await fileUrl(sb, rows[1])).toEqual({ url: "https://canva.com/x" });
    expect((await fileUrl(sb, { id: "z", url: "javascript:alert(1)" })).error).toBeTruthy();
    expect((await fileUrl(fakeSb({ fail: { sign: "vencido" } }), rows[0])).error).toBe("vencido");
  });
  it("borrar un archivo lo saca del almacén y de la tabla; un link solo de la tabla", async () => {
    const sb = fakeSb({ rows });
    expect(await deleteDealFile(sb, rows[0])).toBe(""); expect(sb.st.removed).toEqual(["crm_deal/d_1/1-x-p.pdf"]);
    expect(await deleteDealFile(sb, rows[1])).toBe(""); expect(sb.st.removed).toHaveLength(1);
    expect(sb.st.rows.map((r) => r.id)).toEqual(["a3"]);
  });
  it("si el almacén no deja borrar (vendedor), devuelve el error y NO borra la fila", async () => {
    const sb = fakeSb({ rows, fail: { remove: "sin permiso" } });
    expect(await deleteDealFile(sb, rows[0])).toBe("sin permiso"); expect(sb.st.rows).toHaveLength(3);
  });
  it("al borrar un negocio se borran todas sus propuestas (y no las de otros); si algo falla no lanza", async () => {
    const sb = fakeSb({ rows });
    await deleteAllDealFiles(sb, "d_1");
    expect(sb.st.removed).toEqual(["crm_deal/d_1/1-x-p.pdf"]); expect(sb.st.rows.map((r) => r.id)).toEqual(["a3"]);
    await expect(deleteAllDealFiles({ from: () => { throw new Error("caído"); }, storage: {} }, "d_1")).resolves.toBeUndefined();
  });
});
