/**
 * O cron do resumo do CEO: lista vazia não envia, cada destinatário recebe
 * a própria mensagem, a prévia não envia, e ?para ignora a lista.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resumoVazio } from "@/lib/resumo-ceo/fixture";

const ORG = "22222222-2222-4222-8222-222222222222";

interface Envio {
  to: string;
  fromName?: string;
  headers?: Record<string, string>;
  html?: string;
}

const mocks = vi.hoisted(() => ({
  segredo: () => "0123456789abcdef" as string | null,
  enviar: vi.fn(async (_envio: Envio) => ({ ok: true, id: "email-1" })),
  linhas: [] as Array<{ organization_id: string; resumo_ceo_emails: string[] }>,
  paradas: [] as Array<{ id: string }>,
  resumo: null as unknown,
}));

vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: (envio: Envio) => mocks.enviar(envio),
}));
vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({
    nome: "Clínica Exemplo",
    logoUrl: null,
    accent: "#856839",
    accentFg: "#ffffff",
    origens: { nome: "teste", cor: "teste" },
  }),
}));
vi.mock("@/lib/resumo-ceo/token", async () => {
  const real = await vi.importActual<Record<string, unknown>>("@/lib/resumo-ceo/token");
  return { ...real, segredoDoResumo: () => mocks.segredo() };
});
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (nome: string) => {
      if (nome !== "fn_resumo_ceo") return { data: null, error: { message: nome } };
      return { data: mocks.resumo, error: null };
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

import { GET } from "@/app/api/v1/cron/resumo-ceo/route";

const pedido = (qs = "") => new Request(`http://localhost/api/v1/cron/resumo-ceo${qs}`) as never;

beforeEach(() => {
  mocks.segredo = () => "0123456789abcdef";
  mocks.enviar.mockClear();
  mocks.enviar.mockResolvedValue({ ok: true, id: "email-1" });
  mocks.linhas = [];
  mocks.paradas = [];
  mocks.resumo = resumoVazio();
});

describe("cron resumo-ceo", () => {
  it("lista vazia não envia", async () => {
    mocks.linhas = [
      { organization_id: ORG, resumo_ceo_emails: [] },
      { organization_id: ORG, resumo_ceo_emails: ["nao-e-email"] },
    ];
    const res = await GET(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).not.toHaveBeenCalled();
    const corpo = (await res.json()) as { data: { enviados: number } };
    expect(corpo.data.enviados).toBe(0);
  });

  it("sem nenhuma organização também não envia", async () => {
    const res = await GET(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).not.toHaveBeenCalled();
  });

  it("manda um e-mail por destinatário, com o descadastro dele", async () => {
    mocks.linhas = [
      { organization_id: ORG, resumo_ceo_emails: ["Ana@Exemplo.com", "b@exemplo.com"] },
    ];
    const res = await GET(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).toHaveBeenCalledTimes(2);
    const primeiro = mocks.enviar.mock.calls[0]?.[0];
    const segundo = mocks.enviar.mock.calls[1]?.[0];
    if (
      !primeiro ||
      !segundo ||
      !primeiro.headers ||
      !segundo.headers ||
      !primeiro.html ||
      !primeiro.fromName
    ) {
      throw new Error("envio incompleto");
    }
    expect(primeiro.to).toBe("ana@exemplo.com");
    expect(segundo.to).toBe("b@exemplo.com");
    expect(primeiro.fromName).toBe("Clínica Exemplo · Resumo diário");
    expect(primeiro.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(primeiro.headers["List-Unsubscribe"]).toContain("/resumo-ceo/descadastro?t=");
    expect(primeiro.headers["List-Unsubscribe"]).not.toBe(segundo.headers["List-Unsubscribe"]);
    expect(primeiro.html).toContain("Ver no CRM");
    expect(primeiro.html).not.toContain("+55");
  });

  it("prévia devolve HTML e não envia", async () => {
    mocks.linhas = [{ organization_id: ORG, resumo_ceo_emails: ["a@exemplo.com"] }];
    const res = await GET(pedido("?previa=1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Prévia");
    expect(mocks.enviar).not.toHaveBeenCalled();
  });

  it("?para envia só para o endereço pedido, mesmo com a lista vazia", async () => {
    mocks.linhas = [{ organization_id: ORG, resumo_ceo_emails: [] }];
    const res = await GET(pedido("?para=diretoria@exemplo.com"));
    expect(res.status).toBe(200);
    expect(mocks.enviar).toHaveBeenCalledTimes(1);
    expect(mocks.enviar.mock.calls[0]?.[0]).toMatchObject({ to: "diretoria@exemplo.com" });
  });

  it("sem segredo de assinatura não envia", async () => {
    mocks.segredo = () => null;
    mocks.linhas = [{ organization_id: ORG, resumo_ceo_emails: ["a@exemplo.com"] }];
    const res = await GET(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).not.toHaveBeenCalled();
    const corpo = (await res.json()) as { data: { resultados: Array<{ motivo?: string }> } };
    expect(corpo.data.resultados[0]?.motivo).toBe("sem_segredo_de_assinatura");
  });

  it("organização parada não recebe", async () => {
    mocks.paradas = [{ id: ORG }];
    mocks.linhas = [{ organization_id: ORG, resumo_ceo_emails: ["a@exemplo.com"] }];
    const res = await GET(pedido());
    expect(res.status).toBe(200);
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
});
