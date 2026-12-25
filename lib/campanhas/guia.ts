/**
 * O guia de uso dos disparos, em PDF, de cada organização.
 *
 * O arquivo mostra telas e números de uma clínica ou loja específica, então mora
 * no bucket privado, no caminho da organização, e nunca neste repositório. Trocar
 * o guia é trocar o arquivo: não pede versão nova. Sem arquivo, não há botão.
 */
import { createAdminClient } from "@/lib/supabase/admin";

/** Privado e fora da faxina de mídia do WhatsApp. */
const BUCKET_DO_GUIA = "internal-media";
const NOME_AO_BAIXAR = "Guia-de-Uso-Disparos-de-WhatsApp.pdf";
/** Só o tempo de o navegador seguir o redirecionamento. */
const VALIDADE_SEGUNDOS = 60;

export const caminhoDoGuia = (orgId: string) => `${orgId}/campanhas/guia-de-uso.pdf`;

/** Link assinado que baixa o guia. `null` quando a organização não tem guia. */
export async function linkDoGuia(orgId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .storage.from(BUCKET_DO_GUIA)
    .createSignedUrl(caminhoDoGuia(orgId), VALIDADE_SEGUNDOS, { download: NOME_AO_BAIXAR });
  return data?.signedUrl ?? null;
}
