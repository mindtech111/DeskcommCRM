/**
 * O card de quem RESPONDE a campanha.
 *
 * A guarda de `nascimento-do-lead.ts` recusa nascer um segundo card enquanto
 * houver negócio aberto — e isso está certo para conversa comum. Na campanha
 * de reativação o contato da Base VB JÁ tem card aberto noutro funil: se a
 * guarda só recusar, a resposta nunca chega em Jornada do Paciente, e se a
 * guarda ceder sem mover, nascem dois cards. A decisão aqui é uma só:
 *
 *   card aberto NO funil alvo     → fica, só ganha a atribuição da campanha
 *   card aberto NOUTRO funil      → MOVE o mesmo card (não clona, não duplica)
 *   nenhum card aberto            → nasce no funil/etapa alvo
 *
 * `transfereParaOFunil` clona e encerra a origem como perdida. Isso é o
 * caminho do Kanban, onde o histórico dos dois funis importa. Aqui o pedido
 * do produto é o contrário: o card da base É o card da jornada.
 */

export interface CardAberto {
  id: string;
  pipeline_id: string;
  updated_at?: string | null;
}

export type DecisaoDoCardDaResposta =
  | { acao: "manter"; leadId: string }
  | { acao: "mover"; leadId: string }
  | { acao: "criar" };

/**
 * Qual card a resposta usa. Puro: o teste não precisa de banco para provar
 * os três desfechos.
 */
export function decidirCardDaResposta(
  cardsAbertos: readonly CardAberto[],
  pipelineAlvo: string,
): DecisaoDoCardDaResposta {
  const noAlvo = cardsAbertos.find((c) => c.pipeline_id === pipelineAlvo);
  if (noAlvo) return { acao: "manter", leadId: noAlvo.id };

  if (cardsAbertos.length === 0) return { acao: "criar" };

  const ordenados = [...cardsAbertos].sort((a, b) => {
    const ta = a.updated_at ?? "";
    const tb = b.updated_at ?? "";
    if (ta === tb) return a.id < b.id ? 1 : -1;
    return ta < tb ? 1 : -1;
  });
  return { acao: "mover", leadId: ordenados[0]!.id };
}
