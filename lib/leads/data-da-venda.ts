/**
 * A DATA DA VENDA — o dia em que o negócio fechou, no fuso da organização.
 *
 * Os painéis (comercial, diário, resumo do CEO, `fn_attendant_metrics`,
 * `/metrics/funil`) contam a venda por `crm_leads.closed_at`. O gatilho
 * `fn_crm_lead_close_on_stage` grava `closed_at := coalesce(new.closed_at, now())`
 * SÓ quando a etapa muda. Quem registra a venda depois do dia real via o ganho
 * cair no mês do clique.
 *
 * A data escolhida vira 12:00 no fuso da organização (`organizations.timezone`)
 * e entra no MESMO update que muda a etapa. O `coalesce` do gatilho conserva
 * esse instante — meio-dia local não cai na véspera nem no dia seguinte quando
 * o painel lê o mês no mesmo fuso. Não há coluna nova: `closed_at` já é a data
 * que os painéis leem.
 *
 * A janela é deste mês e do mês anterior, os dois medidos no fuso da
 * organização. Fora dela a escrita é 422: futuro mente o mês que ainda não
 * fechou; mais antigo reescreve um número que a operação já tratou como fato.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { diaLocalISO, instanteDe, partesNoFuso } from "@/lib/agenda/fuso";
import { fusoDaOrganizacao } from "@/lib/propostas/data-no-fuso";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const DATA_VENDA_FUTURA = "A data da venda não pode ser no futuro.";
export const DATA_VENDA_ANTIGA = "A data da venda só pode ser deste mês ou do mês anterior.";
export const DATA_VENDA_INVALIDA = "A data da venda não é válida.";
export const DATA_VENDA_SO_GANHO = "A data da venda só pode ser corrigida em um negócio já ganho.";
export const DATA_VENDA_SO_AO_MARCAR = "A data da venda só vale ao marcar o negócio como ganho.";
export const DATA_VENDA_SEM_PERMISSAO =
  "Só gerente ou administrador pode corrigir a data da venda.";

const DATA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function dois(n: number): string {
  return String(n).padStart(2, "0");
}

/** `AAAA-MM-DD` do primeiro dia do mês anterior ao dia `hoje` (já no fuso). */
export function primeiroDiaDoMesAnterior(hoje: string): string {
  const ano = Number(hoje.slice(0, 4));
  const mes = Number(hoje.slice(5, 7));
  const mesAnterior = mes === 1 ? 12 : mes - 1;
  const anoAnterior = mes === 1 ? ano - 1 : ano;
  return `${anoAnterior}-${dois(mesAnterior)}-01`;
}

/** O dia de hoje no fuso pedido. Fuso torto cai no padrão, nunca lança. */
export function hojeNoFuso(fusoBruto: string | null | undefined, agora: Date): string {
  return diaLocalISO(agora, fusoUtilizavel(fusoBruto));
}

/**
 * `AAAA-MM-DD` → 12:00 nesse fuso, ou `null` quando o dia não existe
 * (31 de fevereiro, mês 13). A leitura de volta tem de bater com o que foi
 * pedido: um instante que escorregou para o dia seguinte não é a data pedida.
 */
export function instanteAoMeioDia(data: string, fusoBruto: string | null | undefined): Date | null {
  const casou = DATA_ISO.exec(data.trim());
  if (!casou) return null;
  const ano = Number(casou[1]);
  const mes = Number(casou[2]);
  const dia = Number(casou[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const fuso = fusoUtilizavel(fusoBruto);
  const instante = instanteDe({ ano, mes, dia, hora: 12, minuto: 0, segundo: 0 }, fuso);
  const lida = partesNoFuso(instante, fuso);
  if (lida.ano !== ano || lida.mes !== mes || lida.dia !== dia || lida.hora !== 12) return null;
  return instante;
}

export type DataDaVendaValida = { ok: true; closedAt: string; fuso: string };
export type DataDaVendaRecusada = { ok: false; mensagem: string };

/**
 * A data cabe na janela e vira o `closed_at` (ISO UTC de 12:00 no fuso).
 * `hoje` e o piso são o calendário do fuso, não o do servidor em UTC.
 */
export function validarDataDaVenda(
  data: string,
  fusoBruto: string | null | undefined,
  agora: Date,
): DataDaVendaValida | DataDaVendaRecusada {
  const fuso = fusoUtilizavel(fusoBruto);
  const instante = instanteAoMeioDia(data, fuso);
  if (!instante) return { ok: false, mensagem: DATA_VENDA_INVALIDA };
  const pedida = data.trim();
  const hoje = diaLocalISO(agora, fuso);
  if (pedida > hoje) return { ok: false, mensagem: DATA_VENDA_FUTURA };
  if (pedida < primeiroDiaDoMesAnterior(hoje)) return { ok: false, mensagem: DATA_VENDA_ANTIGA };
  return { ok: true, closedAt: instante.toISOString(), fuso };
}

/** O aviso da tela: a data escolhida cai num mês anterior ao de hoje, no fuso. */
export function vendaNoMesAnterior(
  data: string,
  fusoBruto: string | null | undefined,
  agora: Date,
): boolean {
  if (!DATA_ISO.test(data)) return false;
  const hoje = hojeNoFuso(fusoBruto, agora);
  return data.slice(0, 7) < hoje.slice(0, 7);
}

/** `min`/`max` do calendário: primeiro dia do mês anterior até hoje, no fuso. */
export function janelaDaDataDaVenda(
  fusoBruto: string | null | undefined,
  agora: Date,
): { min: string; max: string } {
  const max = hojeNoFuso(fusoBruto, agora);
  return { min: primeiroDiaDoMesAnterior(max), max };
}

/**
 * O `closed_at` de um ganho NOVO.
 *
 * Sem `dataVenda`, é o instante da ação — explícito, para um negócio que vinha
 * de perda não herdar o `closed_at` antigo (`coalesce` do gatilho conservaria
 * o que já estava na linha). Com data, é meio-dia no fuso da organização.
 */
export async function closedAtParaGanho(
  db: SupabaseClient,
  organizationId: string,
  dataVenda: string | undefined,
  agora: Date = new Date(),
): Promise<DataDaVendaValida | DataDaVendaRecusada> {
  if (!dataVenda) {
    return { ok: true, closedAt: agora.toISOString(), fuso: fusoUtilizavel(null) };
  }
  const fuso = await fusoDaOrganizacao(db, organizationId);
  return validarDataDaVenda(dataVenda, fuso, agora);
}

/** A data de calendário de um `closed_at` já gravado, para a timeline e o formulário. */
export function dataDaVendaLegivel(valor: unknown, fusoBruto: string | null | undefined): string {
  if (typeof valor !== "string" || valor.trim() === "") return "sem data";
  const instante = new Date(valor);
  if (Number.isNaN(instante.getTime())) return "sem data";
  return diaLocalISO(instante, fusoUtilizavel(fusoBruto));
}
