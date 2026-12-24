/**
 * Para a campanha quando o motivo da recusa vale para a lista inteira.
 *
 * Cartão recusado, acesso vencido, modelo pausado: nenhum contato receberia, e
 * a rodada seguia marcando um por minuto como falha até acabar a lista. Aqui a
 * campanha vira `paused` com o motivo escrito, e quem não recebeu volta para a
 * fila: resolvido o problema, "Retomar" continua de onde parou.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";

import { deveParar, FALHAS_SEGUIDAS_PARA_PAUSAR } from "./disparo-oficial";

export async function pausarPorFalha(
  admin: SupabaseClient,
  entrada: {
    campanhaId: string;
    organizationId: string;
    /** Quem estava na vez. `null` = só pausa. */
    destinatarioId: string | null;
    codigo: string;
    motivo: string;
    agora: Date;
  },
): Promise<{ devolvido: boolean }> {
  const { data: pausou } = await admin
    .from("campaigns")
    .update({
      status: "paused",
      paused_at: entrada.agora.toISOString(),
      failure_code: entrada.codigo,
      failure_detail: entrada.motivo,
    })
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.campanhaId)
    .eq("status", "running")
    .select("id");

  if ((pausou ?? []).length > 0) {
    logger.warn("[campanha] pausada por recusa da plataforma", {
      campanha: entrada.campanhaId,
      codigo: entrada.codigo,
    });
    void audit({
      action: "campaign.paused",
      organizationId: entrada.organizationId,
      resourceType: "campaign",
      resourceId: entrada.campanhaId,
      metadata: { automatica: true, codigo: entrada.codigo },
    });
  } else {
    // A recusa pode chegar pelo webhook com a campanha já pausada (devolve quem
    // não recebeu) ou já concluída/cancelada (ninguém retomaria: fica a falha).
    const { data: atual } = await admin
      .from("campaigns")
      .select("status")
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.campanhaId)
      .maybeSingle();
    if ((atual as { status?: string } | null)?.status !== "paused") return { devolvido: false };
  }

  if (!entrada.destinatarioId) return { devolvido: false };
  const { data: devolvidos } = await admin
    .from("campaign_recipients")
    .update({
      status: "pending",
      sending_at: null,
      sent_at: null,
      next_attempt_at: null,
      // O problema era da conta, não da pessoa: não gasta as tentativas dela.
      attempt_count: 0,
      // Solto da mensagem recusada: um aviso atrasado dela não mexe mais aqui.
      message_id: null,
      last_error_code: entrada.codigo,
      last_error_detail: entrada.motivo,
    })
    .eq("organization_id", entrada.organizationId)
    .eq("id", entrada.destinatarioId)
    .in("status", ["queued", "sending", "sent", "failed"])
    .select("id");
  return { devolvido: (devolvidos ?? []).length > 0 };
}

/**
 * Depois de uma falha: as últimas foram todas iguais? Então o problema é do
 * envio, mesmo que o código seja um que não conhecemos, e a campanha para.
 */
export async function pausarSeRepetirAFalha(
  admin: SupabaseClient,
  campanha: { id: string; organization_id: string },
  agora: Date,
): Promise<boolean> {
  const { data } = await admin
    .from("campaign_recipients")
    .select("status, last_error_code, last_error_detail")
    .eq("campaign_id", campanha.id)
    .not("last_attempt_at", "is", null)
    .order("last_attempt_at", { ascending: false })
    .limit(FALHAS_SEGUIDAS_PARA_PAUSAR);
  const ultimas = (data ?? []) as Array<{
    status: string;
    last_error_code: string | null;
    last_error_detail: string | null;
  }>;
  if (!deveParar(ultimas.map((u) => ({ status: u.status, codigo: u.last_error_code })))) return false;
  await pausarPorFalha(admin, {
    campanhaId: campanha.id,
    organizationId: campanha.organization_id,
    destinatarioId: null,
    codigo: ultimas[0]!.last_error_code ?? "falhas_seguidas",
    motivo: ultimas[0]!.last_error_detail ?? "Os últimos envios falharam pelo mesmo motivo.",
    agora,
  });
  return true;
}
