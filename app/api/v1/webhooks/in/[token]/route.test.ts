import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";

/**
 * Autenticação da captação pública POST /api/v1/webhooks/in/[token] quando a
 * fonte TEM segredo: assinatura HMAC (`X-Deskcomm-Signature`) ou token fixo
 * (`X-Webhook-Token` / `Authorization: Bearer`). Sem banco: o admin client é um
 * double que devolve a fonte e registra o que a rota grava.
 */
const h = vi.hoisted(() => ({
  secret: "segredo-da-fonte" as string | null,
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
}));

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => h.secret,
}));
vi.mock("@/lib/supabase/admin", () => {
  const fonte = () => ({
    id: "11111111-1111-4111-8111-111111111111",
    name: "Fonte de teste",
    organization_id: "33333333-3333-4333-8333-333333333333",
    secret_encrypted: "\\x00",
    default_pipeline_id: null,
    default_stage_id: null,
    field_map: {},
    form_fields: [],
    redirect_to: null,
    is_active: true,
    authorize_ai_on_capture: false,
    update_existing_lead_on_capture: false,
    reuse_open_lead: false,
    capture_source: null,
  });
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const chain = () => q;
    Object.assign(q, {
      select: chain,
      eq: chain,
      is: chain,
      in: chain,
      contains: chain,
      order: chain,
      limit: chain,
      update: chain,
      insert: (row: Record<string, unknown>) => {
        h.inserts.push({ table, row });
        return q;
      },
      maybeSingle: async () => ({
        data: table === "webhook_sources" ? fonte() : null,
        error: null,
      }),
      single: async () => ({ data: null, error: null }),
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve),
    });
    return q;
  };
  return { createAdminClient: () => ({ from, rpc: async () => ({ data: null, error: null }) }) };
});

import { POST } from "./route";

const TOKEN = "tok_fonte_com_segredo";
const CORPO = JSON.stringify({ nome: "Ana", email: "ana@example.com" });

function pedido(headers: Record<string, string>) {
  return POST(
    new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, {
      method: "POST",
      body: CORPO,
      headers: { "content-type": "application/json", ...headers },
    }),
    { params: Promise.resolve({ token: TOKEN }) },
  );
}

const passouDaAutenticacao = () => h.inserts.some((i) => i.table === "webhook_events_log");

describe("POST /api/v1/webhooks/in/[token] — fonte com segredo", () => {
  beforeEach(() => {
    h.secret = "segredo-da-fonte";
    h.inserts = [];
  });

  it("HMAC válido em X-Deskcomm-Signature passa", async () => {
    const sig = createHmac("sha256", "segredo-da-fonte").update(CORPO).digest("hex");
    const res = await pedido({ "x-deskcomm-signature": sig });
    expect(res.status).not.toBe(401);
    expect(passouDaAutenticacao()).toBe(true);
  });

  it("X-Webhook-Token válido passa", async () => {
    const res = await pedido({ "X-Webhook-Token": "segredo-da-fonte" });
    expect(res.status).not.toBe(401);
    expect(passouDaAutenticacao()).toBe(true);
  });

  it("Authorization: Bearer válido passa", async () => {
    const res = await pedido({ authorization: "Bearer segredo-da-fonte" });
    expect(res.status).not.toBe(401);
    expect(passouDaAutenticacao()).toBe(true);
  });

  it("token fixo não fica gravado no log de eventos", async () => {
    await pedido({ "x-webhook-token": "segredo-da-fonte" });
    const log = h.inserts.find((i) => i.table === "webhook_events_log");
    expect(JSON.stringify(log?.row.headers ?? {})).not.toContain("segredo-da-fonte");
  });

  it("token inválido é 401 e não registra recebimento", async () => {
    const a = await pedido({ "x-webhook-token": "errado" });
    const b = await pedido({ authorization: "Bearer errado" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(passouDaAutenticacao()).toBe(false);
  });

  it("sem autenticação é 401", async () => {
    const res = await pedido({});
    expect(res.status).toBe(401);
    expect(passouDaAutenticacao()).toBe(false);
  });
});
