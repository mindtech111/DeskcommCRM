import type { InfiniteData, QueryClient, Query } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import {
  PAGINA_DA_LISTA,
  TETO_DA_LISTA,
  cursorDaConversa,
  paramsDaListaDeConversas,
} from "./consultaDaLista";
import type { ConversationWithContact, ConversationsFilters } from "./useConversationsRealtime";

interface ListResponse {
  data: ConversationWithContact[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

/**
 * A RECARGA QUE O REALTIME PEDE, AGRUPADA — e sem cancelar a busca em voo.
 *
 * Uma única mensagem que chega gera uma RAJADA de eventos (o INSERT em
 * `messages` e várias escritas em `conversations`), e cada evento invalidava
 * `["conversations"]` na hora. `invalidateQueries` cancela a busca em curso
 * (`cancelRefetch` é o padrão), então a rajada virava várias buscas da lista,
 * cada uma cancelando a anterior — no trace do CI, 5 GET em 5ms.
 *
 * A invalidação de uma lista infinita ainda refazia CADA página já carregada:
 * quem tinha rolado fundo pagava um GET de 50 linhas por página, e o refetch
 * de segurança de 45 s repetia a conta. A recarga de fundo pede janelas de
 * 100 (o teto da API) e reparte em páginas de 50 — a tela continua vendo as
 * mesmas páginas, com o mesmo cursor.
 *
 * Duas regras, e as duas importam:
 *  - a rajada vira UMA busca, que começa depois da janela;
 *  - se já há busca da lista em voo, ESPERA ela terminar e só então recarrega.
 *    Cancelar perde a resposta; não recarregar perde a escrita que chegou
 *    depois de ela começar.
 *
 * Também recarrega `["conversation", id]` — a conversa aberta que NÃO está na
 * aba atual (fechada, de outro filtro) vem só dessa busca, e nenhum evento a
 * alcançava: ela ficava velha até um F5.
 *
 * Por QueryClient, e não por hook: os dois canais do inbox (lista e mensagens)
 * pedem a mesma recarga, e agrupar só um deles deixaria o outro cancelando.
 */
const JANELA_MS = 150;
const agendadas = new WeakMap<QueryClient, ReturnType<typeof setTimeout>>();

export function agendarRecargaDasConversas(qc: QueryClient): void {
  if (agendadas.has(qc)) return;
  agendadas.set(qc, setTimeout(() => descarregar(qc), JANELA_MS));
}

function descarregar(qc: QueryClient): void {
  // ponytail: espera por polling na janela; sem teto — uma busca que nunca
  // termina adia a recarga até ela falhar, que é o que o cancelamento fazia pior.
  if (qc.isFetching({ queryKey: ["conversations"] }) > 0) {
    agendadas.set(qc, setTimeout(() => descarregar(qc), JANELA_MS));
    return;
  }
  agendadas.delete(qc);
  void recarregarListasDeConversas(qc);
  void qc.invalidateQueries({ queryKey: ["conversation"] });
}

function filtrosDaQuery(query: Query): ConversationsFilters | null {
  const chave = query.queryKey;
  if (chave[0] !== "conversations" || chave.length < 2) return null;
  const filtros = chave[1];
  if (!filtros || typeof filtros !== "object") return null;
  return filtros as ConversationsFilters;
}

async function buscarJanela(
  filters: ConversationsFilters,
  cursor: string | undefined,
  limit: number,
): Promise<ListResponse> {
  const qs = paramsDaListaDeConversas(filters, cursor, limit);
  return apiClient.get<ListResponse>(`/api/v1/conversations?${qs.toString()}`);
}

/**
 * Relê as páginas já carregadas em janelas de até 100, e devolve o cache no
 * formato de páginas de 50 que a rolagem infinita espera.
 */
export async function recarregarListaInfinita(
  qc: QueryClient,
  query: Query,
): Promise<void> {
  const filters = filtrosDaQuery(query);
  const atual = query.state.data as InfiniteData<ListResponse> | undefined;
  if (!filters || !atual?.pages.length) {
    await qc.invalidateQueries({ queryKey: query.queryKey, exact: true });
    return;
  }

  const paginasAlvo = atual.pages.length;
  const alvo = paginasAlvo * PAGINA_DA_LISTA;
  const linhas: ConversationWithContact[] = [];
  let cursor: string | undefined;
  let hasMore = false;
  let ultimoCursor: string | null = null;

  while (linhas.length < alvo) {
    const falta = alvo - linhas.length;
    const limite = Math.min(TETO_DA_LISTA, Math.max(PAGINA_DA_LISTA, falta));
    const janela = await buscarJanela(filters, cursor, limite);
    const lote = janela.data ?? [];
    linhas.push(...lote);
    hasMore = Boolean(janela.meta?.has_more);
    ultimoCursor = janela.meta?.cursor ?? null;
    if (!hasMore || !ultimoCursor || lote.length === 0) break;
    cursor = ultimoCursor;
  }

  const pages: ListResponse[] = [];
  const pageParams: Array<string | undefined> = [];
  for (let i = 0; i < paginasAlvo; i++) {
    const fatia = linhas.slice(i * PAGINA_DA_LISTA, (i + 1) * PAGINA_DA_LISTA);
    if (fatia.length === 0 && i > 0) break;
    const ultimaDaFatia = fatia[fatia.length - 1];
    const ehUltimaPagina = i === paginasAlvo - 1 || (i + 1) * PAGINA_DA_LISTA >= linhas.length;
    const aindaTem = ehUltimaPagina
      ? hasMore || linhas.length > (i + 1) * PAGINA_DA_LISTA
      : true;
    pages.push({
      data: fatia,
      meta: {
        has_more: aindaTem && Boolean(ultimaDaFatia),
        cursor:
          aindaTem && ultimaDaFatia ? cursorDaConversa(ultimaDaFatia, filters) : null,
      },
    });
    pageParams.push(
      i === 0 ? undefined : cursorDaConversa(linhas[(i * PAGINA_DA_LISTA) - 1]!, filters),
    );
    if (fatia.length < PAGINA_DA_LISTA) break;
  }

  qc.setQueryData<InfiniteData<ListResponse>>(query.queryKey, {
    pages,
    pageParams,
  });
}

export async function recarregarListasDeConversas(qc: QueryClient): Promise<void> {
  const queries = qc.getQueryCache().findAll({ queryKey: ["conversations"], type: "active" });
  await Promise.all(queries.map((query) => recarregarListaInfinita(qc, query)));
}
