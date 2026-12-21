/**
 * Qualidade dos números oficiais da organização — o "Qualidade do nº" que a
 * equipe acompanhava no painel de campanhas da Revi.
 *
 * Mora aqui, e não na rota, porque só `lib/channels/` conhece o provedor: a rota
 * pergunta "como estão os números?" e não sabe de quem é a API.
 * Só leitura; a falha de um número não derruba os outros.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveMetaCreds } from "./meta/credentials";
import { graphBaseUrl } from "./meta/graph-base";

export interface QualidadeDoNumero {
  channel_session_id: string;
  telefone: string | null;
  /** GREEN / YELLOW / RED / UNKNOWN, como a plataforma devolve. */
  qualidade: string | null;
  /** Nível de limite de conversas por dia (ex.: TIER_250). */
  limite: string | null;
  erro: string | null;
}

export async function qualidadeDosNumerosOficiais(
  admin: SupabaseClient,
  organizationId: string,
): Promise<QualidadeDoNumero[]> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, meta_phone_number_id")
    .eq("organization_id", organizationId)
    .eq("provider", "meta_cloud");
  if (error) throw new Error(`qualidade dos números: ${error.message}`);

  const sessoes = ((data ?? []) as Array<{ id: string; meta_phone_number_id: string | null }>).filter(
    (s) => s.meta_phone_number_id,
  );
  return Promise.all(
    sessoes.map(async (s): Promise<QualidadeDoNumero> => {
      const base: QualidadeDoNumero = {
        channel_session_id: s.id,
        telefone: null,
        qualidade: null,
        limite: null,
        erro: null,
      };
      try {
        const creds = await resolveMetaCreds(admin, {
          organizationId,
          phoneNumberId: s.meta_phone_number_id!,
        });
        if (!creds) return { ...base, erro: "sem credencial" };
        const res = await fetch(
          `${graphBaseUrl()}/${s.meta_phone_number_id}?fields=display_phone_number,quality_rating,messaging_limit_tier`,
          { headers: { Authorization: `Bearer ${creds.token}` }, signal: AbortSignal.timeout(10_000) },
        );
        const body = (await res.json().catch(() => ({}))) as {
          display_phone_number?: string;
          quality_rating?: string;
          messaging_limit_tier?: string;
          error?: { message?: string };
        };
        if (!res.ok || body.error) {
          return { ...base, erro: (body.error?.message ?? `HTTP ${res.status}`).slice(0, 200) };
        }
        return {
          ...base,
          telefone: body.display_phone_number ?? null,
          qualidade: body.quality_rating ?? null,
          limite: body.messaging_limit_tier ?? null,
        };
      } catch (err) {
        return { ...base, erro: err instanceof Error ? err.message.slice(0, 200) : "erro" };
      }
    }),
  );
}
