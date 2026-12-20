/**
 * Recusa da plataforma depois do envio (webhook de status) no destinatário
 * da campanha.
 *
 * O trigger de ack já marca `failed`. Aqui só o 131049 muda de destino: o
 * teto de marketing por pessoa não é falha da campanha — o contato fica de
 * fora com motivo legível, e o restante da lista segue.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { classificarFalhaDeDisparo } from "./disparo-oficial";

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
    if (falha.classe === "permanente") {
      await admin
        .from("campaign_recipients")
        .update({
          last_error_code: falha.codigo,
          last_error_detail: falha.motivo,
        })
        .eq("organization_id", entrada.organizationId)
        .eq("message_id", entrada.messageId)
        .eq("status", "failed");
    }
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
