export type Tom = "cima" | "baixo" | "igual";

export interface Comparacao {
  texto: string;
  tom: Tom;
}

/**
 * Volume baixo: abaixo de 5 na base, a porcentagem mente (1 contra 2 vira
 * −50%). Aí a diferença absoluta. Acima disso, percentual inteiro.
 */
export function comparar(atual: number, referencia: number, rotulo: string): Comparacao {
  if (referencia === 0 && atual === 0) return { texto: `Igual ${rotulo}`, tom: "igual" };
  if (referencia === 0) return { texto: `Sem base ${rotulo}`, tom: "igual" };
  const diff = atual - referencia;
  if (Math.abs(diff) < 0.05) return { texto: `Igual ${rotulo}`, tom: "igual" };
  const tom: Tom = diff > 0 ? "cima" : "baixo";
  const seta = diff > 0 ? "▲" : "▼";
  if (referencia < 5) {
    const absoluto = Number.isInteger(diff)
      ? String(Math.abs(diff))
      : Math.abs(diff).toFixed(1).replace(".", ",");
    return { texto: `${seta} ${absoluto} ${rotulo}`, tom };
  }
  const pct = Math.round((diff / referencia) * 100);
  if (pct === 0) return { texto: `Igual ${rotulo}`, tom: "igual" };
  return { texto: `${seta} ${Math.abs(pct)}% ${rotulo}`, tom };
}

/** Soma dos 7 dias anteriores, escalada para o tamanho da janela (1 ou 2 dias). */
export function compararComMedia(atual: number, soma7d: number, dias: number): Comparacao {
  return comparar(atual, (soma7d / 7) * dias, "vs média 7d");
}
