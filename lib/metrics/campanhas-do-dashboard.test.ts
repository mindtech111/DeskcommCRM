import { describe, expect, it } from "vitest";

import { interesseDaOrigem, montarCampanhas } from "./campanhas-do-dashboard";

describe("montarCampanhas", () => {
  const gastos = [
    { ad_id: "111", campaign_id: "C1", campaign_name: "Campanha de SPA", spend: "100.50" },
    { ad_id: "112", campaign_id: "C1", campaign_name: "Campanha de SPA", spend: "50" },
    { ad_id: "200", campaign_id: "C2", campaign_name: "Sem leads", spend: "30" },
  ];

  it("agrupa anúncios por campanha e soma o gasto de todos os anúncios dela", () => {
    const r = montarCampanhas(
      [
        { ad_id: "111", anuncio: "Anúncio: A", leads: 3, agendamentos: 1, vendas: 1, valor_cents: 50000 },
        { ad_id: "112", anuncio: "Anúncio: B", leads: 2, agendamentos: 0, vendas: 0, valor_cents: 0 },
      ],
      [],
      gastos,
    );
    const spa = r.find((c) => c.chave === "meta:C1");
    expect(spa).toMatchObject({ leads: 5, agendamentos: 1, vendas: 1, valor_cents: 50000, investido_cents: 15050 });
    // campanha com gasto e sem lead aparece
    expect(r.find((c) => c.chave === "meta:C2")).toMatchObject({ leads: 0, investido_cents: 3000 });
  });

  it("anúncio sem gasto no período fica pelo título, sem investimento", () => {
    const r = montarCampanhas(
      [{ ad_id: "999", anuncio: "Anúncio: Antigo", leads: 1, agendamentos: 0, vendas: 0, valor_cents: 0 }],
      [],
      gastos,
    );
    expect(r.find((c) => c.nome === "Antigo")).toMatchObject({ investido_cents: null, canal: "Meta Ads" });
  });

  it("sem leitura da Meta, nada recebe investimento e outros canais entram pelo rótulo", () => {
    const r = montarCampanhas(
      [{ ad_id: "111", anuncio: "Anúncio: A", leads: 1, agendamentos: 0, vendas: 0, valor_cents: 0 }],
      [
        { anuncio: "disparo_revi", canal: "Vitaminas Brasil", leads: 6, agendamentos: 0, vendas: 0, valor_cents: 0 },
        { anuncio: "Anúncio: A", canal: "Meta Ads", leads: 1, agendamentos: 0, vendas: 0, valor_cents: 0 },
      ],
      null,
    );
    expect(r).toHaveLength(2);
    expect(r.every((c) => c.investido_cents === null)).toBe(true);
  });
});

describe("interesseDaOrigem", () => {
  it("lê o tema da campanha e cai para o título do anúncio", () => {
    expect(interesseDaOrigem("Campanha de Nutrologia - 24-11-26", null)).toBe("Nutrologia");
    expect(interesseDaOrigem("CAMPANHA GENERALISTA", "Tricologista em Alphaville")).toBe("Tricologia");
    expect(interesseDaOrigem(null, "Seu momento de relaxar está na Inochi")).toBe("SPA");
    expect(interesseDaOrigem("CAMPANHA GENERALISTA", "Venha conhecer a Inochi")).toBeNull();
  });
});
