import type { ResumoCeo } from "./leitura";

/** Agregados zerados. Os testes preenchem só o que a regra olha. */
export function resumoVazio(): ResumoCeo {
  return {
    leads: { periodo: 0, anterior: 0, soma_7d: 0 },
    receita: {
      periodo_cents: 0,
      anterior_cents: 0,
      soma_7d_cents: 0,
      vendas_periodo: 0,
      vendas_periodo_sem_valor: 0,
      vendas_30d: 0,
      vendas_30d_sem_valor: 0,
      mes_cents: 0,
      vendas_mes: 0,
      meta_cents: null,
    },
    consultas: { entraram: 0, anterior: 0, soma_7d: 0, agora: 0, etapa: "Consulta agendada" },
    conversao_30d: {
      leads: 0,
      consultas: 0,
      vendas: 0,
      leads_anterior: 0,
      consultas_anterior: 0,
      vendas_anterior: 0,
    },
    whatsapp: {
      conversas: 0,
      conversas_anterior: 0,
      conversas_soma_7d: 0,
      respondidas: 0,
      sem_resposta: 0,
      mediana_min: null,
      recebidas: 0,
      enviadas_crm: 0,
      enviadas_celular: 0,
      aguardando_agora: 0,
      aguardando_24h: 0,
    },
    funil: [],
    gargalo: null,
    pipeline_aberto: { valor_cents: 0, com_valor: 0 },
    canais: [],
    alertas: { tarefas_vencidas: 0, sem_responsavel: 0, sessoes: [] },
  };
}
