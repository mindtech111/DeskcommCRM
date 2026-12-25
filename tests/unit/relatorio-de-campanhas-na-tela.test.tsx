/**
 * A tela de Campanhas como relatório: os cartões somam o que está na lista, o
 * histórico importado aparece rotulado e abre na análise dele, e nenhuma ação de
 * envio existe para uma campanha que não aconteceu aqui.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));

import { ListaDeCampanhas } from "@/app/app/campaigns/_client";
import { CampanhaImportada } from "@/app/app/campaigns/imported/[id]/_client";
import type { AnaliseDaCampanha, LinhaDoRelatorio } from "@/lib/campanhas/relatorio";

const base: LinhaDoRelatorio = {
  id: "a", origem: "revi", nome: "modelo_a", modelo: "modelo_a", status: "completed",
  enviada_em: "2026-12-17T11:35:00Z", criada_em: "2026-12-17T11:35:00Z",
  destinatarios: 1000, enviadas: 906, entregues: 906, lidas: 543, cliques: 0, respostas: 10,
  erros: 94, opt_out: 6, pedidos: 0, receita_centavos: 0, custo_centavos: 32616,
};
const linhas: LinhaDoRelatorio[] = [
  base,
  { ...base, id: "b", nome: "modelo_b", modelo: "modelo_b", enviada_em: "2026-11-24T12:25:00Z", destinatarios: 250, enviadas: 213, erros: 37, respostas: 8, custo_centavos: 7668 },
  { ...base, id: "c", origem: "crm", nome: "Rascunho novo", modelo: null, status: "draft", enviada_em: null, destinatarios: 0, enviadas: 0, erros: 0, respostas: 0, cliques: null, custo_centavos: 0 },
];
const analise: AnaliseDaCampanha = {
  resumo: base,
  mensagem: "Olá, texto da campanha",
  segmentacao: [{ filtro: "Ordenado por", valor: "Aleatório" }],
  funil: [
    { etapa: "recebido", pessoas: 906, pedidos: 0, receita_centavos: 0 },
    { etapa: "lido", pessoas: 543, pedidos: 0, receita_centavos: 0 },
    { etapa: "engajado", pessoas: 10, pedidos: 0, receita_centavos: 0 },
  ],
  serie: [{ momento: "2026-12-17", lidas: 529, cliques: 0, respostas: 8, receita_centavos: 0 }],
  tem_por_hora: false,
};

function montar(el: React.ReactElement) {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cliente}>{el}</QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  api.get.mockImplementation(async (rota: string) => {
    if (rota === "/api/v1/campaigns/report") return { data: linhas };
    if (rota === "/api/v1/campaigns/qualidade") return { data: [] };
    if (rota === "/api/v1/campaigns/imported/a") return { data: analise };
    throw new Error(`rota inesperada: ${rota}`);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("relatório de campanhas na tela", () => {
  it("soma os cartões, rotula o importado e leva para a análise certa", async () => {
    montar(<ListaDeCampanhas />);
    expect(await screen.findByText("1.119")).toBeInTheDocument(); // 906 + 213, sem o rascunho
    expect(screen.getByText(/R\$\s402,84/)).toBeInTheDocument();
    // 11:35 UTC é 08:35 na clínica, seja qual for o fuso de quem olha.
    expect(screen.getByText(/17\/12\/2026,? 08:35/)).toBeInTheDocument();
    expect(screen.getAllByText(/Importada da Revi/)).toHaveLength(2);
    expect(screen.getByRole("link", { name: "modelo_a" })).toHaveAttribute("href", "/app/campaigns/imported/a");
    expect(screen.getByRole("link", { name: "Rascunho novo" })).toHaveAttribute("href", "/app/campaigns/c");
  });

  it("só oferece o guia de uso quando a organização tem um", async () => {
    montar(<ListaDeCampanhas temGuia />);
    expect(await screen.findByRole("link", { name: "Baixar guia de uso" })).toHaveAttribute(
      "href",
      "/api/v1/campaigns/guide",
    );
    cleanup();
    montar(<ListaDeCampanhas />);
    await screen.findByText("1.119");
    expect(screen.queryByRole("link", { name: "Baixar guia de uso" })).toBeNull();
  });

  it("a busca muda a lista e os cartões juntos", async () => {
    montar(<ListaDeCampanhas />);
    fireEvent.change(await screen.findByLabelText("Buscar campanha"), { target: { value: "modelo_b" } });
    expect(screen.queryByRole("link", { name: "modelo_a" })).toBeNull();
    expect(screen.queryByText("1.119")).toBeNull();
    expect(screen.getByText(/R\$\s76,68/)).toBeInTheDocument();
  });

  it("compara duas marcadas", async () => {
    montar(<ListaDeCampanhas />);
    const caixas = await screen.findAllByRole("checkbox");
    expect(screen.getByRole("button", { name: "Comparar (0)" })).toBeDisabled();
    fireEvent.click(caixas[0]!);
    fireEvent.click(caixas[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Comparar (2)" }));
    const janela = await screen.findByRole("dialog");
    expect(within(janela).getByText("9,40%")).toBeInTheDocument();
  });

  it("a importada mostra análise e detalhes, sem nenhuma ação de envio", async () => {
    montar(<CampanhaImportada id="a" />);
    expect(await screen.findByRole("heading", { name: /modelo_a/ })).toBeInTheDocument();
    expect(screen.getByText(/R\$\s326,16/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /iniciar|preparar|duplicar|enviar/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ver detalhes da campanha" }));
    expect(await screen.findByText("Olá, texto da campanha")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Aplicar segmentação" })).toHaveAttribute(
      "href",
      "/app/campaigns/new?copiar_importada=a",
    );
  });
});
