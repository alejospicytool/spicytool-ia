import { describe, it, expect } from "vitest";
import { sellerNameOfUser, userOfSeller, sellerRows, sellerCandidates } from "./crmSellers.js";

const U = (first_name, email, role = "editor") => ({ user_id: email, first_name, email, role });
const users = [U("Hernan", "hernan@spicytool.net"), U("Alejo", "alejo@spicytool.net", "admin"), U("Santiago", "marketing@spicytool.net"), U("Marcos", "marcos@x.com", "vendedor"), U("", "sofia@x.com", "vendedor")];

describe("vendedores = usuarios", () => {
  it("el nombre de vendedor de un usuario es su nombre, o el inicio de su mail", () => {
    expect(sellerNameOfUser(users[0])).toBe("Hernan");
    expect(sellerNameOfUser(users[4])).toBe("sofia");
  });
  it("un nombre de la lista se asocia con su usuario sin importar acentos ni mayúsculas", () => {
    expect(userOfSeller("Hernán", users).email).toBe("hernan@spicytool.net");
    expect(userOfSeller("ALEJO", users).email).toBe("alejo@spicytool.net");
    expect(userOfSeller("Sofía", users).email).toBe("sofia@x.com");   // sin nombre cargado: por el mail
  });
  it("un nombre que no corresponde a nadie, o a dos usuarios, no se asocia", () => {
    expect(userOfSeller("Pedro", users)).toBeNull();
    expect(userOfSeller("", users)).toBeNull();
    expect(userOfSeller("Ana", [U("Ana", "a1@x.com"), U("ana", "a2@x.com")])).toBeNull();
  });
  it("las filas de la lista marcan a los vendedores sin usuario", () => {
    const r = sellerRows(["Hernán", "Fantasma"], users);
    expect(r[0].user.email).toBe("hernan@spicytool.net");
    expect(r[1]).toEqual({ name: "Fantasma", user: null });
  });
  it("candidatos: los usuarios que todavía no están en la lista, ordenados; marca los de nombre repetido", () => {
    const c = sellerCandidates(users, ["Hernán", "Alejo"]);
    expect(c.map((x) => x.name)).toEqual(["Marcos", "Santiago", "sofia"]);
    expect(c.every((x) => !x.ambiguous)).toBe(true);
    const d = sellerCandidates([U("Ana", "a1@x.com"), U("Ana", "a2@x.com"), U("Luis", "l@x.com")], []);
    expect(d.filter((x) => x.ambiguous).map((x) => x.user.email)).toEqual(["a1@x.com", "a2@x.com"]);
  });
});
