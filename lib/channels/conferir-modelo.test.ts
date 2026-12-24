import { beforeEach, describe, expect, it, vi } from "vitest";

const linha = vi.hoisted(() => ({ atual: null as Record<string, unknown> | null }));
vi.mock("./linha-do-espelho", () => ({ linhaDoEspelho: async () => ({ data: linha.atual, error: null }) }));
vi.mock("./meta/credentials", () => ({ resolveMetaCreds: async () => ({ token: "x", graphVersion: "v22.0" }) }));
vi.mock("./meta/template-sync", () => ({ syncTemplates: vi.fn(async () => { throw new Error("meta fora"); }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));

import { problemaDoModelo } from "./conferir-modelo";

const q = {
  select: () => q,
  eq: () => q,
  maybeSingle: async () => ({ data: { provider: "meta_cloud", meta_waba_id: "w", meta_phone_number_id: "p" } }),
};
const conferir = (valores: Record<string, string> = {}, nome: string | null = "aviso") =>
  problemaDoModelo({ from: () => q } as never, {
    organizationId: "o", channelSessionId: "s", nome, idioma: "pt_BR", valores,
  });

describe("modelo conferido antes de iniciar a campanha", () => {
  beforeEach(() => {
    linha.atual = {
      status: "APPROVED",
      parameter_format: "POSITIONAL",
      components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Oi, {{1}}, tudo bem?" }],
    };
  });

  it("aprovado e completo passa, mesmo com a Meta fora do ar", async () => {
    expect(await conferir({ "header:1": "https://a.com/i.jpg", "1": "{{nome}}" })).toBeNull();
  });
  it("em análise, pausado, sumido ou não escolhido não passa", async () => {
    linha.atual!.status = "PENDING";
    expect(await conferir()).toMatch(/em análise/);
    linha.atual!.status = "PAUSED";
    expect(await conferir()).toMatch(/pausado/);
    linha.atual = null;
    expect(await conferir()).toMatch(/não existe/);
    expect(await conferir({}, null)).toMatch(/Escolha o modelo/);
  });
  it("campo vazio e link que a Meta não baixa não passam", async () => {
    expect(await conferir({ "header:1": "https://a.com/i.jpg" })).toMatch(/Preencha/);
    expect(await conferir({ "header:1": "http://a", "1": "Ana" })).toMatch(/https/);
  });
});
