import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));
vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";
const PIPELINE_ID = "44444444-4444-4444-8444-444444444444";
const WON_STAGE = "66666666-6666-4666-8666-666666666666";

/** 9/12/2026, meio-dia em São Paulo. Novembro cabe; outubro e o dia 10 não. */
const AGORA = new Date("2026-12-09T15:00:00.000Z");

function banco(leadInicial: Record<string, unknown>) {
  const lead = { ...leadInicial };
  const updates: Record<string, unknown>[] = [];
  const from = (tabela: string) => {
    let patch: Record<string, unknown> | undefined;
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    chain.select = self;
    chain.eq = self;
    chain.order = self;
    chain.limit = self;
    chain.update = (valor: Record<string, unknown>) => {
      patch = valor;
      updates.push(valor);
      return chain;
    };
    chain.maybeSingle = async () => {
      if (tabela === "crm_leads") return { data: { ...lead }, error: null };
      if (tabela === "crm_stages") {
        return {
          data: { id: WON_STAGE, name: "Ganho", is_won: true, is_lost: false },
          error: null,
        };
      }
      if (tabela === "crm_pipelines") return { data: { settings: null }, error: null };
      if (tabela === "organizations") {
        return { data: { timezone: "America/Sao_Paulo" }, error: null };
      }
      return { data: null, error: null };
    };
    chain.then = (resolve: (v: unknown) => unknown) => {
      if (patch) Object.assign(lead, patch, { status: "won" });
      return Promise.resolve(resolve({ error: null, data: null }));
    };
    return chain;
  };
  return { from, updates, lead };
}

function leadAberto(sobre: Record<string, unknown> = {}) {
  return {
    id: LEAD_ID,
    organization_id: ORG_ID,
    pipeline_id: PIPELINE_ID,
    stage_id: "55555555-5555-4555-8555-555555555555",
    status: "open",
    contact_id: null,
    closed_at: null,
    position_in_stage: 1000,
    value_cents: 1000,
    ...sobre,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: AGORA });
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID, role: "agent" },
  } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

function request(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/win`, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? undefined : { "content-type": "application/json" },
  });
}

describe("POST /api/v1/leads/[id]/win — data da venda", () => {
  it("ganho sem valor maior que zero pede o valor e não grava", async () => {
    const falso = banco(leadAberto({ value_cents: null }));
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({}), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(422);
    const corpo = (await response.json()) as { error: { message: string } };
    expect(corpo.error.message).toMatch(/maior que zero/);
    expect(falso.updates).toEqual([]);
  });

  it("sem data_venda, closed_at é o instante da ação", async () => {
    const falso = banco(leadAberto());
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({}), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(200);
    expect(falso.updates[0]?.closed_at).toBe(AGORA.toISOString());
  });

  it("data_venda=2026-11-25 grava meio-dia em São Paulo e conta em novembro", async () => {
    const falso = banco(leadAberto());
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({ data_venda: "2026-11-25" }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(response.status).toBe(200);
    const corpo = (await response.json()) as { data: { closed_at: string } };
    expect(corpo.data.closed_at).toBe("2026-11-25T15:00:00.000Z");
    expect(falso.updates).toHaveLength(1);
  });

  it("data no futuro é 422 e o negócio não fecha", async () => {
    const falso = banco(leadAberto());
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({ data_venda: "2026-12-10" }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(response.status).toBe(422);
    const corpo = (await response.json()) as { error: { message: string } };
    expect(corpo.error.message).toMatch(/futuro/);
    expect(falso.updates).toHaveLength(0);
  });

  it("data anterior ao mês passado é 422", async () => {
    const falso = banco(leadAberto());
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({ data_venda: "2026-10-31" }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(response.status).toBe(422);
    const corpo = (await response.json()) as { error: { message: string } };
    expect(corpo.error.message).toMatch(/mês anterior/);
    expect(falso.updates).toHaveLength(0);
  });

  it("perdido que ganha de novo não herda o closed_at da perda", async () => {
    const falso = banco(leadAberto({ status: "lost", closed_at: "2026-01-15T12:00:00.000Z" }));
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({ data_venda: "2026-11-25" }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(response.status).toBe(200);
    expect(falso.updates[0]?.closed_at).toBe("2026-11-25T15:00:00.000Z");
  });

  it("perdido que ganha sem data usa agora, nunca o closed_at da perda", async () => {
    const falso = banco(leadAberto({ status: "lost", closed_at: "2026-01-15T12:00:00.000Z" }));
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({}), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(200);
    expect(falso.updates[0]?.closed_at).toBe(AGORA.toISOString());
  });

  it("ganho repetido é idempotente e não troca a data", async () => {
    const falso = banco(
      leadAberto({ status: "won", closed_at: "2026-11-01T15:00:00.000Z", stage_id: WON_STAGE }),
    );
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(request({ data_venda: "2026-11-25" }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(response.status).toBe(200);
    const corpo = (await response.json()) as { data: { closed_at: string } };
    expect(corpo.data.closed_at).toBe("2026-11-01T15:00:00.000Z");
    expect(falso.updates).toHaveLength(0);
  });
});
