/**
 * Cabeçalhos extras do envio (List-Unsubscribe e o one-click do RFC 8058).
 *
 * Nome fora do alfabeto de cabeçalho, ou valor com quebra de linha, não segue:
 * os dois são injeção no SMTP. Quem chama passa o mapa e recebe só o que pode
 * ir no fio. Mapa vazio vira ausência — o transporte não manda a chave.
 */
export function cabecalhosSeguros(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const limpos: Record<string, string> = {};
  for (const [nome, valor] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9-]+$/.test(nome)) continue;
    if (/[\r\n]/.test(valor)) continue;
    limpos[nome] = valor;
  }
  return Object.keys(limpos).length > 0 ? limpos : undefined;
}
