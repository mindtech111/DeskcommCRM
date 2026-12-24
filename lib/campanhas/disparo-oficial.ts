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
 * Preço de UMA mensagem entregue no Brasil, em reais, pela tabela oficial da
 * Meta (lida em 23/12/2026; os mesmos valores valem a partir de 01/01/2027).
 * Serve só para ESTIMAR o custo na tela: o valor cobrado é o da fatura da Meta,
 * no cartão da clínica. Trocar aqui quando a Meta mudar a tabela.
 */
export const PRECO_MARKETING_META_BRL = 0.3217;
export const PRECO_UTILIDADE_META_BRL = 0.035;

/**
 * Custo estimado: a Meta cobra a mensagem quando ela é ENTREGUE, pela categoria
 * do modelo. Categoria desconhecida conta como marketing, a mais cara.
 */
export function custoEstimadoDaCampanha(entregues: number, categoria?: string | null): number {
  const preco =
    categoria === "UTILITY" || categoria === "AUTHENTICATION"
      ? PRECO_UTILIDADE_META_BRL
      : PRECO_MARKETING_META_BRL;
  return Math.round(Math.max(0, entregues) * preco * 100) / 100;
}

/** Um dia inteiro: a Meta pede pelo menos 24 h antes de repetir marketing (131049). */
export function vinteEQuatroHorasDepois(agora: Date): Date {
  return new Date(agora.getTime() + 24 * 60 * 60 * 1000 + 5 * 60 * 1000);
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

/**
 * `exige_pausa`: o motivo vale para TODO MUNDO da lista (cartão, acesso, modelo,
 * restrição da conta). Seguir enviando queimaria a lista um contato por minuto.
 * `repetivel`: a plataforma disse que não enviou, por instabilidade dela.
 */
export type ClasseDaFalha =
  | { classe: "exige_pausa"; codigo: string; motivo: string }
  | { classe: "repetivel"; codigo: string; motivo: string }
  | { classe: "limite_por_contato"; codigo: string; motivo: string }
  | { classe: "ritmo_da_plataforma"; codigo: string; motivo: string }
  | { classe: "permanente"; codigo: string; motivo: string }
  | { classe: "transitoria"; codigo: string; motivo: string };

const MOTIVO: Record<string, string> = {
  "131049":
    "A plataforma limitou mensagens de marketing para este contato. Nova tentativa no próximo dia, depois de 24 horas.",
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
  "0": "O acesso à conta da Meta venceu ou foi revogado. Gere um novo acesso e atualize a conexão.",
  "190": "O acesso à conta da Meta venceu ou foi revogado. Gere um novo acesso e atualize a conexão.",
  "3": "O acesso do CRM não tem permissão para enviar por esta conta da Meta.",
  "10": "O acesso do CRM não tem permissão para enviar por esta conta da Meta.",
  "131005": "O acesso do CRM não tem permissão para enviar por esta conta da Meta.",
  "33": "O número de envio não foi encontrado na conta da Meta.",
  "368": "A Meta restringiu a conta por violação de política. Veja o motivo no Gerenciador do WhatsApp.",
  "131031": "A Meta restringiu a conta por violação de política. Veja o motivo no Gerenciador do WhatsApp.",
  "130497": "A Meta restringiu a conta para envios a este país.",
  "131042": "A Meta recusou a cobrança. Confira a forma de pagamento da conta no Gerenciador do WhatsApp.",
  "131045": "O número de envio não está registrado na Meta.",
  "133010": "O número de envio não está registrado na Meta.",
  "131048": "A Meta limitou os envios deste número por bloqueios ou denúncias. Veja a qualidade do número antes de retomar.",
  "131064": "A Meta limitou a conta por modelos na categoria errada (marketing enviado como utilidade).",
  "131063": "Os modelos de marketing estão desligados nesta conta da Meta.",
  "131021": "O destinatário é o próprio número de envio.",
  "131050": "A pessoa pediu ao WhatsApp para não receber marketing da empresa.",
  "130403": "Este contato está bloqueado no WhatsApp da empresa.",
  "130472": "A Meta não entregou por causa de um experimento dela com este contato.",
  "131056": "Muitas mensagens seguidas para o mesmo contato. Nova tentativa em instantes.",
  "4": "A plataforma pediu para reduzir o ritmo. O restante da lista fica para a próxima rodada.",
  template_stale: "O modelo mudou na Meta depois que a campanha foi montada.",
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
  // Código curto (190 = acesso vencido) só vale com o prefixo do canal ou
  // sozinho: solto numa frase, "190" pode ser qualquer número.
  const prefixado = texto.match(/^(?:[a-z]+_)?(\d{1,7})(?::|$)/);
  if (prefixado?.[1]) return prefixado[1];
  const meta = texto.match(/(?:^|[^0-9])(1[0-9]{5}|80007)(?:[^0-9]|$)/);
  if (meta?.[1]) return meta[1];
  const rotulo = texto.match(
    /\b(template_missing_values|template_not_approved|template_missing|template_incompleto|template_stale)\b/,
  );
  return rotulo?.[1] ?? null;
}

/** Vale para a conta, o número ou o modelo: nenhum contato da lista receberia. */
const EXIGE_PAUSA = new Set([
  "0", "3", "10", "33", "190", "368", "401", "403",
  "130497", "131005", "131031", "131042", "131045", "131048", "131063", "131064",
  "132000", "132001", "132005", "132007", "132015", "132016", "132018",
  "133010",
  "template_missing", "template_not_approved", "template_missing_values",
  "template_incompleto", "template_stale",
]);

/** Só códigos em que a própria plataforma afirma que NÃO enviou: repetir não duplica. */
const REPETIVEL = new Set(["2", "131000", "131016", "131057", "133004"]);

const PERMANENTE = new Set([
  "130403", "130472", "131021", "131026", "131047", "131050", "131051",
]);

/** O 131049 que se repetiu até o fim das tentativas, ou chegou com a campanha encerrada. */
export const MOTIVO_FORA_DA_CAMPANHA =
  "A plataforma limitou mensagens de marketing para este contato. Ele ficou fora desta campanha.";

/** Quantas vezes uma falha `repetivel` volta para a fila antes de virar falha. */
export const MAX_TENTATIVAS = 3;

/** Falhas iguais seguidas que param a campanha, mesmo com código que não conhecemos. */
export const FALHAS_SEGUIDAS_PARA_PAUSAR = 5;

/**
 * As últimas falhas da campanha pedem parada? Só conta o que não é do contato:
 * cinco números sem WhatsApp seguidos são lista velha, não defeito do envio.
 */
export function deveParar(ultimas: ReadonlyArray<{ status: string; codigo: string | null }>): boolean {
  if (ultimas.length < FALHAS_SEGUIDAS_PARA_PAUSAR) return false;
  const primeira = ultimas[0]!.codigo;
  return ultimas
    .slice(0, FALHAS_SEGUIDAS_PARA_PAUSAR)
    .every((u) => u.status === "failed" && u.codigo === primeira && !PERMANENTE.has(u.codigo ?? ""));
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
  if (codigo === "130429" || codigo === "80007" || codigo === "4" || codigo === "131056") {
    return { classe: "ritmo_da_plataforma", codigo, motivo };
  }
  // 200 a 299 é permissão retirada (tabela de erros da Meta).
  if (EXIGE_PAUSA.has(codigo) || /^2\d\d$/.test(codigo) || codigo.endsWith("not_configured")) {
    return { classe: "exige_pausa", codigo, motivo };
  }
  if (REPETIVEL.has(codigo)) return { classe: "repetivel", codigo, motivo };
  if (PERMANENTE.has(codigo) || codigo.startsWith("1320")) {
    return { classe: "permanente", codigo, motivo };
  }
  return { classe: "transitoria", codigo, motivo };
}

export function idiomaDoTemplate(idioma: string | null | undefined): string {
  const limpo = (idioma ?? "").trim();
  return limpo === "" ? "pt_BR" : limpo;
}
