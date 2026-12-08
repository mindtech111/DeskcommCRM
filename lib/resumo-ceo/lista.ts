/** E-mail no formato que o resto do produto já aceita em lista de resumo. */
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function emailValido(email: string): boolean {
  return EMAIL.test(email);
}

/** Normaliza, tira duplicata e descarta o que não é e-mail. Lista vazia = ninguém. */
export function emailsValidos(lista: readonly string[] | null | undefined): string[] {
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const bruto of lista ?? []) {
    const email = bruto.trim().toLowerCase();
    if (!emailValido(email) || vistos.has(email)) continue;
    vistos.add(email);
    saida.push(email);
  }
  return saida;
}

/** Tira o endereço, sem distinguir maiúsculas. Os outros ficam na ordem. */
export function semEsteEmail(lista: readonly string[] | null | undefined, email: string): string[] {
  const alvo = email.trim().toLowerCase();
  return (lista ?? []).filter((item) => item.trim().toLowerCase() !== alvo);
}
