/**
 * O relatório de campanhas: as contas da tela que a equipe já lia na ferramenta
 * anterior (disparos, engajamento, bounce, reativação), sobre as campanhas do
 * CRM e sobre o histórico importado, com a MESMA régua para as duas.
 *
 * Denominadores, declarados porque a tela os mostra na ajuda de cada cartão:
 *
 *   engajamento = (respostas + cliques) / enviadas
 *   bounce      = erros / destinatários
 *   reativação  = pedidos em até 7 dias / enviadas
 *   ROI         = receita / custo
 *
 * O bounce do TOTAL usa destinatários, como o de cada campanha. A ferramenta
 * anterior dividia o total por enviadas e a linha por destinatários — duas
 * réguas com o mesmo nome, e o total saía maior que o de quase toda linha.
 */
import { custoEstimadoDaCampanha } from "./disparo-oficial";
import type { StatusDaCampanha } from "./tipos";

/** Receita e pedidos contam até este prazo depois do envio (migration 0706). */
export const DIAS_DE_ATRIBUICAO = 7;

export interface LinhaDoRelatorio {
  id: string;
  /** `crm` = saiu daqui. Qualquer outro valor é o histórico de outra ferramenta. */
  origem: string;
  nome: string;
  modelo: string | null;
  status: StatusDaCampanha;
  /** Quando começou a sair. `null` = ainda não saiu. */
  enviada_em: string | null;
  criada_em: string;
  destinatarios: number;
  enviadas: number;
  entregues: number;
  lidas: number;
  /** `null` = o canal não mede clique. Diferente de zero clique. */
  cliques: number | null;
  respostas: number;
  erros: number;
  opt_out: number;
  pedidos: number;
  receita_centavos: number;
  custo_centavos: number;
}

export interface EtapaDoFunilDaCampanha {
  etapa: "recebido" | "lido" | "engajado";
  pessoas: number;
  /** `null` = a origem não separa a venda por etapa. */
  pedidos: number | null;
  receita_centavos: number | null;
}

export interface PontoDaSerie {
  /** `AAAA-MM-DD` por dia, `AAAA-MM-DDTHH:00` por hora — já no horário de Brasília. */
  momento: string;
  lidas: number;
  cliques: number;
  respostas: number;
  receita_centavos: number;
}

export interface FiltroUsado {
  filtro: string;
  valor: string;
}

export interface AnaliseDaCampanha {
  resumo: LinhaDoRelatorio;
  mensagem: string | null;
  segmentacao: FiltroUsado[];
  funil: EtapaDoFunilDaCampanha[];
  serie: PontoDaSerie[];
  /** Histórico importado só tem série por dia. */
  tem_por_hora: boolean;
}

export interface TotaisDoRelatorio {
  campanhas: number;
  destinatarios: number;
  enviadas: number;
  receita_centavos: number;
  custo_centavos: number;
  engajamento: number | null;
  bounce: number | null;
  reativacao: number | null;
  /** Pedidos por campanha. */
  reativacao_media: number | null;
}

/** Divisão que não mente: sem denominador, `null`, nunca 0. */
export function razao(numerador: number, denominador: number): number | null {
  return denominador > 0 ? numerador / denominador : null;
}

export function engajamento(l: Pick<LinhaDoRelatorio, "respostas" | "cliques" | "enviadas">): number | null {
  return razao(l.respostas + (l.cliques ?? 0), l.enviadas);
}

export function bounce(l: Pick<LinhaDoRelatorio, "erros" | "destinatarios">): number | null {
  return razao(l.erros, l.destinatarios);
}

/** Só entra na soma o que saiu: rascunho não é campanha feita. */
export function totaisDoRelatorio(linhas: readonly LinhaDoRelatorio[]): TotaisDoRelatorio {
  const saiu = linhas.filter((l) => l.enviada_em !== null);
  const soma = (f: (l: LinhaDoRelatorio) => number) => saiu.reduce((s, l) => s + f(l), 0);
  const enviadas = soma((l) => l.enviadas);
  const destinatarios = soma((l) => l.destinatarios);
  const pedidos = soma((l) => l.pedidos);
  return {
    campanhas: saiu.length,
    destinatarios,
    enviadas,
    receita_centavos: soma((l) => l.receita_centavos),
    custo_centavos: soma((l) => l.custo_centavos),
    engajamento: razao(soma((l) => l.respostas + (l.cliques ?? 0)), enviadas),
    bounce: razao(soma((l) => l.erros), destinatarios),
    reativacao: razao(pedidos, enviadas),
    reativacao_media: razao(pedidos, saiu.length),
  };
}

/** Dia de Brasília (`AAAA-MM-DD`) de um instante. */
export function diaEmBrasilia(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}

/** Filtro da tela. Sem período, tudo entra; com período, só o que saiu nele. */
export function filtrarRelatorio(
  linhas: readonly LinhaDoRelatorio[],
  f: { de?: string; ate?: string; busca?: string; status?: string },
): LinhaDoRelatorio[] {
  const busca = (f.busca ?? "").trim().toLowerCase();
  return linhas.filter((l) => {
    if (f.status && l.status !== f.status) return false;
    if (busca && !`${l.nome} ${l.modelo ?? ""}`.toLowerCase().includes(busca)) return false;
    if (f.de || f.ate) {
      if (!l.enviada_em) return false;
      const dia = diaEmBrasilia(l.enviada_em);
      if (f.de && dia < f.de) return false;
      if (f.ate && dia > f.ate) return false;
    }
    return true;
  });
}

