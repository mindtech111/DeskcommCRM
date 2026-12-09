/**
 * PATCH /api/v1/leads/[id] com `data_venda` — a correção da data de um ganho.
 *
 * O handler é o de verdade: o que se afirma é o que a rota grava (closed_at,
 * histórico, papel) e o que ela NÃO emite (`lead.won`). A etapa não entra no
 * update, então o gatilho de desfecho não roda de novo.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ rpc: vi.fn(() => Promise.resolve({ error: null })) })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));
vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/atendimento/origem", () => ({
  observeServiceOrigin: vi.fn(async () => null),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";
const AGORA = new Date("2026-12-09T15:00:00.000Z");

function sessao(role: "agent" | "viewer" | "manager" | "admin") {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR", is_platform_admin: false },
    org: { orgId: ORG_ID, role, name: "Org" },
  } as never);
}

function banco(sobre: Record<string, unknown> = {}) {
  const lead: Record<string, unknown> = {
    id: LEAD_ID,
    organization_id: ORG_ID,
    contact_id: null,
    title: "Carlos — Clínica Vida Odonto",
    description: null,
    status: "won",
    stage_id: "55555555-5555-4555-8555-555555555555",
    closed_at: "2026-11-01T15:00:00.000Z",
    value_cents: 1000,
    currency: "BRL",
    tags: [],
    custom_fields: {},
    owner_user_id: null,
    owner_agent_id: null,
    updated_at: "2026-11-01T15:00:00.000Z",
    ...sobre,
  };
  const updates: Record<string, unknown>[] = [];
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const from = (tabela: string) => {
    if (tabela === "organizations") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { timezone: "America/Sao_Paulo" }, error: null }),
      };
      return chain;
    }
    if (tabela !== "crm_leads") throw new Error(`tabela inesperada: ${tabela}`);
    return {
      select: () => {
        const leitura: Record<string, unknown> = {};
        leitura.eq = () => leitura;
        leitura.maybeSingle = async () => ({ data: { ...lead }, error: null });
        return leitura;
      },
      update: (valores: Record<string, unknown>) => {
        const escrita: Record<string, unknown> = {};
        escrita.eq = () => escrita;
        escrita.select = () => escrita;
        escrita.maybeSingle = async () => {
          updates.push(valores);
          Object.assign(lead, valores);
          return { data: { ...lead }, error: null };
        };
        return escrita;
      },
    };
  };
  return {
    from,
    updates,
    rpcs,
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return { then: (fn: (r: { error: null }) => void) => Promise.resolve(fn({ error: null })) };
    },
  };
}

function patch(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const params = { params: Promise.resolve({ id: LEAD_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: AGORA });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PATCH /api/v1/leads/[id] — corrigir a data da venda", () => {
  it("agente recebe 403 e nada é gravado", async () => {
    sessao("agent");
    const falso = banco();
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-11-25" }), params);

    expect(response.status).toBe(403);
    const corpo = (await response.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("forbidden_role");
    expect(falso.updates).toHaveLength(0);
    expect(emitLeadActivity).not.toHaveBeenCalled();
  });

  it("leitor recebe 403 antes de chegar na data", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(
        JSON.stringify({ error: { code: "forbidden_role", message: "não" } }),
        {
          status: 403,
          headers: { "content-type": "application/json" },
        },
      ),
    } as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-11-25" }), params);

    expect(response.status).toBe(403);
  });

  it("gerente corrige o dia: grava closed_at, histórico com antes/depois e ator, sem lead.won", async () => {
    sessao("manager");
    const falso = banco();
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-11-25" }), params);

    expect(response.status).toBe(200);
    expect(falso.updates).toHaveLength(1);
    expect(falso.updates[0]).toMatchObject({ closed_at: "2026-11-25T15:00:00.000Z" });
    expect(falso.updates[0]).not.toHaveProperty("stage_id");
    expect(falso.updates[0]).not.toHaveProperty("status");

    const atividade = vi.mocked(emitLeadActivity).mock.calls[0]?.[1];
    expect(atividade).toMatchObject({
      type: "lead_edited",
      actor: { type: "user", id: USER_ID },
    });
    expect(atividade?.reason).toContain("a data da venda");
    expect(atividade?.reason).toContain("de 2026-11-01 para 2026-11-25");
    expect(atividade?.reason).not.toContain("Carlos");
    expect(atividade?.reason).not.toContain("Clínica");

    const eventos = falso.rpcs.map((r) => r.args.p_event_type);
    expect(eventos).toContain("lead.updated");
    expect(eventos).not.toContain("lead.won");

    const entrada = vi.mocked(audit).mock.calls.find((c) => c[0].action === "lead.updated")?.[0];
    expect(entrada?.actorUserId).toBe(USER_ID);
    const valores = (
      entrada?.metadata as
        { valores?: { closed_at?: { antes: string; depois: string } } } | undefined
    )?.valores;
    expect(valores?.closed_at).toEqual({
      antes: "2026-11-01T15:00:00.000Z",
      depois: "2026-11-25T15:00:00.000Z",
    });
  });

  it("admin também corrige", async () => {
    sessao("admin");
    const falso = banco();
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-12-01" }), params);

    expect(response.status).toBe(200);
    expect(falso.updates[0]?.closed_at).toBe("2026-12-01T15:00:00.000Z");
  });

  it("data no futuro é 422", async () => {
    sessao("manager");
    const falso = banco();
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-12-10" }), params);

    expect(response.status).toBe(422);
    const corpo = (await response.json()) as { error: { message: string } };
    expect(corpo.error.message).toMatch(/futuro/);
    expect(falso.updates).toHaveLength(0);
  });

  it("data anterior ao mês passado é 422", async () => {
    sessao("manager");
    const falso = banco();
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-10-31" }), params);

    expect(response.status).toBe(422);
    const corpo = (await response.json()) as { error: { message: string } };
    expect(corpo.error.message).toMatch(/mês anterior/);
    expect(falso.updates).toHaveLength(0);
  });

  it("negócio que não está ganho não recebe data da venda", async () => {
    sessao("manager");
    const falso = banco({ status: "open", closed_at: null });
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-12-09" }), params);

    expect(response.status).toBe(422);
    expect(falso.updates).toHaveLength(0);
    expect(emitLeadActivity).not.toHaveBeenCalled();
  });

  it("a mesma data não gera outra linha de histórico nem outro lead.won", async () => {
    sessao("manager");
    const falso = banco({ closed_at: "2026-11-25T15:00:00.000Z" });
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(patch({ data_venda: "2026-11-25" }), params);

    expect(response.status).toBe(200);
    // updated_at ainda é escrito; closed_at não muda.
    expect(falso.updates[0]).not.toHaveProperty("closed_at");
    expect(emitLeadActivity).not.toHaveBeenCalled();
    expect(falso.rpcs.map((r) => r.args.p_event_type)).not.toContain("lead.won");
  });
});
