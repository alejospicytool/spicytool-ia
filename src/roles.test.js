import { describe, it, expect } from "vitest";
import { ROLES, ROLE_HELP, canWriteOps, canDeleteOps, isVendedor, VENDEDOR_SECTIONS, sectionAllowedByRole } from "./roles.js";

describe("roles", () => {
  it("quién puede crear y editar: admin, dev y editor; el reader no", () => {
    expect(ROLES.filter(canWriteOps)).toEqual(["admin", "dev", "editor"]);
  });
  it("quién puede borrar: admin, dev y editor (el editor es igual que dev); el reader y el vendedor no", () => {
    expect(ROLES.filter(canDeleteOps)).toEqual(["admin", "dev", "editor"]);
  });
  it("quien puede borrar también puede escribir", () => {
    for (const r of ROLES) if (canDeleteOps(r)) expect(canWriteOps(r)).toBe(true);
  });
  it("un rol desconocido, vacío o sin sesión no puede nada (falla cerrado)", () => {
    for (const r of [undefined, null, "", "Admin", "ADMIN", "superadmin", "x"]) { expect(canWriteOps(r)).toBe(false); expect(canDeleteOps(r)).toBe(false); }
  });
  it("cada rol tiene su descripción", () => {
    for (const r of ROLES) expect(ROLE_HELP[r]).toBeTruthy();
  });
  it("el editor puede lo mismo que el dev", () => {
    expect(canWriteOps("editor")).toBe(canWriteOps("dev")); expect(canDeleteOps("editor")).toBe(canDeleteOps("dev"));
  });
  it("el vendedor no escribe ni borra en las tablas de trabajo y solo ve Inicio, CRM y el organigrama", () => {
    expect(canWriteOps("vendedor")).toBe(false); expect(canDeleteOps("vendedor")).toBe(false);
    expect(isVendedor("vendedor")).toBe(true); expect(isVendedor("editor")).toBe(false);
    expect(VENDEDOR_SECTIONS).toEqual(["Inicio", "CRM", "Equipo"]);
    for (const l of ["Inicio", "CRM", "Equipo"]) expect(sectionAllowedByRole("vendedor", l)).toBe(true);
    for (const l of ["Operaciones", "Devs", "Finanzas", "Métricas", "Notas", "Ideas", "Tiempo", "Admin Spicy", "Configuración"]) expect(sectionAllowedByRole("vendedor", l)).toBe(false);
  });
  it("para los demás roles no decide (se aplica la regla de siempre)", () => {
    for (const r of ["admin", "dev", "editor", "reader", undefined, null]) expect(sectionAllowedByRole(r, "Operaciones")).toBeNull();
  });
});
