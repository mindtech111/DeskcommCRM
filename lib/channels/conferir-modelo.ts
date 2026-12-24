/**
 * O modelo da campanha está pronto para sair? Conferido ANTES de começar.
 *
 * Sem isto a campanha iniciava com modelo em análise, pausado ou com campo em
 * branco, e a recusa aparecia contato por contato. Antes de olhar, atualiza o
 * espelho com a Meta: o aviso de pausa pode não ter chegado. Se a Meta não
 * responder, vale o último estado conhecido, e o envio ainda se protege.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { CHANNEL_PROVIDER_META } from "./capabilities";
import { linhaDoEspelho } from "./linha-do-espelho";
import { missingSlots, slotKey } from "./meta/build-components";
import { resolveMetaCreds } from "./meta/credentials";
import { deriveTemplateContract, describeAddress } from "./meta/template-contract";
import { syncTemplates } from "./meta/template-sync";

const ESPERA_DA_META_MS = 8_000;

const ESTADO: Record<string, string> = {
  PENDING: "ainda está em análise na Meta",
  IN_APPEAL: "está em recurso na Meta",
  REJECTED: "foi recusado pela Meta",
  PAUSED: "está pausado pela Meta por causa da qualidade",
  DISABLED: "foi desativado pela Meta",
  ARCHIVED: "está arquivado na Meta",
  DELETED: "foi apagado na Meta",
  PENDING_DELETION: "está sendo apagado na Meta",
};

async function atualizarEspelho(
  admin: SupabaseClient,
  organizationId: string,
  sessao: { meta_waba_id: string | null; meta_phone_number_id: string | null },
): Promise<void> {
  if (!sessao.meta_waba_id || !sessao.meta_phone_number_id) return;
  const wabaId = sessao.meta_waba_id;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    const creds = await resolveMetaCreds(admin, { organizationId, phoneNumberId: sessao.meta_phone_number_id });
    if (!creds) return;
    await Promise.race([
      syncTemplates({ organizationId, wabaId, token: creds.token, graphVersion: creds.graphVersion }),
      new Promise((_, recusar) => {
        relogio = setTimeout(() => recusar(new Error("tempo esgotado")), ESPERA_DA_META_MS);
      }),
    ]);
  } catch (err) {
    logger.warn("[campanha] não atualizou os modelos antes de conferir", {
      motivo: err instanceof Error ? err.message.slice(0, 200) : "erro",
    });
  } finally {
    clearTimeout(relogio);
  }
}

/** `null` = pode sair. Texto = o que falta, para quem opera ler. */
export async function problemaDoModelo(
  admin: SupabaseClient,
  alvo: {
    organizationId: string;
    channelSessionId: string;
    nome: string | null;
    idioma: string;
    valores: Record<string, string>;
  },
): Promise<string | null> {
  const nome = (alvo.nome ?? "").trim();
  if (nome === "") return "Escolha o modelo aprovado antes de continuar.";

  const { data } = await admin
    .from("channel_sessions")
    .select("provider, meta_waba_id, meta_phone_number_id")
    .eq("organization_id", alvo.organizationId)
    .eq("id", alvo.channelSessionId)
    .maybeSingle();
  const sessao = data as {
    provider: string;
    meta_waba_id: string | null;
    meta_phone_number_id: string | null;
  } | null;
  if (sessao?.provider === CHANNEL_PROVIDER_META) {
    await atualizarEspelho(admin, alvo.organizationId, sessao);
  }

  const { data: linha, error } = await linhaDoEspelho<{
    status: string;
    components: unknown;
    parameter_format: string | null;
  }>(admin, "status, components, parameter_format", {
    organizationId: alvo.organizationId,
    channelSessionId: alvo.channelSessionId,
    name: nome,
    language: alvo.idioma,
  });
  if (error) return `Não foi possível conferir o modelo: ${error.message}`;
  if (!linha) return `O modelo "${nome}" não existe na conta deste número. Escolha outro ou sincronize os modelos.`;
  if (linha.status !== "APPROVED") {
    return `O modelo "${nome}" ${ESTADO[linha.status] ?? `está com o estado ${linha.status} na Meta`}. Só modelo aprovado pode ser enviado.`;
  }

  const contrato = deriveTemplateContract({
    name: nome,
    language: alvo.idioma,
    parameter_format: linha.parameter_format ?? "POSITIONAL",
    components: linha.components as never,
  });
  const faltando = missingSlots(contrato, alvo.valores);
  if (faltando.length > 0) {
    return `Preencha os campos do modelo: ${faltando
      .map((s) => `${describeAddress(s.address)} {{${s.key}}}`)
      .join(", ")}.`;
  }
  const semLink = contrato.slots.some(
    (s) =>
      ["image", "video", "document"].includes(s.expects) &&
      !/^https:\/\/[^\s/]+/i.test((alvo.valores[slotKey(s.address, s.key)] ?? "").trim()),
  );
  return semLink ? "O arquivo do cabeçalho precisa de um link público que comece com https://." : null;
}
