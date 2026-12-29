/**
 * A configuração da triagem fora do horário (`trigger_config.filters
 * .business_hours.after_hours`). Separada do motor porque a tela e a validação
 * a usam no navegador; quem obedece é `lib/agent-engine/agent/triagem-fora-do-horario.ts`.
 */
export const MAXIMO_DE_RESPOSTAS_PADRAO = 4;
export const TETO_DE_RESPOSTAS = 10;

/** A apresentação tem de dizer que não é uma pessoa. */
export const DIZ_QUE_E_VIRTUAL = /virtual|autom[áa]tic|intelig[êe]ncia artificial/i;

export interface TriagemForaDoHorario {
  apresentacao: string;
  instrucoes: string;
  maximoDeRespostas: number;
}

/** `null` = desligada OU configurada de um jeito que não dá para obedecer. */
export function lerTriagemForaDoHorario(triggerConfig: unknown): TriagemForaDoHorario | null {
  const bh = (triggerConfig as { filters?: { business_hours?: unknown } } | null | undefined)
    ?.filters?.business_hours;
  const cfg = (bh as { after_hours?: unknown } | null | undefined)?.after_hours;
  if (typeof cfg !== 'object' || cfg === null) return null;
  const { enabled, introduction, instructions, max_replies } = cfg as Record<string, unknown>;
  if (enabled !== true) return null;
  if (typeof introduction !== 'string' || !DIZ_QUE_E_VIRTUAL.test(introduction)) return null;
  if (max_replies !== undefined && max_replies !== null) {
    if (
      !Number.isInteger(max_replies) ||
      (max_replies as number) < 1 ||
      (max_replies as number) > TETO_DE_RESPOSTAS
    )
      return null;
  }
  return {
    apresentacao: introduction.trim(),
    instrucoes: typeof instructions === 'string' ? instructions.trim() : '',
    maximoDeRespostas: (max_replies as number | null | undefined) ?? MAXIMO_DE_RESPOSTAS_PADRAO,
  };
}
