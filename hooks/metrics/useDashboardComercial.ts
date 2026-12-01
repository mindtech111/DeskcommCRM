"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { FRESCURA_DA_TELA_MS } from "@/lib/query/frescura";

import type { CampanhaDoDashboard } from "@/lib/metrics/campanhas-do-dashboard";

import type { FiltroComercial, Oportunidade, RespostaComercial } from "./usePainelComercial";

export interface RespostaDashboard extends Omit<RespostaComercial, "prioridades"> {
  prioridades: Array<Oportunidade & { interesse: string | null; nota: "quente" | "morno" | "frio"; motivos: string[] }>;
  equipe_leads_sem_responsavel?: number;
  /** Null = leitura da equipe falhou (o resto do dashboard segue). */
  equipe: Array<{
    user_id: string;
    nome: string | null;
    leads: number;
    agendamentos: number;
    vendas: number;
    conversao: number | null;
    resposta_p50_segundos: number | null;
    amostra_resposta: number;
    mensagens: number;
  }> | null;
  campanhas: CampanhaDoDashboard[];
  meta_ads: {
    conectado: boolean;
    falha: string | null;
    investido_cents: number | null;
    investido_anterior_cents: number | null;
    /** Leads do período que chegaram por um anúncio da Meta (base do custo por lead). */
    leads_de_anuncio?: number;
    dias_medidos: number;
    lido_em: string | null;
  };
  anterior: {
    inicio: string;
    fim: string;
    kpis: RespostaComercial["kpis"];
    funil_topo: number | null;
    funil_fim: number | null;
    leads_de_anuncio?: number;
  };
  extra: {
    ciclo_medio_dias: number | null;
    meta_mensal_cents: number | null;
    vendas_mes: { quantidade: number; valor_cents: number };
    /** Pendências de agora (não dependem do período, exceto vendas sem valor). */
    pendencias?: {
      sem_responsavel: number;
      vendas_sem_valor: number;
      sem_resposta: number;
      sem_resposta_24h: number;
      /** Última mensagem do cliente é só despedida (obrigada, ok, figurinha): não conta acima. */
      sem_resposta_despedida?: number;
      tarefas_vencidas: number;
      tarefas_hoje: number;
    };
    /** Conversas com a última mensagem do cliente: precisam de resposta primeiro, despedidas depois. */
    aguardando?: ConversaAguardando[];
    /** Tempo da criação até a primeira chegada em cada etapa (safra do período). */
    tempos_etapas?: Array<{ stage_id: string; nome: string; leads: number; media_dias: number | null; mediana_dias: number | null }>;
  };
}

export interface ConversaAguardando {
  conversation_id: string;
  contact_id: string | null;
  /** Nome pronto para a tela (o servidor aplica nomeDoContato). */
  nome: string;
  last_inbound_at: string;
  despedida: boolean;
  tipo: string | null;
  previa: string;
}

export function useDashboardComercial(f: FiltroComercial) {
  return useQuery({
    queryKey: ["metrics", "dashboard", f.inicio, f.fim, f.pipeline] as const,
    queryFn: () => {
      const q = new URLSearchParams({ inicio: f.inicio, fim: f.fim });
      if (f.pipeline) q.set("pipeline", f.pipeline);
      return apiClient.get<{ data: RespostaDashboard }>(`/api/v1/metrics/dashboard?${q}`, { timeoutMs: 25_000 });
    },
    staleTime: FRESCURA_DA_TELA_MS,
    refetchInterval: 120_000,
    placeholderData: (anterior) => anterior,
  });
}
