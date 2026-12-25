/**
 * A plataforma pediu para ir mais devagar (130429, 80007, 4).
 *
 * O pedido é para o NÚMERO, não para a pessoa da vez: insistir com a próxima da
 * lista recebe a mesma recusa. Por isso a campanha inteira espera, cada vez mais
 * tempo, e depois da última espera ela pausa. Ninguém sai da lista por isso.
 *
 * A espera mora no próprio destinatário recusado (`last_error_code` +
 * `next_attempt_at`), e não em memória: sobrevive a reinício e vale para os dois
 * caminhos da recusa, na hora do envio e pelo aviso que chega depois.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { classificarFalhaDeDisparo, CODIGOS_DE_RITMO } from "./disparo-oficial";
import { pausarPorFalha } from "./pausa-por-falha";

/** Minutos de espera depois da 1ª, 2ª, 3ª e 4ª recusa seguida. A 5ª pausa. */
export const ESPERAS_DA_PLATAFORMA_MIN = [1, 5, 15, 30] as const;

export const MOTIVO_PAUSA_POR_RITMO =
  "A Meta pediu várias vezes para reduzir o ritmo dos envios. Espere algumas horas antes de retomar.";

/** Recusa mais velha que isto não conta: a escada inteira leva menos de uma hora. */
const JANELA_DAS_RECUSAS_MS = 2 * 60 * 60_000;

const codigos = [...CODIGOS_DE_RITMO];

/** A campanha ainda está cumprindo a espera que a plataforma pediu? */
export async function emEsperaDaPlataforma(
  admin: SupabaseClient,
  campanhaId: string,
  agora: Date,
): Promise<boolean> {
  const { data } = await admin
    .from("campaign_recipients")
    .select("id")
    .eq("campaign_id", campanhaId)
    .eq("status", "pending")
    .in("last_error_code", codigos)
    .gt("next_attempt_at", agora.toISOString())
    .limit(1);
  return (data ?? []).length > 0;
}

/**
 * Quantas mensagens seguidas desta campanha a plataforma recusou por ritmo, da
 * última para trás. Conta as MENSAGENS, e não as tentativas da pessoa: a lentidão
 * da plataforma não pode tirar ninguém da campanha.
 */
async function recusasSeguidas(
  admin: SupabaseClient,
  entrada: { organizationId: string; campanhaId: string; agora: Date },
): Promise<number> {
  const { data } = await admin
    .from("messages")
    .select("status, error_code, error_message")
    .eq("organization_id", entrada.organizationId)
    .eq("metadata->>campaign_id", entrada.campanhaId)
    .gte("created_at", new Date(entrada.agora.getTime() - JANELA_DAS_RECUSAS_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(ESPERAS_DA_PLATAFORMA_MIN.length + 1);
  const ultimas = (data ?? []) as Array<{
    status: string;
    error_code: string | null;
    error_message: string | null;
  }>;
  const fim = ultimas.findIndex(
    (m) =>
      m.status !== "failed" ||
      classificarFalhaDeDisparo(m.error_code, m.error_message).classe !== "ritmo_da_plataforma",
  );
  return fim === -1 ? ultimas.length : fim;
}

/**
 * Devolve a pessoa à fila e põe a campanha para esperar, ou pausa depois da
 * última espera.
 */
export async function esperarAPlataforma(
  admin: SupabaseClient,
  entrada: {
    campanhaId: string;
    organizationId: string;
    destinatarioId: string;
    /** Qual tentativa da pessoa foi esta (1 = primeira). Ela é devolvida. */
    tentativa: number;
    codigo: string;
    motivo: string;
    agora: Date;
  },
): Promise<{ pausou: boolean }> {
  const seguidas = Math.max(1, await recusasSeguidas(admin, entrada));
  const espera = ESPERAS_DA_PLATAFORMA_MIN[seguidas - 1];
  await admin
    .from("campaign_recipients")
    .update({
      status: "pending",
      sending_at: null,
      sent_at: null,
      message_id: null,
      attempt_count: Math.max(0, entrada.tentativa - 1),
      last_error_code: entrada.codigo,
      last_error_detail: entrada.motivo,
      next_attempt_at:
        espera === undefined ? null : new Date(entrada.agora.getTime() + espera * 60_000).toISOString(),
    })
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.destinatarioId)
    .in("status", ["queued", "sending", "sent", "failed"]);
  if (espera !== undefined) return { pausou: false };

  await pausarPorFalha(admin, {
    campanhaId: entrada.campanhaId,
    organizationId: entrada.organizationId,
    destinatarioId: null,
    codigo: entrada.codigo,
    motivo: MOTIVO_PAUSA_POR_RITMO,
    agora: entrada.agora,
  });
  return { pausou: true };
}