/** Mais nova primeiro; o que ainda não saiu fica no topo, pela data de criação. */
export function ordenarRelatorio(linhas: readonly LinhaDoRelatorio[]): LinhaDoRelatorio[] {
  return [...linhas].sort((a, b) => {
    if ((a.enviada_em === null) !== (b.enviada_em === null)) return a.enviada_em === null ? -1 : 1;
    return Date.parse(b.enviada_em ?? b.criada_em) - Date.parse(a.enviada_em ?? a.criada_em);
  });
}

const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

/** Linha de `campaigns` + linha de `fn_campaigns_report`. */
export function linhaDoCrm(
  c: Record<string, unknown>,
  r: Record<string, unknown> | undefined,
  categoria?: string | null,
): LinhaDoRelatorio {
  const entregues = n(r?.delivered_count);
  const modelo = (c.meta_template_name as string | null) ?? null;
  return {
    id: c.id as string,
    origem: "crm",
    nome: c.name as string,
    modelo,
    status: c.status as StatusDaCampanha,
    enviada_em: (c.started_at as string | null) ?? null,
    criada_em: c.created_at as string,
    destinatarios: n(r?.recipients_count),
    enviadas: n(r?.sent_count),
    entregues,
    lidas: n(r?.read_count),
    cliques: null,
    respostas: n(r?.reply_count),
    erros: n(r?.error_count),
    opt_out: n(r?.opt_out_count),
    pedidos: n(r?.order_count),
    receita_centavos: n(r?.revenue_cents),
    // Só o canal por modelo é cobrado por mensagem.
    custo_centavos: modelo ? Math.round(custoEstimadoDaCampanha(entregues, categoria) * 100) : 0,
  };
}

export function funilDoCrm(l: LinhaDoRelatorio, r: Record<string, unknown> | undefined): EtapaDoFunilDaCampanha[] {
  return [
    { etapa: "recebido", pessoas: l.entregues, pedidos: l.pedidos, receita_centavos: l.receita_centavos },
    { etapa: "lido", pessoas: l.lidas, pedidos: n(r?.read_order_count), receita_centavos: n(r?.read_revenue_cents) },
    {
      etapa: "engajado",
      pessoas: l.respostas,
      pedidos: n(r?.reply_order_count),
      receita_centavos: n(r?.reply_revenue_cents),
    },
  ];
}

/** Linha de `imported_campaigns`. */
export function linhaImportada(c: Record<string, unknown>): LinhaDoRelatorio {
  return {
    id: c.id as string,
    origem: c.source as string,
    nome: c.name as string,
    modelo: (c.template_name as string | null) ?? null,
    status: "completed",
    enviada_em: c.sent_at as string,
    criada_em: c.sent_at as string,
    destinatarios: n(c.recipients_count),
    enviadas: n(c.sent_count),
    entregues: n(c.delivered_count),
    lidas: n(c.read_count),
    cliques: c.click_count == null ? null : n(c.click_count),
    respostas: n(c.reply_count),
    erros: n(c.error_count),
    opt_out: n(c.opt_out_count),
    pedidos: n(c.order_count),
    receita_centavos: n(c.revenue_cents),
    custo_centavos: n(c.cost_cents),
  };
}

/** Rótulo de cada critério do público, na ordem em que a tela mostra. */
export function segmentacaoDoFiltro(filtro: Record<string, unknown> | null): FiltroUsado[] {
  const f = filtro ?? {};
  const saida: FiltroUsado[] = [];
  const lista = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");
  const por = (rotulo: string, valor: string) => {
    if (valor !== "") saida.push({ filtro: rotulo, valor });
  };
  const numero = (v: unknown) => (typeof v === "number" ? String(v) : "");
  if (f.selecao_aleatoria === true) por("Ordenado por", "Aleatório");
  por("Com alguma destas etiquetas", lista(f.com_alguma_tag));
  por("Com todas estas etiquetas", lista(f.com_todas_tags));
  por("Sem nenhuma destas etiquetas", lista(f.sem_tags));
  por("Modelos excluídos", lista(f.excluir_quem_recebeu_modelos));
  por("Mínimo de dias desde a última campanha", numero(f.min_dias_desde_ultima_campanha));
  por("Mínimo de dias desde a última compra", numero(f.min_dias_desde_ultima_compra));
  por("Sem falar com a gente há (dias)", numero(f.sem_interacao_ha_dias));
  if (Array.isArray(f.funis) && f.funis.length > 0) por("Com negócio no funil", "Sim");
  if (Array.isArray(f.etapas) && f.etapas.length > 0) por("Na etapa", "Sim");
  por("Volume diário", numero(f.volume_diario));
  por("Máximo de contatos nesta campanha", numero(f.limite));
  return saida;
}
