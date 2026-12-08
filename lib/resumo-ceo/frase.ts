import type { JanelaDoResumo } from "./janela";
import type { ResumoCeo } from "./leitura";
import { reais } from "./moeda";

export function fraseDoDia(
  janela: JanelaDoResumo,
  dados: ResumoCeo,
): { titulo: string; apoio: string } {
  const leads = Math.round(dados.leads.periodo);
  const media = dados.leads.soma_7d / 7;
  const leadsTxt =
    leads === 0 ? "nenhum lead novo" : leads === 1 ? "1 lead novo" : `${leads} leads novos`;
  const vs =
    media <= 0
      ? ""
      : leads < media
        ? ", abaixo da média de 7 dias"
        : leads > media
          ? ", acima da média de 7 dias"
          : ", na média de 7 dias";
  const receita = dados.receita.periodo_cents;
  const vendas = Math.round(dados.receita.vendas_periodo);
  const recTxt =
    receita > 0
      ? `receita de ${reais(receita)}`
      : vendas === 0
        ? "nenhuma venda com valor"
        : vendas === 1
          ? "1 venda fechada sem valor preenchido"
          : `${vendas} vendas fechadas sem valor preenchido`;
  const quando = janela.fimDeSemana ? "No fim de semana" : "No dia";
  const titulo = `${quando}: ${leadsTxt}${vs} e ${recTxt}.`;
  const gargalo =
    dados.gargalo && dados.gargalo.parados_7d > 0
      ? ` O gargalo é ${dados.gargalo.nome}, com ${Math.round(dados.gargalo.parados_7d)} leads parados há mais de 7 dias.`
      : "";
  const apoio = janela.fimDeSemana
    ? `Este resumo cobre sábado e domingo.${gargalo}`
    : gargalo.trim() || "Nenhuma etapa concentra leads parados há mais de 7 dias.";
  return { titulo, apoio };
}
