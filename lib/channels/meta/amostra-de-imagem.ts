/**
 * Entrega à Meta a imagem de exemplo do cabeçalho e devolve o identificador.
 *
 * A API oficial não aceita link no exemplo do cabeçalho de mídia: pede o
 * identificador (`header_handle`) que sai do envio do arquivo em dois passos.
 * O envio é do APP dono do acesso, por isso o primeiro passo descobre qual é.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveMetaCreds } from "./credentials";
import { graphBaseUrl } from "./graph-base";
import { metaSessionForOrg } from "./session";

type Resposta = { id?: string; h?: string; error?: { message?: string; error_user_msg?: string } };

async function chamar(url: string, init: RequestInit): Promise<Resposta> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const corpo = (await res.json().catch(() => ({}))) as Resposta;
  if (!res.ok || corpo.error) {
    throw new Error(
      `meta_template_media: ${corpo.error?.error_user_msg ?? corpo.error?.message ?? `http_${res.status}`}`,
    );
  }
  return corpo;
}

export async function enviarAmostraDeImagem(
  admin: SupabaseClient,
  organizationId: string,
  imagem: { bytes: Uint8Array; tipo: string; nome: string },
): Promise<string> {
  const sessao = await metaSessionForOrg(organizationId);
  const creds = sessao
    ? await resolveMetaCreds(admin, { organizationId, phoneNumberId: sessao.phoneNumberId ?? "" })
    : null;
  if (!creds) throw new Error("meta_template_media: o número oficial não está conectado.");

  const base = graphBaseUrl(creds.graphVersion);
  const autorizacao = { Authorization: `Bearer ${creds.token}` };
  const app = await chamar(`${base}/app?fields=id`, { headers: autorizacao });
  if (!app.id) throw new Error("meta_template_media: a Meta não informou o aplicativo do acesso.");

  const abertura = new URLSearchParams({
    file_name: imagem.nome,
    file_length: String(imagem.bytes.byteLength),
    file_type: imagem.tipo,
  });
  const envio = await chamar(`${base}/${encodeURIComponent(app.id)}/uploads?${abertura}`, {
    method: "POST",
    headers: autorizacao,
  });
  if (!envio.id) throw new Error("meta_template_media: a Meta não abriu o envio da imagem.");

  const fim = await chamar(`${base}/${envio.id}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${creds.token}`, file_offset: "0" },
    body: Buffer.from(imagem.bytes),
  });
  if (!fim.h) throw new Error("meta_template_media: a Meta não devolveu o identificador da imagem.");
  return fim.h;
}
