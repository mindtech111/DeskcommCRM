import { marcadoresEscolhidos } from "@/lib/inbox/marcador-da-conversa";
import { ehAFila } from "@/lib/inbox/comando-da-conversa";

import type { ConversationWithContact, ConversationsFilters } from "./useConversationsRealtime";

/** Página da lista na tela. A recarga de fundo pede o dobro, até o teto da API. */
export const PAGINA_DA_LISTA = 50;
/** Teto de `listConversationsQuerySchema`. */
export const TETO_DA_LISTA = 100;

export function paramsDaListaDeConversas(
  filters: ConversationsFilters,
  cursor: string | undefined,
  limit: number,
): URLSearchParams {
  const qs = new URLSearchParams();
  if (filters.status) {
    const lista: readonly string[] =
      typeof filters.status === "string" ? [filters.status] : filters.status;
    qs.set("status", lista.join(","));
  }
  if (filters.comando && filters.comando.length > 0) {
    qs.set("comando", filters.comando.join(","));
  }
  if (filters.exclude_finished) qs.set("exclude_finished", "true");
  if (filters.assigned_to) qs.set("assigned_to", filters.assigned_to);
  if (filters.search) qs.set("search", filters.search);
  if (filters.last_message_since) qs.set("last_message_since", filters.last_message_since);
  if (filters.last_message_before) qs.set("last_message_before", filters.last_message_before);
  if (filters.unread) qs.set("unread", "true");
  if (filters.channel_session_id) qs.set("channel_session_id", filters.channel_session_id);
  for (const marcador of marcadoresEscolhidos(
    typeof filters.tag === "string" ? [filters.tag] : (filters.tag ?? []),
  ))
    qs.append("tag", marcador);
  if (filters.tagMode === "ou") qs.set("modo", "ou");
  if (filters.is_group !== undefined) qs.set("is_group", filters.is_group ? "true" : "false");
  if (cursor) qs.set("cursor", cursor);
  qs.set("limit", String(limit));
  return qs;
}

/**
 * O mesmo cursor que `listConversationsHandler` devolve: base64url de
 * `{ sort, id }`, com `sort` = `awaiting_since` na Fila e `last_message_at`
 * nas demais visões.
 */
export function cursorDaConversa(
  conversa: Pick<ConversationWithContact, "id" | "awaiting_since" | "last_message_at">,
  filters: ConversationsFilters,
): string {
  const sort = ehAFila(filters)
    ? (conversa.awaiting_since ?? null)
    : (conversa.last_message_at ?? null);
  const json = JSON.stringify({ sort, id: conversa.id });
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
