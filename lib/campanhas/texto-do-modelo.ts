/**
 * O texto do modelo aprovado, como a pessoa recebe.
 *
 * A campanha por modelo guarda só o NOME dele em `message_body`, e era o nome
 * ("hello_world") que ia para o balão da conversa: quem atende a resposta não
 * via o que o cliente leu. O texto sai do espelho dos modelos, pelo mesmo
 * renderizador da prévia do Inbox.
 *
 * Nunca lança: é o registro do que saiu, não uma condição para sair. `null`
 * deixa quem chama usar o que já usava.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { linhaDoEspelho } from "@/lib/channels/linha-do-espelho";
import { renderTemplateBody } from "@/lib/channels/meta/render-template";

import { idiomaDoTemplate } from "./disparo-oficial";

export async function textoDoModelo(
  db: SupabaseClient,
  m: {
    organizationId: string;
    channelSessionId: string;
    nome: string | null;
    idioma: string | null;
    valores: Record<string, string>;
  },
): Promise<string | null> {
  const nome = (m.nome ?? "").trim();
  if (nome === "") return null;
  const idioma = idiomaDoTemplate(m.idioma);
  try {
    const { data } = await linhaDoEspelho<{ components: unknown; parameter_format: string | null }>(
      db,
      "components, parameter_format",
      { organizationId: m.organizationId, channelSessionId: m.channelSessionId, name: nome, language: idioma },
    );
    if (!data) return null;
    const texto = renderTemplateBody(data.components, m.valores, {
      name: nome,
      language: idioma,
      ...(data.parameter_format ? { parameterFormat: data.parameter_format } : {}),
    });
    return texto.trim() === "" ? null : texto;
  } catch {
    return null;
  }
}
