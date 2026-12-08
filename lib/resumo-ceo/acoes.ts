/**
 * Três ações, no máximo, por regra fixa. Sem modelo e sem API paga.
 * A ordem é a prioridade: canal mudo e conversa parada vêm antes do funil,
 * e o funil vem antes da higiene de cadastro.
 */
import type { ResumoCeo } from "./leitura";

export interface SinaisDeAcao {
  dados: ResumoCeo;
  /** Dia do mês em São Paulo, no dia em que o e-mail sai. */
  diaDoMes: number;
  diasNoMes: number;
  /** Média diária de 7 dias, já escalada para o tamanho da janela. */
  leadsMediaJanela: number;
}

function qtd(n: number, um: string, varios: string): string {
  const valor = Math.round(n);
  return `${valor} ${valor === 1 ? um : varios}`;
}

const STATUS_FORA = new Set(["STOPPED", "FAILED", "SCAN_QR_CODE", "STARTING"]);

export function sessoesForaDoAr(dados: ResumoCeo): number {
  return dados.alertas.sessoes.reduce((soma, sessao) => {
    if (sessao.status === "WORKING") return soma;
    if (STATUS_FORA.has(sessao.status) || sessao.status.length > 0) return soma + sessao.n;
    return soma;
  }, 0);
}

export function acoesSugeridas(sinais: SinaisDeAcao): string[] {
  const { dados } = sinais;
  const lista: string[] = [];
  const fora = sessoesForaDoAr(dados);
  if (fora > 0) {
    lista.push(`Reconectar o WhatsApp: ${qtd(fora, "sessão fora do ar", "sessões fora do ar")}.`);
  }
  if (dados.whatsapp.aguardando_24h > 0) {
    lista.push(
      `Responder ${qtd(dados.whatsapp.aguardando_24h, "conversa que espera", "conversas que esperam")} há mais de 24 horas.`,
    );
  }
  if (dados.gargalo && dados.gargalo.parados_7d > 0) {
    lista.push(
      `Revisar a etapa ${dados.gargalo.nome}: ${qtd(dados.gargalo.parados_7d, "lead parado", "leads parados")} há mais de 7 dias.`,
    );
  }
  if (dados.receita.vendas_30d_sem_valor > 0) {
    lista.push(
      `Preencher o valor de ${qtd(dados.receita.vendas_30d_sem_valor, "venda", "vendas")} dos últimos 30 dias (${Math.round(dados.receita.vendas_30d)} fechadas). A receita só soma o que está preenchido.`,
    );
  }
  if (dados.alertas.tarefas_vencidas > 0) {
    lista.push(
      `Fechar ou reagendar ${qtd(dados.alertas.tarefas_vencidas, "tarefa vencida", "tarefas vencidas")}.`,
    );
  }
  if (dados.alertas.sem_responsavel > 0) {
    lista.push(
      `Atribuir responsável a ${qtd(dados.alertas.sem_responsavel, "oportunidade aberta", "oportunidades abertas")}.`,
    );
  }
  if (sinais.leadsMediaJanela > 0 && dados.leads.periodo < sinais.leadsMediaJanela * 0.7) {
    lista.push("Leads novos ficaram abaixo da média dos 7 dias anteriores.");
  }
  if (dados.receita.meta_cents != null && dados.receita.meta_cents > 0 && sinais.diaDoMes >= 7) {
    const ritmo = sinais.diaDoMes / sinais.diasNoMes;
    if (dados.receita.mes_cents < dados.receita.meta_cents * ritmo * 0.7) {
      const pct = Math.round((dados.receita.mes_cents / dados.receita.meta_cents) * 100);
      lista.push(`O mês está em ${pct}% da meta de receita.`);
    }
  }
  return lista.slice(0, 3);
}
