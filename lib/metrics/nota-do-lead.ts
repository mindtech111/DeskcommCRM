/**
 * Nota do lead (quente / morno / frio) com o PORQUÊ — versão inicial.
 *
 * Regra explícita e pequena de propósito: a gestão precisa conseguir explicar
 * a nota em uma frase, e a chance da etapa sozinha não diz se o cliente está
 * conversando. Pontos:
 *   respondeu (última msg do cliente) há ≤ 2 dias  +2 · ≤ 7 dias +1
 *   cliente escreveu e ninguém respondeu ainda      +1 (bola com a clínica)
 *   chance da etapa ≥ 60%  +2 · ≥ 35% +1
 *   interesse identificado                           +1
 *   sem atividade há > 14 dias  −2 · > 7 dias −1
 * Quente ≥ 4 · Morno 2–3 · Frio ≤ 1.
 * Calibrar com o histórico real fica para depois (poucas vendas hoje).
 */
export type Nota = "quente" | "morno" | "frio";

export interface EntradaDaNota {
  ultima_entrada: string | null;
  ultima_saida: string | null;
  probabilidade: number | null;
  interesse: string | null;
  dias_sem_contato: number | null;
  etapa: string | null;
}

const DIA = 86_400_000;

export function notaDoLead(e: EntradaDaNota, agora: Date = new Date()): { nota: Nota; pontos: number; motivos: string[] } {
  let pontos = 0;
  const motivos: string[] = [];

  const entrada = e.ultima_entrada ? Date.parse(e.ultima_entrada) : NaN;
  if (Number.isFinite(entrada)) {
    const dias = Math.floor((agora.getTime() - entrada) / DIA);
    if (dias <= 2) {
      pontos += 2;
      motivos.push(dias === 0 ? "respondeu hoje" : `respondeu há ${dias} dia${dias > 1 ? "s" : ""}`);
    } else if (dias <= 7) {
      pontos += 1;
      motivos.push(`respondeu há ${dias} dias`);
    } else {
      motivos.push(`última resposta há ${dias} dias`);
    }
    const saida = e.ultima_saida ? Date.parse(e.ultima_saida) : NaN;
    if (!Number.isFinite(saida) || entrada > saida) {
      pontos += 1;
      motivos.push("aguardando nossa resposta");
    }
  } else {
    motivos.push("nunca respondeu");
  }

  const p = e.probabilidade ?? 0;
  if (p >= 60) pontos += 2;
  else if (p >= 35) pontos += 1;
  if (e.etapa) motivos.push(`etapa ${e.etapa}${e.probabilidade != null ? ` (${p}%)` : ""}`);

  if (e.interesse) {
    pontos += 1;
    motivos.push(`interesse em ${e.interesse}`);
  } else {
    motivos.push("interesse não identificado");
  }

  const d = e.dias_sem_contato;
  if (d != null && d > 14) {
    pontos -= 2;
    motivos.push(`${d} dias sem atividade`);
  } else if (d != null && d > 7) {
    pontos -= 1;
    motivos.push(`${d} dias sem atividade`);
  }

  const nota: Nota = pontos >= 4 ? "quente" : pontos >= 2 ? "morno" : "frio";
  return { nota, pontos, motivos };
}
