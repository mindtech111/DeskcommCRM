/**
 * Recusa da plataforma depois do envio (webhook de status) no destinatário
 * da campanha.
 *
 * É por aqui que chega a maioria das recusas: a Meta aceita o pedido e só depois
 * avisa que não entregou. O gatilho do banco já marcou `failed`; esta função dá
 * ao contato o mesmo destino que ele teria se a recusa viesse na hora:
 *
 *   - vale para a lista inteira (cartão, acesso, modelo): PAUSA a campanha;
 *   - ritmo da plataforma: a campanha espera, cada vez mais, e depois pausa;
 *   - 131049 ou instabilidade: volta para a fila, até o máximo de tentativas;
 *   - 131050: registra a recusa de marketing no contato;
 *   - o resto fica como falha, com o motivo em português.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  classificarFalhaDeDisparo,
  MAX_TENTATIVAS,
  MOTIVO_FORA_DA_CAMPANHA,
  vinteEQuatroHorasDepois,
} from "./disparo-oficial";
import { pausarPorFalha, pausarSeRepetirAFalha } from "./pausa-por-falha";
import { CODIGO_RECUSA_DE_MARKETING, registrarRecusaDeMarketing } from "./recusa-de-marketing";
import { esperarAPlataforma } from "./ritmo-da-plataforma";

/** Quem ainda não teve a mensagem entregue. */
const SEM_ENTREGA = ["queued", "sending", "sent", "failed"];

export async function aplicarFalhaOficialNaCampanha(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    messageId: string;
    errorCode: string | null;
    errorMessage: string | null;
  },
): Promise<void> {
  const { data } = await admin
    .from("campaign_recipients")
    .select("id, campaign_id, contact_id, attempt_count")
    .eq("organization_id", entrada.organizationId)
    .eq("message_id", entrada.messageId)
    .maybeSingle();
  const alvo = data as {
    id: string;
    campaign_id: string;
    contact_id: string;
    attempt_count: number | null;
  } | null;
  // Mensagem que não é de campanha.
  if (!alvo) return;

  const falha = classificarFalhaDeDisparo(entrada.errorCode, entrada.errorMessage);
  const agora = new Date();
  const erro = { last_error_code: falha.codigo, last_error_detail: falha.motivo };
  const gravar = (mudanca: Record<string, unknown>) =>
    admin
      .from("campaign_recipients")
      .update({ ...erro, ...mudanca })
      .eq("organization_id", entrada.organizationId)
      .eq("id", alvo.id)
      .eq("message_id", entrada.messageId)
      .in("status", SEM_ENTREGA);

  if (falha.classe === "exige_pausa") {
    const { devolvido } = await pausarPorFalha(admin, {
      campanhaId: alvo.campaign_id,
      organizationId: entrada.organizationId,
      destinatarioId: alvo.id,
      codigo: falha.codigo,
      motivo: falha.motivo,
      agora,
    });
    if (devolvido) return;
  }

  const tentativa = alvo.attempt_count ?? 1;
  if (falha.classe === "ritmo_da_plataforma" && (await campanhaAberta(admin, entrada.organizationId, alvo.campaign_id))) {
    await esperarAPlataforma(admin, {
      campanhaId: alvo.campaign_id,
      organizationId: entrada.organizationId,
      destinatarioId: alvo.id,
      tentativa,
      codigo: falha.codigo,
      motivo: falha.motivo,
      agora,
    });
    return;
  }

  const espera =
    falha.classe === "limite_por_contato"
      ? vinteEQuatroHorasDepois(agora)
      : falha.classe === "repetivel"
        ? new Date(agora.getTime() + tentativa * 5 * 60_000)
        : null;
  if (espera && tentativa < MAX_TENTATIVAS && (await campanhaAberta(admin, entrada.organizationId, alvo.campaign_id))) {
    await gravar({
      status: "pending",
      sending_at: null,
      sent_at: null,
      message_id: null,
      next_attempt_at: espera.toISOString(),
    });
    return;
  }
  if (falha.classe === "limite_por_contato") {
    await gravar({ status: "skipped", last_error_detail: MOTIVO_FORA_DA_CAMPANHA });
    return;
  }

  if (falha.codigo === CODIGO_RECUSA_DE_MARKETING) {
    await registrarRecusaDeMarketing(admin, {
      organizationId: entrada.organizationId,
      contactId: alvo.contact_id,
      agora,
    });
  }
  await gravar({ status: "failed" });
  await pausarSeRepetirAFalha(
    admin,
    { id: alvo.campaign_id, organization_id: entrada.organizationId },
    agora,
  );
}

/**
 * A recusa pode chegar ANTES de a rodada ligar a mensagem ao destinatário: o
 * aviso não acha ninguém e se perde. Chamada logo depois dessa ligação.
 */
export async function aplicarRecusaQueChegouAntes(
  admin: SupabaseClient,
  organizationId: string,
  messageId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("messages")
    .select("status, error_code, error_message")
    .eq("organization_id", organizationId)
    .eq("id", messageId)
    .maybeSingle();
  const m = data as { status: string; error_code: string | null; error_message: string | null } | null;
  if (m?.status !== "failed") return false;
  await aplicarFalhaOficialNaCampanha(admin, {
    organizationId,
    messageId,
    errorCode: m.error_code,
    errorMessage: m.error_message,
  });
  return true;
}

/** Só campanha em andamento ou pausada volta a enviar; encerrada não reabre. */
async function campanhaAberta(admin: SupabaseClient, organizationId: string, id: string): Promise<boolean> {
  const { data } = await admin
    .from("campaigns")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  return ["running", "paused"].includes((data as { status?: string } | null)?.status ?? "");
}
