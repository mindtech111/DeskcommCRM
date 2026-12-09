/**
 * O resumo das 8h inclui «Contatos feitos ontem» e não manda o e-mail se a
 * conta dos contatos falhar — um resumo sem o bloco mentiria por omissão.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";

interface Envio {
  html?: string;
  text?: string;
}

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(async (_envio: { html?: string; text?: string }) => ({ ok: true, id: "email-1" })),
  linhas: [] as Array<{ organization_id: string; resumo_diario_emails: string[] }>,
  paradas: [] as Array<{ id: string }>,
  dashboard: {
    kpis: { leads: 2 },
    canais: [],
    extra: {
      pendencias: { tarefas_vencidas: 0, tarefas_hoje: 0, sem_responsavel: 0 },
      aguardando: [],
    },
  } as unknown,
  contatos: {
    total: { mensagens: 5, contatos: 3 },
    por_usuario: [{ usuario_id: "u1", nome: "Ana", mensagens: 4, contatos: 3 }],
    por_numero: [
      { sessao_id: "s1", nome: "Recepção", numero: "+5511999990000", mensagens: 5, contatos: 3 },
    ],
  } as unknown,
  erroContatos: null as { message: string } | null,
}));

vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: (envio: { html?: string; text?: string }) => mocks.enviar(envio),
}));
vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({
    nome: "Clínica Exemplo",
    logoUrl: null,
    accent: "#111",
    accentFg: "#fff",
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (nome: string) => {
      if (nome === "fn_dashboard_comercial") return { data: mocks.dashboard, error: null };
      if (nome === "fn_contatos_feitos") return { data: mocks.contatos, error: mocks.erroContatos };
      return { data: null, error: { message: nome } };
    },
    from: (tabela: string) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq"]) c[m] = () => c;
      c.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({
          data:
            tabela === "painel_metas"
              ? mocks.linhas
              : tabela === "organizations"
                ? mocks.paradas
                : null,
          error: null,
        }).then(resolve);
      return c;
    },
  }),
}));

import { POST } from "@/app/api/v1/cron/resumo-diario-comercial/route";

const pedido = () =>
  new Request("http://localhost/api/v1/cron/resumo-diario-comercial", { method: "POST" }) as never;

beforeEach(() => {
  mocks.enviar.mockClear();
  mocks.linhas = [{ organization_id: ORG, resumo_diario_emails: ["gestao@exemplo.com"] }];
  mocks.paradas = [];
  mocks.erroContatos = null;
  mocks.contatos = {
    total: { mensagens: 5, contatos: 3 },
    por_usuario: [{ usuario_id: "u1", nome: "Ana", mensagens: 4, contatos: 3 }],
    por_numero: [
      { sessao_id: "s1", nome: "Recepção", numero: "+5511999990000", mensagens: 5, contatos: 3 },
    ],
  };
});

describe("resumo diário — contatos feitos ontem", () => {
  it("o e-mail traz os dois lados e nenhum nome de paciente", async () => {
    const res = await POST(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).toHaveBeenCalledTimes(1);
    const envio = mocks.enviar.mock.calls[0]?.[0] as Envio | undefined;
    if (!envio?.html || !envio.text) throw new Error("envio incompleto");
    expect(envio.html).toContain("Contatos feitos ontem");
    expect(envio.html).toContain("Total da equipe:");
    expect(envio.html).toContain("5 mensagens, 3 contatos");
    expect(envio.html).toContain("Enviadas pelo CRM");
    expect(envio.html).toContain("Por número (CRM e celular)");
    expect(envio.html).toContain("Ana");
    expect(envio.html).toContain("Recepção");
    expect(envio.html).not.toContain("Paciente Silva");
    expect(envio.text).toContain("Ana: 4 mensagens, 3 contatos");
  });

  it("falha da conta de contatos não envia o resumo pela metade", async () => {
    mocks.erroContatos = { message: "fn_contatos_feitos" };
    const res = await POST(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).not.toHaveBeenCalled();
    const corpo = (await res.json()) as { data: { enviados: number } };
    expect(corpo.data.enviados).toBe(0);
  });
});
