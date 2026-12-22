import { describe, expect, it } from "vitest";

import {
  bounce,
  engajamento,
  filtrarRelatorio,
  linhaDoCrm,
  linhaImportada,
  ordenarRelatorio,
  segmentacaoDoFiltro,
  totaisDoRelatorio,
  type LinhaDoRelatorio,
} from "./relatorio";

const importada = (p: Record<string, unknown>) =>
  linhaImportada({
    id: "i", source: "revi", name: "m", template_name: "m", sent_at: "2026-12-17T11:35:00Z",
    recipients_count: 1000, sent_count: 906, delivered_count: 906, read_count: 543, click_count: 0,
    reply_count: 10, error_count: 94, opt_out_count: 6, order_count: 0, revenue_cents: 0, cost_cents: 32616, ...p,
  });

const rascunho: LinhaDoRelatorio = linhaDoCrm(
  { id: "r", name: "Rascunho", status: "draft", started_at: null, created_at: "2026-12-20T12:00:00Z" },
  undefined,
);

describe("relatório de campanhas", () => {
  it("usa os denominadores declarados", () => {
    const l = importada({});
    expect(engajamento(l)).toBeCloseTo(10 / 906);
    expect(bounce(l)).toBeCloseTo(0.094);
  });

  it("soma só o que saiu, e o bounce do total usa destinatários", () => {
    const t = totaisDoRelatorio([importada({}), importada({ recipients_count: 250, sent_count: 105, error_count: 145 }), rascunho]);
    expect(t.campanhas).toBe(2);
    expect(t.enviadas).toBe(1011);
    expect(t.bounce).toBeCloseTo(239 / 1250);
  });

  it("sem campanha enviada a taxa é nula, nunca zero", () => {
    const t = totaisDoRelatorio([rascunho]);
    expect([t.engajamento, t.bounce, t.reativacao, t.reativacao_media]).toEqual([null, null, null, null]);
  });

  it("canal que não mede clique devolve nulo, e só modelo tem custo", () => {
    const base = { id: "c", name: "c", status: "completed", started_at: "2026-12-20T12:00:00Z", created_at: "2026-12-20T12:00:00Z" };
    const r = { delivered_count: 100, sent_count: 100 };
    expect(linhaDoCrm(base, r).cliques).toBeNull();
    expect(linhaDoCrm(base, r).custo_centavos).toBe(0);
    expect(linhaDoCrm({ ...base, meta_template_name: "x" }, r).custo_centavos).toBe(3217);
  });

  it("filtra o período pelo dia de Brasília e deixa rascunho de fora dele", () => {
    // 01h UTC do dia 18 ainda é dia 17 em Brasília.
    const l = importada({ sent_at: "2026-12-18T01:00:00Z" });
    expect(filtrarRelatorio([l, rascunho], { de: "2026-12-17", ate: "2026-12-17" })).toEqual([l]);
    expect(filtrarRelatorio([l, rascunho], { de: "2026-12-18" })).toEqual([]);
    expect(filtrarRelatorio([l, rascunho], {})).toHaveLength(2);
    expect(filtrarRelatorio([l, rascunho], { busca: "RASC" })).toEqual([rascunho]);
  });

  it("ordena da mais nova para a mais antiga, com o que não saiu no topo", () => {
    const velha = importada({ id: "v", sent_at: "2026-11-24T12:25:00+00:00" });
    const nova = importada({ id: "n" });
    expect(ordenarRelatorio([velha, nova, rascunho]).map((l) => l.id)).toEqual(["r", "n", "v"]);
  });

  it("descreve só os critérios usados", () => {
    expect(
      segmentacaoDoFiltro({ selecao_aleatoria: true, min_dias_desde_ultima_campanha: 0, sem_tags: [], limite: 250 }),
    ).toEqual([
      { filtro: "Ordenado por", valor: "Aleatório" },
      { filtro: "Mínimo de dias desde a última campanha", valor: "0" },
      { filtro: "Máximo de contatos nesta campanha", valor: "250" },
    ]);
  });
});
