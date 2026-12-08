import { describe, expect, it } from "vitest";

import { acoesSugeridas } from "./acoes";
import type { ResumoCeo } from "./leitura";
import { resumoVazio } from "./fixture";

describe("ações do resumo", () => {
  it("devolve no máximo três, na ordem de prioridade", () => {
    const dados: ResumoCeo = {
      ...resumoVazio(),
      whatsapp: { ...resumoVazio().whatsapp, aguardando_24h: 2 },
      gargalo: { nome: "Em contato", agora: 10, parados_7d: 8 },
      receita: {
        ...resumoVazio().receita,
        vendas_30d: 10,
        vendas_30d_sem_valor: 4,
        meta_cents: 100,
        mes_cents: 0,
      },
      alertas: {
        tarefas_vencidas: 3,
        sem_responsavel: 1,
        sessoes: [{ status: "STOPPED", n: 1 }],
      },
    };
    const acoes = acoesSugeridas({ dados, diaDoMes: 10, diasNoMes: 31, leadsMediaJanela: 0 });
    expect(acoes).toHaveLength(3);
    expect(acoes[0]).toContain("WhatsApp");
    expect(acoes[1]).toContain("24 horas");
    expect(acoes[2]).toContain("Em contato");
  });

  it("não inventa ação quando nada dispara", () => {
    expect(
      acoesSugeridas({ dados: resumoVazio(), diaDoMes: 2, diasNoMes: 31, leadsMediaJanela: 0 }),
    ).toEqual([]);
  });
});
