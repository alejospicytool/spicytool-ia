import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { configureFollowupApi, syncFollowupTasks } from "./followupApi.js";

describe("syncFollowupTasks", () => {
  let fetchMock;
  beforeEach(() => { fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, created: 1 }) })); vi.stubGlobal("fetch", fetchMock); configureFollowupApi(async () => "jwt-1"); });
  afterEach(() => vi.unstubAllGlobals());

  it("manda el token de la sesión y devuelve el resumen", async () => {
    expect(await syncFollowupTasks()).toMatchObject({ created: 1 });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/followup/sync");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer jwt-1" } });
  });
  it("sin sesión no pide nada", async () => {
    configureFollowupApi(async () => null);
    expect(await syncFollowupTasks()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("si falla la red o el servidor responde mal, no tira error", async () => {
    fetchMock.mockRejectedValueOnce(new Error("sin red"));
    expect(await syncFollowupTasks()).toBeNull();
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    expect(await syncFollowupTasks()).toBeNull();
  });
});
