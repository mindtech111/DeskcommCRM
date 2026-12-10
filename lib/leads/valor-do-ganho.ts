/**
 * Valor obrigatório ao entrar numa etapa de ganho.
 *
 * O painel soma `value_cents` das vendas. Um ganho com zero ou vazio entra na
 * quantidade e some do faturamento — a tela mostra venda sem dinheiro. A
 * recusa é a mesma no arrasto, no menu do card, no dossiê, no lote e no
 * servidor: quem já tem valor maior que zero passa; quem não tem ouve o pedido.
 */

export const MENSAGEM_VALOR_DO_GANHO =
  "Informe o valor da venda, maior que zero, para marcar como ganho.";

export function centavosInformados(valor: unknown): number | null {
  if (typeof valor === "number" && Number.isFinite(valor)) return Math.trunc(valor);
  if (typeof valor === "string" && valor.trim() !== "" && Number.isFinite(Number(valor))) {
    return Math.trunc(Number(valor));
  }
  return null;
}

export function valorDoGanhoValido(valor: unknown): boolean {
  const centavos = centavosInformados(valor);
  return centavos !== null && centavos > 0;
}

/**
 * O valor que a escrita deixaria no negócio.
 *
 * `proposto` ausente (`undefined`) conserva o que já está gravado. `null` ou
 * `0` são uma proposta explícita de esvaziar — e isso não fecha venda.
 */
export function valorEfetivoDoGanho(atual: unknown, proposto: unknown): number | null {
  if (proposto !== undefined) return centavosInformados(proposto);
  return centavosInformados(atual);
}

export function recusaValorDoGanho(entrada: {
  entrandoEmGanho: boolean;
  valorAtual: unknown;
  valorProposto?: unknown;
}): { codigo: "valor_do_ganho_obrigatorio"; mensagem: string } | null {
  if (!entrada.entrandoEmGanho) return null;
  if (valorDoGanhoValido(valorEfetivoDoGanho(entrada.valorAtual, entrada.valorProposto))) {
    return null;
  }
  return { codigo: "valor_do_ganho_obrigatorio", mensagem: MENSAGEM_VALOR_DO_GANHO };
}
