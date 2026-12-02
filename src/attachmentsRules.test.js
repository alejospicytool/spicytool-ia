import { describe, it, expect } from "vitest";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MIME_TYPES, validateFile, safeFileName, dealFilePath, validateLink, formatSize } from "./attachmentsRules.js";

describe("validateFile", () => {
  it("acepta PDF, Word y PowerPoint de hasta 20 MB", () => {
    for (const type of ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]) expect(validateFile({ size: 5e6, type })).toBe("");
    expect(validateFile({ size: ATTACHMENT_MAX_BYTES, type: "application/pdf" })).toBe("");
  });
  it("rechaza lo que pasa de 20 MB, los tipos no permitidos y la falta de archivo", () => {
    expect(validateFile({ size: ATTACHMENT_MAX_BYTES + 1, type: "application/pdf" })).toMatch(/20MB/);
    expect(validateFile({ size: 10, type: "application/zip" })).toMatch(/Tipo de archivo no permitido/);
    expect(validateFile({ size: 10, type: "text/html" })).toMatch(/no permitido/);
    expect(validateFile(null)).toBeTruthy();
  });
  it("la lista de tipos tiene los 16 del bucket", () => { expect(ATTACHMENT_MIME_TYPES).toHaveLength(16); });
});

describe("rutas", () => {
  it("el nombre se sanea (sin tildes ni espacios) y la ruta empieza con crm_deal/<id del negocio>/", () => {
    expect(safeFileName("Propuesta Inmobiliaria Pérez (v2).pdf")).toBe("Propuesta_Inmobiliaria_Perez_v2_.pdf");
    expect(dealFilePath("d_abc", "Propuesta Año.pdf", 1700000000000, "xy12")).toBe("crm_deal/d_abc/1700000000000-xy12-Propuesta_Ano.pdf");
    expect(dealFilePath("d_abc", "x.pdf").split("/").slice(0, 2)).toEqual(["crm_deal", "d_abc"]);
  });
});

describe("validateLink", () => {
  it("acepta links https y agrega https:// si falta; el título por defecto es el sitio", () => {
    expect(validateLink("https://www.canva.com/design/abc/view")).toEqual({ ok: true, url: "https://www.canva.com/design/abc/view", title: "canva.com" });
    expect(validateLink("docs.google.com/presentation/d/1x/edit", "Propuesta Pérez")).toMatchObject({ ok: true, url: "https://docs.google.com/presentation/d/1x/edit", title: "Propuesta Pérez" });
    expect(validateLink("  http://ejemplo.com/a  ").ok).toBe(true);
  });
  it("rechaza vacíos, esquemas peligrosos y cosas que no son un sitio", () => {
    expect(validateLink("").ok).toBe(false);
    expect(validateLink("javascript:alert(1)").ok).toBe(false);
    expect(validateLink("data:text/html,<script>alert(1)</script>").ok).toBe(false);
    expect(validateLink("ftp://x.com/a").ok).toBe(false);
    expect(validateLink("hola").ok).toBe(false);
    expect(validateLink("https://" + "a".repeat(2100) + ".com").ok).toBe(false);
  });
});

describe("formatSize", () => { it("bytes, KB y MB", () => { expect([formatSize(500), formatSize(2048), formatSize(5.5 * 1048576)]).toEqual(["500 B", "2 KB", "5,5 MB"]); }); });
