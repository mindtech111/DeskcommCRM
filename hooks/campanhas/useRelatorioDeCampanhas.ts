"use client";
/** As leituras do relatório de campanhas. Nada aqui escreve. */
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { AnaliseDaCampanha, LinhaDoRelatorio } from "@/lib/campanhas/relatorio";

const ANDANDO = new Set(["preparing", "running", "scheduled"]);

export function useRelatorioDeCampanhas() {
  return useQuery({
    queryKey: ["campanhas", "relatorio"],
    queryFn: async () => (await apiClient.get<{ data: LinhaDoRelatorio[] }>("/api/v1/campaigns/report")).data,
    // Campanha em envio muda sozinha; parada, reconsultar é ver o mesmo número.
    refetchInterval: (q) => (q.state.data?.some((l) => ANDANDO.has(l.status)) ? 30_000 : false),
  });
}

export function useAnaliseDaCampanha(origem: "crm" | "importada", id: string, por: "dia" | "hora") {
  return useQuery({
    queryKey: ["campanhas", "analise", origem, id, por],
    queryFn: async () =>
      (
        await apiClient.get<{ data: AnaliseDaCampanha }>(
          origem === "crm" ? `/api/v1/campaigns/${id}/analysis?por=${por}` : `/api/v1/campaigns/imported/${id}`,
        )
      ).data,
    placeholderData: (anterior) => anterior,
    refetchInterval: (q) => (q.state.data && ANDANDO.has(q.state.data.resumo.status) ? 30_000 : false),
  });
}
