/**
 * A data da última compra, para o filtro `min_dias_desde_ultima_compra`.
 *
 * Duas fontes, e a mais recente vence:
 *   - negócio GANHO no CRM (`crm_leads.closed_at`);
 *   - `contacts.last_purchase_at`, para compra que veio de fora (planilha
 *     da loja) sem inventar um ganho no funil da clínica.
 *
 * Quem nunca comprou não tem data — e por isso ENTRA no recorte.
 */

export function compraMaisRecente(
  ganhosClosedAt: readonly (string | null | undefined)[],
  lastPurchaseAt: string | null | undefined,
): Date | null {
  let melhor: number | null = null;
  for (const bruto of ganhosClosedAt) {
    if (!bruto) continue;
    const t = new Date(bruto).getTime();
    if (Number.isNaN(t)) continue;
    if (melhor === null || t > melhor) melhor = t;
  }
  if (lastPurchaseAt) {
    const t = new Date(lastPurchaseAt).getTime();
    if (!Number.isNaN(t) && (melhor === null || t > melhor)) melhor = t;
  }
  return melhor === null ? null : new Date(melhor);
}

/** A compra caiu DENTRO da janela de N dias a partir de `agora`. */
export function compraDentroDaJanela(
  ultima: Date | null,
  dias: number,
  agora: Date,
): boolean {
  if (!ultima) return false;
  const limite = agora.getTime() - dias * 86_400_000;
  return ultima.getTime() >= limite;
}
