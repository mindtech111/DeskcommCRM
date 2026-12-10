import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O webhook de captação tem de chamar o carimbo. Testar só a função pura
 * deixaria a rota esquecer de usá-la e o lead continuaria inelegível.
 */

const h = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ error: null })),
  criarLead: vi.fn(async () => ({ id: "lead-novo" })),
  leituras: new Map<string, Array<Record<string, unknown>>>(),
}));

function cadeia(tabela: string): unknown {
  const proxima = (): Record<string, unknown> => {
    const fila = h.leituras.get(tabela) ?? [];
    if (fila.length === 0) return { data: null, error: null };
    if (fila.length > 1) return fila.shift() as Record<string, unknown>;
    return fila[0] as Record<string, unknown>;
  };
  const proxy: unknown = new Proxy(() => undefined, {
    get(_alvo, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(proxima());
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: cadeia, rpc: h.rpc }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/captacao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  registrarCaptacao: vi.fn(async () => undefined),
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: h.criarLead,
  updateLeadHandler: vi.fn(),
  moveLeadHandler: vi.fn(),
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));

import { POST } from "@/app/api/v1/webhooks/in/[token]/route";

const FONTE = {
  id: "fonte-1",
  name: "Landing",
  organization_id: "org-1",
  secret_encrypted: null,
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-1",
  field_map: {},
  form_fields: [],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,
  update_existing_lead_on_capture: false,
  capture_source: null,
};

beforeEach(() => {
  h.rpc.mockClear();
  h.criarLead.mockClear();
  h.leituras.clear();
  h.leituras.set("webhook_sources", [{ data: FONTE, error: null }]);
});

async function enviar(corpo: Record<string, unknown>): Promise<Response> {
  const req = new NextRequest("http://localhost/api/v1/webhooks/in/token-da-fonte-0001", {
    method: "POST",
    body: JSON.stringify(corpo),
    headers: { "content-type": "application/json" },
  });
  return (await POST(req, {
    params: Promise.resolve({ token: "token-da-fonte-0001" }),
  })) as Response;
}

describe("POST /api/v1/webhooks/in grava a origem no contato", () => {
  it("lead novo com utm da Meta e fbclid carimba ad_platform site", async () => {
    h.leituras.set("contacts", [
      { data: [], error: null },
      { data: { id: "contato-1" }, error: null },
    ]);

    const res = await enviar({
      nome: "Ana",
      telefone: "11988887777",
      email: "ana@example.com",
      utm_source: "facebook",
      fbclid: "IwAR1abc",
      fbp: "fb.1.1596403881668.1116446470",
    });

    expect(res.status).toBe(200);
    const chamadas = h.rpc.mock.calls as unknown as Array<
      [string, { p_org: string; p_contact: string; p_metadata: Record<string, unknown> }]
    >;
    const carimbos = chamadas.filter((c) => c[0] === "fn_estampar_origem_de_formulario");
    expect(carimbos).toHaveLength(1);
    const params = carimbos[0]?.[1];
    if (!params) throw new Error("carimbo ausente");
    expect(params.p_org).toBe("org-1");
    expect(params.p_contact).toBe("contato-1");
    expect(params.p_metadata.ad_platform).toBe("site");
    expect(params.p_metadata.utm_source).toBe("facebook");
    expect(params.p_metadata.fbclid).toBe("IwAR1abc");
    expect(params.p_metadata.ad_source_id).toBeNull();
  });

  it("gclid do formulário vai no metadata que o Google lê", async () => {
    h.leituras.set("contacts", [
      { data: [], error: null },
      { data: { id: "contato-2" }, error: null },
    ]);

    const res = await enviar({
      nome: "Bia",
      telefone: "11977776666",
      gclid: "Cj0KCQjw",
    });

    expect(res.status).toBe(200);
    const chamadas = h.rpc.mock.calls as unknown as Array<
      [
        string,
        { p_metadata: { ad_source_id: string; ad_raw: { click_identifiers: { gclid: string } } } },
      ]
    >;
    const params = chamadas.find((c) => c[0] === "fn_estampar_origem_de_formulario")?.[1];
    if (!params) throw new Error("carimbo ausente");
    expect(params.p_metadata.ad_source_id).toBe("Cj0KCQjw");
    expect(params.p_metadata.ad_raw.click_identifiers).toEqual({ gclid: "Cj0KCQjw" });
  });

  it("formulário sem origem não carimba", async () => {
    h.leituras.set("contacts", [
      { data: [], error: null },
      { data: { id: "contato-3" }, error: null },
    ]);

    const res = await enviar({ nome: "Caio", telefone: "11966665555", empresa: "ACME" });

    expect(res.status).toBe(200);
    const chamadas = h.rpc.mock.calls as unknown as Array<[string, unknown]>;
    expect(chamadas.some((c) => c[0] === "fn_estampar_origem_de_formulario")).toBe(false);
  });
});
