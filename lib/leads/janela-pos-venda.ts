/**
 * JANELA PÓS-VENDA — por funil, desligada por padrão.
 *
 * Quem acabou de comprar e escreve de novo não é captação. Com a janela
 * ligada no funil de destino, `garantirLeadDaConversa` não abre outro card:
 * registra a volta no negócio GANHO. Ausente ou 0 é o comportamento de
 * sempre (ganho e a pessoa volta → card novo). Perdido não entra aqui.
 *
 * O mesmo número é lido pela função `fn_nascer_lead_da_conversa` (a trava
 * da corrida). Os dois tratam lixo e valor acima do teto como desligado —
 * um aceitar e o outro recusar faria a mensagem sumir sem a atividade, ou
 * o contrário, um card duplicado.
 */
import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";

/** O texto da timeline. A chave do dicionário é esta frase. */
export const RAZAO_VOLTA_APOS_VENDA = "Cliente voltou a escrever após a venda";

/**
 * No máximo um aviso desses por este intervalo, no mesmo negócio ganho.
 * Mensagem seguinte dentro da janela não reabre card e também não enche a
 * timeline.
 */
export const HORAS_ENTRE_AVISOS_DE_VOLTA = 6;

const LEITURA = pipelineConfigPatchSchema.shape.janela_pos_venda_dias;

/**
 * Dias configurados no funil. 0 = desligado.
 *
 * Aceita o número que o schema grava e a string só de dígitos (o `->>` do
 * SQL devolve texto). Qualquer outra forma — ausente, negativo, quebrado,
 * acima do teto do schema — é 0, igual à função no banco.
 */
export function janelaPosVendaDias(settings: unknown): number {
  const bruto = valorDaJanela(settings);
  const lido = LEITURA.safeParse(bruto);
  if (!lido.success || lido.data == null || lido.data <= 0) return 0;
  return lido.data;
}

function valorDaJanela(settings: unknown): unknown {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return undefined;
  const bruto = (settings as Record<string, unknown>).janela_pos_venda_dias;
  if (typeof bruto === "string" && /^[0-9]{1,4}$/.test(bruto)) return Number(bruto);
  return bruto;
}

/** Instante a partir do qual um fechamento (ou um aviso) ainda está na janela. */
export function inicioDaJanela(dias: number, agora = Date.now()): string {
  return new Date(agora - dias * 24 * 60 * 60 * 1000).toISOString();
}
