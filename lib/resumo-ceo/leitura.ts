/**
 * Forma do jsonb de fn_resumo_ceo. O que não cabe aqui não entra no e-mail:
 * nome, telefone e texto de mensagem não têm campo.
 */
import { z } from "zod";

const num = z.number().finite();
const numNulo = z.number().finite().nullable();

export const ResumoCeoSchema = z.object({
  leads: z.object({
    periodo: num,
    anterior: num,
    soma_7d: num,
  }),
  receita: z.object({
    periodo_cents: num,
    anterior_cents: num,
    soma_7d_cents: num,
    vendas_periodo: num,
    vendas_periodo_sem_valor: num,
    vendas_30d: num,
    vendas_30d_sem_valor: num,
    mes_cents: num,
    vendas_mes: num,
    meta_cents: numNulo,
  }),
  consultas: z.object({
    entraram: num,
    anterior: num,
    soma_7d: num,
    agora: num,
    etapa: z.string().nullable(),
  }),
  conversao_30d: z.object({
    leads: num,
    consultas: num,
    vendas: num,
    leads_anterior: num,
    consultas_anterior: num,
    vendas_anterior: num,
  }),
  whatsapp: z.object({
    conversas: num,
    conversas_anterior: num,
    conversas_soma_7d: num,
    respondidas: num,
    sem_resposta: num,
    mediana_min: numNulo,
    recebidas: num,
    enviadas_crm: num,
    enviadas_celular: num,
    aguardando_agora: num,
    aguardando_24h: num,
  }),
  funil: z.array(
    z.object({
      nome: z.string(),
      ganho: z.boolean(),
      agora: num,
      parados_7d: num,
      parados_30d: num,
    }),
  ),
  gargalo: z
    .object({
      nome: z.string(),
      agora: num,
      parados_7d: num,
    })
    .nullable(),
  pipeline_aberto: z.object({
    valor_cents: num,
    com_valor: num,
  }),
  canais: z.array(z.object({ canal: z.string(), leads: num })),
  alertas: z.object({
    tarefas_vencidas: num,
    sem_responsavel: num,
    sessoes: z.array(z.object({ status: z.string(), n: num })),
  }),
});

export type ResumoCeo = z.infer<typeof ResumoCeoSchema>;

export function lerResumoCeo(
  data: unknown,
): { ok: true; dados: ResumoCeo } | { ok: false; erro: string } {
  if (
    data &&
    typeof data === "object" &&
    "erro" in data &&
    typeof (data as { erro?: unknown }).erro === "string"
  ) {
    return { ok: false, erro: (data as { erro: string }).erro };
  }
  const lido = ResumoCeoSchema.safeParse(data);
  if (!lido.success) return { ok: false, erro: "formato_inesperado" };
  return { ok: true, dados: lido.data };
}
