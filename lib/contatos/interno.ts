/**
 * Número da própria clínica.
 *
 * Duas portas, a mesma pergunta: a lista em Configurações (`numeros_internos`,
 * administrada pelo admin, sem telefone semeado) e a marca `contacts.is_internal`.
 * Qualquer uma tira o negócio do painel, do funil, do e-mail diário e da cadência.
 *
 * O casamento do telefone é o de `samePhone` (nono dígito). A função SQL
 * `fn_contato_e_interno` usa `fn_telefone_variantes`, a mesma regra no banco.
 */
import { normalizePhoneBR, samePhone } from "@/lib/channels/phone-variants";

/** Grava E.164 canônico. Lista vazia é válida: o admin ainda não preencheu. */
export function normalizarNumerosInternos(
  brutos: readonly string[],
): { ok: true; numeros: string[] } | { ok: false } {
  const saida: string[] = [];
  for (const bruto of brutos) {
    const texto = bruto.trim();
    if (!texto) continue;
    const numero = normalizePhoneBR(texto);
    if (!numero) return { ok: false };
    if (!saida.includes(numero)) saida.push(numero);
  }
  if (saida.length > 50) return { ok: false };
  return { ok: true, numeros: saida };
}

export function numerosInternosDe(settings: unknown): string[] {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return [];
  const bruto = (settings as { numeros_internos?: unknown }).numeros_internos;
  if (!Array.isArray(bruto)) return [];
  return bruto.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

export function contatoEInterno(
  contato: { is_internal?: boolean | null; phone_number?: string | null } | null | undefined,
  numeros: readonly string[],
): boolean {
  if (!contato) return false;
  if (contato.is_internal === true) return true;
  const telefone = contato.phone_number?.trim();
  if (!telefone) return false;
  return numeros.some((numero) => samePhone(telefone, numero));
}
