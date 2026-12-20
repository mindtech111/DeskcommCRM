/**
 * Quem fica com a conversa e o card quando o destinatário responde.
 *
 * O `campaigns.agent_id` (0378) continua sendo o agente de IA. Isto aqui é
 * o atendente HUMANO — o mesmo recorte que a clínica já usa no dia a dia:
 * uma pessoa só, ou rodízio entre as escolhidas.
 */

export type ModoDeAtribuicaoDaResposta = "specific" | "round_robin";

export interface ConfiguracaoDeAtribuicao {
  modo: ModoDeAtribuicaoDaResposta | null;
  atendenteId: string | null;
  pool: readonly string[];
  cursor: number;
}

export interface EscolhaDeAtendente {
  userId: string;
  proximoCursor: number;
}

/**
 * Escolhe o atendente. `null` = a campanha não configurou atribuição humana;
 * a conversa segue a regra do número.
 */
export function escolherAtendenteDaResposta(
  config: ConfiguracaoDeAtribuicao,
): EscolhaDeAtendente | null {
  if (config.modo === "specific") {
    if (!config.atendenteId) return null;
    return { userId: config.atendenteId, proximoCursor: config.cursor };
  }
  if (config.modo === "round_robin") {
    const pool = config.pool.filter((id) => id.trim() !== "");
    if (pool.length === 0) return null;
    const indice = ((config.cursor % pool.length) + pool.length) % pool.length;
    return { userId: pool[indice]!, proximoCursor: config.cursor + 1 };
  }
  return null;
}
