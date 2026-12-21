/**
 * As linhas do CSV de "Erros de envio" e "Clientes bloqueados" — as duas
 * exportações que a equipe usava na Revi para limpar a base.
 *
 * Puro: recebe as linhas já lidas e devolve o texto. O motivo vai em frase
 * (a mesma que a tela mostra), com o código da plataforma ao lado quando há,
 * porque é o código que se procura quando a frase não basta.
 */
import { nomeDoContato as nomeVisivel } from "@/lib/contacts/rotulo-do-contato";

import { classificarFalhaDeDisparo } from "./disparo-oficial";
import { TEXTO_DA_EXCLUSAO } from "./tipos";

export type TipoDoCsv = "erros" | "bloqueados";

/** Aspas sempre que houver separador, aspas ou quebra de linha. Fórmula vira texto. */
export function celula(valor: unknown): string {
  let texto = valor == null ? "" : String(valor);
  // Injeção de fórmula: célula que começa com = + - @ é executada pelo Excel.
  if (/^[=+\-@]/.test(texto) && !/^\+\d/.test(texto)) texto = `'${texto}`;
  return /[",;\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

function nomeDoContato(linha: Record<string, unknown>): string {
  const c = (linha.contacts ?? null) as Parameters<typeof nomeVisivel>[0];
  return nomeVisivel(c) ?? "";
}

function dataNoFuso(iso: unknown, tag: string): string {
  if (typeof iso !== "string" || iso === "") return "";
  return new Date(iso).toLocaleString(tag, { timeZone: "America/Sao_Paulo" });
}

export function motivoDoBloqueio(linha: Record<string, unknown>): string {
  if (linha.status === "opted_out") return "Pediu para não receber mais";
  const motivo = linha.exclusion_reason;
  if (typeof motivo === "string") {
    return (TEXTO_DA_EXCLUSAO as Record<string, string>)[motivo] ?? motivo;
  }
  return "Fora da lista";
}

export function linhasDoCsv(
  tipo: TipoDoCsv,
  linhas: ReadonlyArray<Record<string, unknown>>,
  ctx: { modelo: string; traduzir: (t: string) => string; tagDeIdioma: string },
): string {
  const t = ctx.traduzir;
  const contato = (l: Record<string, unknown>) =>
    (l.contacts ?? {}) as { phone_number?: string | null; email?: string | null };
  const telefone = (l: Record<string, unknown>) =>
    (l.recipient_address as string | null) || contato(l).phone_number || "";

  if (tipo === "erros") {
    const cabecalho = [t("Data de envio"), t("Cliente"), t("Telefone"), t("Razão do erro"), t("Código"), t("Modelo")];
    const corpo = linhas.map((l) => {
      const falha = classificarFalhaDeDisparo(
        (l.last_error_code as string | null) ?? null,
        (l.last_error_detail as string | null) ?? null,
      );
      return [
        dataNoFuso(l.last_attempt_at ?? l.sent_at ?? l.created_at, ctx.tagDeIdioma),
        nomeDoContato(l),
        telefone(l),
        t(falha.motivo),
        falha.codigo,
        ctx.modelo,
      ];
    });
    return [cabecalho, ...corpo].map((r) => r.map(celula).join(",")).join("\r\n") + "\r\n";
  }

  const cabecalho = [t("Cliente"), t("Telefone"), t("E-mail"), t("Razão do bloqueio")];
  const corpo = linhas.map((l) => [nomeDoContato(l), telefone(l), contato(l).email ?? "", t(motivoDoBloqueio(l))]);
  return [cabecalho, ...corpo].map((r) => r.map(celula).join(",")).join("\r\n") + "\r\n";
}
