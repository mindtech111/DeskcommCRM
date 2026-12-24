/**
 * Recusa da plataforma depois do envio (webhook de status) no destinatário
 * da campanha.
 *
 * O trigger de ack já marca `failed`. Dois casos mudam de destino: o 131049
 * (teto de marketing por pessoa) tira só o contato, com motivo legível; e a
 * recusa que vale para todo mundo (cartão, acesso, modelo pausado) PAUSA a
 * campanha e devolve o contato à fila.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { classificarFalhaDeDisparo } from "./disparo-oficial";
import { pausarPorFalha } from "./pausa-por-falha";
import { CODIGO_RECUSA_DE_MARKETING, registrarRecusaDeMarketing } from "./recusa-de-marketing";

export async function aplicarFalhaOficialNaCampanha(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    messageId: string;
    errorCode: string | null;
    errorMessage: string | null;
  },
): Promise<void> {
  const falha = classificarFalhaDeDisparo(entrada.errorCode, entrada.errorMessage);
  if (falha.classe !== "limite_por_contato") {
    if (falha.classe === "exige_pausa" || falha.codigo === CODIGO_RECUSA_DE_MARKETING) {
      const { data: alvo } = await admin
        .from("campaign_recipients")
        .select("id, campaign_id, contact_id")
        .eq("organization_id", entrada.organizationId)
        .eq("message_id", entrada.messageId)
        .maybeSingle();
      const linha = alvo as { id: string; campaign_id: string; contact_id: string } | null;
      if (!linha) return;
      if (falha.classe === "exige_pausa") {
        const { devolvido } = await pausarPorFalha(admin, {
          campanhaId: linha.campaign_id,
          organizationId: entrada.organizationId,
          destinatarioId: linha.id,
          codigo: falha.codigo,
          motivo: falha.motivo,
          agora: new Date(),
        });
        if (devolvido) return;
      } else {
        await registrarRecusaDeMarketing(admin, {
          organizationId: entrada.organizationId,
          contactId: linha.contact_id,
          agora: new Date(),
        });
      }
    }
    // O motivo em português por cima do título em inglês que o gatilho gravou.
    await admin
      .from("campaign_recipients")
      .update({ last_error_code: falha.codigo, last_error_detail: falha.motivo })
      .eq("organization_id", entrada.organizationId)
      .eq("message_id", entrada.messageId)
      .eq("status", "failed");
    return;
  }

  await admin
    .from("campaign_recipients")
    .update({
      status: "skipped",
      last_error_code: falha.codigo,
      last_error_detail: falha.motivo,
    })
    .eq("organization_id", entrada.organizationId)
    .eq("message_id", entrada.messageId)
    .in("status", ["queued", "sending", "sent", "failed"]);
}
