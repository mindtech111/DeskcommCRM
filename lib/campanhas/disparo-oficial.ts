/**
 * Disparo de campanha pelo canal que exige modelo aprovado.
 *
 * Puro de propósito: interpolar variável, decidir o teto do dia e classificar
 * o código de recusa são as três decisões que, erradas, ou mandam duas vezes
 * ou matam a campanha inteira por um destinatário.
 */
import { dayStartInTz } from "@/lib/agent-engine/pacing/engine";

import { renderizar, type ValoresDoDestinatario } from "./renderizador";

/** Meia-noite a meia-noite no horário de Brasília, como o teto pede. */
export const FUSO_DO_LIMITE_DIARIO = "America/Sao_Paulo";

/**
 * Preço de UMA mensagem de marketing entregue no Brasil, em reais, pela tabela
 * da Meta vigente desde 01/10/2026. Serve só para ESTIMAR o custo na tela (o
 * valor cobrado é o da fatura da Meta, no cartão da clínica). Trocar aqui
 * quando a Meta mudar a tabela.
 */
export const PRECO_MARKETING_META_BRL = 0.3217;

/** Custo estimado: a Meta cobra a mensagem de marketing quando ela é ENTREGUE. */
export function custoEstimadoDaCampanha(entregues: number): number {
  return Math.round(Math.max(0, entregues) * PRECO_MARKETING_META_BRL * 100) / 100;
}

/** Teto diário de fábrica do disparo por modelo, quando a campanha não escolheu. */
export const LIMITE_DIARIO_PADRAO = 250;

export function limiteDiarioEfetivo(entrada: {
  dailyLimit: number | null | undefined;
  volumeDiario: number | null | undefined;
  exigeTemplate: boolean;
}): number | null {
  const candidatos = [entrada.dailyLimit, entrada.volumeDiario].filter(
    (n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0,
  );
  if (candidatos.length > 0) return Math.min(...candidatos);
  return entrada.exigeTemplate ? LIMITE_DIARIO_PADRAO : null;
}

export function inicioDoDiaDoLimite(agora: Date): Date {
  return dayStartInTz(agora, FUSO_DO_LIMITE_DIARIO);
}

/** Próxima meia-noite em São Paulo — quando o teto do dia zera. */
export function proximaMeiaNoiteDoLimite(agora: Date): Date {
  const inicio = inicioDoDiaDoLimite(agora);
  // Sem horário de verão no Brasil desde 2019: +24h cai na meia-noite seguinte.
  const tentativa = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
  const inicioSeguinte = inicioDoDiaDoLimite(tentativa);
  return inicioSeguinte.getTime() > agora.getTime()
    ? inicioSeguinte
    : new Date(inicioSeguinte.getTime() + 24 * 60 * 60 * 1000);
}

export function valoresDoTemplateComoTexto(
  bruto: unknown,
): Record<string, string> {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return {};
  const saida: Record<string, string> = {};
  for (const [chave, valor] of Object.entries(bruto as Record<string, unknown>)) {
    if (typeof valor === "string") saida[chave] = valor;
    else if (typeof valor === "number" || typeof valor === "boolean") saida[chave] = String(valor);
  }
  return saida;
}

/**
 * Troca `{{nome}}`, `{{primeiro_nome}}`, `{{telefone}}` (e as demais do
 * renderizador da campanha) em cada valor do modelo.
 */
export function interpolarValoresDoTemplate(
  valores: Record<string, string>,
  destinatario: ValoresDoDestinatario & { telefone?: string | null },
  quando?: { agora: Date; fuso: string },
): { values: Record<string, string>; faltando: string[] } {
  const values: Record<string, string> = {};
  const faltando = new Set<string>();
  for (const [chave, texto] of Object.entries(valores)) {
    const r = renderizar(texto, destinatario, quando);
    for (const f of r.faltando) faltando.add(f);
    values[chave] = r.texto;
  }
  return { values, faltando: [...faltando] };
}

export type ClasseDaFalha =
  | { classe: "limite_por_contato"; codigo: string; motivo: string }
  | { classe: "ritmo_da_plataforma"; codigo: string; motivo: string }
  | { classe: "permanente"; codigo: string; motivo: string }
  | { classe: "transitoria"; codigo: string; motivo: string };

const MOTIVO: Record<string, string> = {
  "131049":
    "A plataforma limitou mensagens de marketing para este contato. Nova tentativa no próximo dia.",
  "130429": "A plataforma pediu para reduzir o ritmo. O restante da lista fica para a próxima rodada.",
  "80007": "A plataforma pediu para reduzir o ritmo. O restante da lista fica para a próxima rodada.",
  "131026": "Número inválido ou sem WhatsApp.",
  "131047": "Fora da janela de 24 horas e sem modelo aprovado.",
  "132000": "Os parâmetros do modelo não batem com a definição aprovada.",
  "132001": "Modelo não encontrado ou ainda não aprovado.",
  "132005": "O texto do modelo foi recusado na entrega.",
  "132007": "O modelo violou a política da plataforma.",
  "132012": "Os parâmetros do modelo estão em formato inválido.",
  "132015": "O modelo está pausado pela plataforma.",
  "132016": "O modelo foi desativado pela plataforma.",
  template_missing: "Modelo não encontrado ou ainda não aprovado.",
  template_not_approved: "Modelo não encontrado ou ainda não aprovado.",
  template_missing_values: "Falta um dado que o modelo usa.",
  template_incompleto: "A campanha ainda não escolheu o modelo aprovado.",
};

/** Extrai o código numérico ou o rótulo (`meta_131049`, `template_missing`). */
export function codigoDaFalha(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  const texto = bruto.trim();
  if (texto === "") return null;
  const meta = texto.match(/(?:^|[^0-9])(1[0-9]{5}|80007)(?:[^0-9]|$)/);
  if (meta?.[1]) return meta[1];
  const rotulo = texto.match(
    /\b(template_missing_values|template_not_approved|template_missing|template_incompleto|template_stale)\b/,
  );
  return rotulo?.[1] ?? null;
}

export function classificarFalhaDeDisparo(
  codigoOuMensagem: string | null | undefined,
  detalhe?: string | null,
): ClasseDaFalha {
  const codigo =
    codigoDaFalha(codigoOuMensagem) ?? codigoDaFalha(detalhe) ?? (codigoOuMensagem ?? "send_failed");
  const motivo =
    MOTIVO[codigo] ??
    (detalhe && detalhe.trim() !== "" ? detalhe.trim().slice(0, 300) : "O canal recusou o envio.");

  if (codigo === "131049") {
    return { classe: "limite_por_contato", codigo, motivo };
  }
  if (codigo === "130429" || codigo === "80007") {
    return { classe: "ritmo_da_plataforma", codigo, motivo };
  }
  if (
    codigo === "131026" ||
    codigo === "131047" ||
    codigo.startsWith("1320") ||
    codigo.startsWith("template_")
  ) {
    return { classe: "permanente", codigo, motivo };
  }
  return { classe: "transitoria", codigo, motivo };
}

export function idiomaDoTemplate(idioma: string | null | undefined): string {
  const limpo = (idioma ?? "").trim();
  return limpo === "" ? "pt_BR" : limpo;
}
