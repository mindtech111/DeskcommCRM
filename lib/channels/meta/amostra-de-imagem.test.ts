import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./session", () => ({ metaSessionForOrg: async () => ({ phoneNumberId: "p" }) }));
vi.mock("./credentials", () => ({ resolveMetaCreds: async () => ({ token: "tk", graphVersion: "v22.0" }) }));

import { enviarAmostraDeImagem } from "./amostra-de-imagem";

const imagem = { bytes: new Uint8Array([1, 2, 3]), tipo: "image/png", nome: "a.png" };
const responder = (...corpos: unknown[]) => {
  const f = vi.fn(async (_url: string, _init: RequestInit) => {
    const corpo = corpos.shift();
    return new Response(JSON.stringify(corpo), { status: (corpo as { error?: unknown }).error ? 400 : 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe("amostra de imagem do modelo", () => {
  it("descobre o aplicativo, abre o envio e devolve o identificador", async () => {
    const f = responder({ id: "app1" }, { id: "upload:abc?sig=1" }, { h: "4::xyz" });
    expect(await enviarAmostraDeImagem({} as never, "o", imagem)).toBe("4::xyz");
    expect(f.mock.calls[1]![0]).toMatch(/\/app1\/uploads\?file_name=a\.png&file_length=3&file_type=image%2Fpng$/);
    expect(f.mock.calls[2]![0]).toMatch(/\/upload:abc\?sig=1$/);
    expect(f.mock.calls[2]![1].headers).toMatchObject({ file_offset: "0" });
    expect(f.mock.calls.map((c) => c[0]).join(" ")).not.toContain("tk");
  });

  it("traz o motivo da Meta quando ela recusa", async () => {
    responder({ id: "app1" }, { error: { message: "Invalid file type" } });
    await expect(enviarAmostraDeImagem({} as never, "o", imagem)).rejects.toThrow(/Invalid file type/);
  });
});
