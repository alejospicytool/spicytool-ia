import { describe, it, expect } from "vitest";
import { columnasPara } from "./cuadrosStyle.js";

describe("columnasPara", () => {
  it("filas parejas", () => {
    expect([0, 1, 3, 5].map(columnasPara)).toEqual([1, 1, 3, 5]);
    expect([6, 7, 8, 9].map(columnasPara)).toEqual([3, 4, 4, 3]);
  });
});
