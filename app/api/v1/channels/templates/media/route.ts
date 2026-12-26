import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/channels/templates/media — a imagem do cabeçalho de um modelo do
 * número oficial.
 *
 * Devolve DUAS coisas, porque a Meta usa a imagem em dois momentos:
 *   - `handle`: a amostra que ela avalia na revisão do modelo;
 *   - `url`: o link que vai em CADA envio (a amostra da revisão não é reusada).
 *
 * O link é assinado e dura cinco anos: a imagem é material de divulgação, que
 * vai para todos da lista, e o modelo pode ser reusado por muito tempo. O bucket
 * continua privado, então só este arquivo fica alcançável por ele.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { extensaoDe, farejarTipo } from "@/lib/branding/logo-arquivo";
import { enviarAmostraDeImagem } from "@/lib/channels/meta/amostra-de-imagem";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { getWhatsappMediaStorage } from "@/lib/storage/whatsapp-media";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VALIDADE_SEGUNDOS = 5 * 365 * 24 * 60 * 60;
const TIPOS = new Set(["image/jpeg", "image/png"]);
const TAMANHO_MAX = 5 * 1024 * 1024;

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_templates" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", t("Campo 'file' (multipart) obrigatório."), 422, { requestId });
  }
  if (file.size > TAMANHO_MAX) {
    return fail("payload_too_large", t("A imagem precisa ter até 5 MB."), 413, { requestId });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  // O tipo sai dos BYTES: o rótulo do navegador é do cliente e pode mentir.
  const tipo = farejarTipo(bytes);
  if (!tipo || !TIPOS.has(tipo)) {
    return fail("unsupported_media_type", t("O cabeçalho aceita imagem JPG ou PNG válida."), 415, { requestId });
  }

  const admin = createAdminClient();
  const nome = `${randomUUID()}.${extensaoDe(tipo)}`;
  let handle: string;
  try {
    handle = await enviarAmostraDeImagem(admin, org.orgId, { bytes, tipo, nome });
  } catch (err) {
    const motivo = (err instanceof Error ? err.message : "").replace(/^meta_template_media:\s*/, "");
    return fail("channel_template_failed", `${t("A Meta não aceitou a imagem.")} ${motivo}`.trim(), 502, { requestId });
  }

  const caminho = `${org.orgId}/templates/${nome}`;
  const mediaStorage = getWhatsappMediaStorage(admin);
  const { error: erroUp } = await mediaStorage.upload(caminho, Buffer.from(bytes), {
    contentType: tipo,
    upsert: false,
  });
  if (erroUp) {
    logger.error("[templates/media] upload falhou", { detail: erroUp.message, requestId });
    return fail("internal_error", t("Erro ao subir a imagem."), 500, { requestId });
  }
  const { data: assinada, error: erroUrl } = await mediaStorage.createSignedUrl(
    caminho,
    VALIDADE_SEGUNDOS,
  );
  if (erroUrl || !assinada?.signedUrl) {
    logger.error("[templates/media] assinatura falhou", { detail: erroUrl?.message ?? "sem url", requestId });
    return fail("internal_error", t("Erro ao preparar o link da imagem."), 500, { requestId });
  }
  return ok({ handle, url: assinada.signedUrl }, { requestId });
}
