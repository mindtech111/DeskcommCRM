import { diaDoFiltro } from "@/lib/kanban/filters";

/**
 * O período do Inbox recorta pela ÚLTIMA MENSAGEM: é a data que cada linha da
 * lista mostra e a coluna que a ordena.
 *
 * Os dias são do fuso de quem olha, e só o navegador sabe qual é. Por isso a
 * conversão acontece aqui, no cliente, e a API recebe instantes ISO: `desde`
 * inclusivo, `antes` EXCLUSIVO (a meia-noite do dia seguinte ao último).
 */
export function instantesDoPeriodo(
  de: string | undefined,
  ate: string | undefined,
): { last_message_since?: string; last_message_before?: string } {
  const inicio = meiaNoiteLocal(de, 0);
  const fim = meiaNoiteLocal(ate, 1);
  return {
    ...(inicio ? { last_message_since: inicio } : {}),
    ...(fim ? { last_message_before: fim } : {}),
  };
}

function meiaNoiteLocal(dia: string | undefined, somaDias: number): string | undefined {
  const valido = diaDoFiltro(dia);
  if (!valido) return undefined;
  const [a, m, d] = valido.split("-").map(Number) as [number, number, number];
  return new Date(a, m - 1, d + somaDias).toISOString();
}

type ConsultaComPeriodo<Q> = {
  gte(coluna: string, valor: string): Q;
  lt(coluna: string, valor: string): Q;
};

/** A régua única do período: a lista e as contagens das abas passam por aqui. */
export function aplicarPeriodo<Q extends ConsultaComPeriodo<Q>>(
  query: Q,
  periodo: { last_message_since?: string; last_message_before?: string },
): Q {
  let q = query;
  if (periodo.last_message_since) q = q.gte("last_message_at", periodo.last_message_since);
  if (periodo.last_message_before) q = q.lt("last_message_at", periodo.last_message_before);
  return q;
}
