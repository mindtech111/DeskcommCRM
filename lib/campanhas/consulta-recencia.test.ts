import { describe, expect, it } from "vitest";

import { contatosComCampanhaRecente, contatosComCompraRecente } from "./consulta-de-audiencia";

function adminFalso(tabelas: Record<string, Record<string, unknown>[]>) {
  const paginas = new Map<string, number>();
  return {
    from(tabela: string) {
      const linhas = tabelas[tabela] ?? [];
      const filtros: Array<(l: Record<string, unknown>) => boolean> = [];
      const api = {
        select() {
          return api;
        },
        eq(coluna: string, valor: unknown) {
          filtros.push((l) => l[coluna] === valor);
          return api;
        },
        not(coluna: string, op: string, valor: unknown) {
          if (op === "is" && valor === null) filtros.push((l) => l[coluna] != null);
          return api;
        },
        gte(coluna: string, valor: string) {
          filtros.push((l) => String(l[coluna] ?? "") >= valor);
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return api;
        },
        or() {
          return api;
        },
        then(resolve: (v: { data: Record<string, unknown>[]; error: null }) => unknown) {
          const n = paginas.get(tabela) ?? 0;
          paginas.set(tabela, n + 1);
          const data = n === 0 ? linhas.filter((l) => filtros.every((f) => f(l))) : [];
          return Promise.resolve(resolve({ data, error: null }));
        },
      };
      return api;
    },
  };
}

describe("recência da audiência", () => {
  const agora = new Date("2026-12-20T12:00:00.000Z");

  it("mínimo de dias desde a última campanha pega só sent_at dentro da janela, na mesma organização", async () => {
    const admin = adminFalso({
      campaign_recipients: [
        {
          id: "r1",
          organization_id: "org-a",
          contact_id: "c-recente",
          sent_at: "2026-12-18T12:00:00.000Z",
        },
        {
          id: "r2",
          organization_id: "org-a",
          contact_id: "c-antigo",
          sent_at: "2026-11-01T12:00:00.000Z",
        },
        {
          id: "r3",
          organization_id: "org-b",
          contact_id: "c-outra-org",
          sent_at: "2026-12-19T12:00:00.000Z",
        },
        {
          id: "r4",
          organization_id: "org-a",
          contact_id: "c-ainda-nao-saiu",
          sent_at: null,
        },
      ],
    });
    const ids = await contatosComCampanhaRecente(admin as never, "org-a", 7, agora);
    expect([...ids]).toEqual(["c-recente"]);
  });

  it("mínimo de dias desde a última compra usa won + closed_at; quem nunca comprou não entra no conjunto", async () => {
    const admin = adminFalso({
      crm_leads: [
        {
          id: "l1",
          organization_id: "org-a",
          contact_id: "c-comprou",
          status: "won",
          created_at: "2026-12-01T00:00:00.000Z",
          closed_at: "2026-12-15T00:00:00.000Z",
        },
        {
          id: "l2",
          organization_id: "org-a",
          contact_id: "c-aberto",
          status: "open",
          created_at: "2026-12-01T00:00:00.000Z",
          closed_at: null,
        },
      ],
    });
    const ids = await contatosComCompraRecente(admin as never, "org-a", 30, agora);
    expect([...ids]).toEqual(["c-comprou"]);
    expect(ids.has("c-nunca")).toBe(false);
  });

  it("última compra do contato (planilha) entra no mesmo conjunto, mesmo sem ganho no CRM", async () => {
    const admin = adminFalso({
      crm_leads: [],
      contacts: [
        {
          id: "c-loja",
          organization_id: "org-a",
          created_at: "2026-01-01T00:00:00.000Z",
          last_purchase_at: "2026-12-18T00:00:00.000Z",
        },
        {
          id: "c-antiga",
          organization_id: "org-a",
          created_at: "2026-01-02T00:00:00.000Z",
          last_purchase_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    const ids = await contatosComCompraRecente(admin as never, "org-a", 30, agora);
    expect([...ids]).toEqual(["c-loja"]);
  });
});
