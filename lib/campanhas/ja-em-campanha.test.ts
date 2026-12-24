/** Quem está comprometido com outra campanha: só quem vai receber por ela. */
import { describe, expect, it } from "vitest";

import { contatosJaEmCampanha } from "./consulta-de-audiencia";

type Linha = Record<string, unknown>;

/** PostgREST de mentira que FILTRA, ORDENA e CORTA em mil, como o real. */
function banco(tabelas: Record<string, Linha[]>) {
  return {
    from(tabela: string) {
      let linhas = [...(tabelas[tabela] ?? [])];
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => ((linhas = linhas.filter((l) => l[c] === v)), q),
        neq: (c: string, v: unknown) => ((linhas = linhas.filter((l) => l[c] !== v)), q),
        in: (c: string, v: readonly unknown[]) => ((linhas = linhas.filter((l) => v.includes(l[c]))), q),
        gt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) > v)), q),
        order: (c: string) => (linhas.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1)), q),
        limit: () => q,
        then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: linhas.slice(0, 1000), error: null }).then(ok),
      };
      return q;
    },
  } as never;
}

const campanha = (id: string, status: string) => ({ id, status, organization_id: "o1" });
const linha = (id: string, campaign_id: string, contact_id: string, eligibility_status = "eligible") => ({
  id, campaign_id, contact_id, eligibility_status, organization_id: "o1",
});

describe("contatosJaEmCampanha", () => {
  it("quem ficou fora da lista de um rascunho não fica preso nele", async () => {
    const db = banco({
      campaigns: [campanha("c1", "draft"), campanha("c2", "running"), campanha("c3", "completed")],
      campaign_recipients: [linha("1", "c1", "fora", "excluded"), linha("2", "c2", "dentro"), linha("3", "c3", "terminou")],
    });
    expect([...(await contatosJaEmCampanha(db, "o1"))]).toEqual(["dentro"]);
    expect((await contatosJaEmCampanha(db, "o1", "c2")).size).toBe(0);
  });

  it("lista com mais de mil pessoas é lida inteira", async () => {
    const pessoas = Array.from({ length: 2300 }, (_, i) => linha(String(i).padStart(5, "0"), "c2", `p${i}`));
    const db = banco({ campaigns: [campanha("c2", "running")], campaign_recipients: pessoas });
    expect((await contatosJaEmCampanha(db, "o1")).size).toBe(2300);
  });
});
