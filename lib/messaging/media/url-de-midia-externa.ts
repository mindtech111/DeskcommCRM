/**
 * Guarda anti-SSRF do envio de mídia por `media_url`.
 *
 * Quem baixa o arquivo é o gateway de mensageria, de DENTRO da rede do
 * servidor: uma `media_url` apontando para 169.254.169.254 ou para um serviço
 * do compose faria o gateway buscar o endereço interno e entregar o conteúdo
 * ao contato. `media_url` chega pela API pública e pelas ferramentas MCP, então
 * não há "chamador confiável" a presumir.
 *
 * Exceções permitidas (somente URLs ASSINADAS pelo Storage desta instalação):
 *   1. Supabase Storage (`<NEXT_PUBLIC_SUPABASE_URL>/storage/v1/object/sign/…`).
 *      Assinar exige a service role, então quem a tem recebeu-a do servidor.
 *   2. S3 / Cloudflare R2 (quando `STORAGE_BACKEND=s3`): URL pré-assinada
 *      SigV4 (`X-Amz-Algorithm` + `X-Amz-Signature`) apontando exatamente para
 *      o endpoint e bucket configurados em `S3_ENDPOINT` e
 *      `S3_WHATSAPP_MEDIA_BUCKET` (path-style ou virtual-hosted-style).
 */
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertDestinoResolvidoSeguro } from "@/lib/automation/outbound-ip";
import { env } from "@/lib/env";
import { isS3WhatsappMediaEnabled, WHATSAPP_MEDIA_BUCKET } from "@/lib/storage/whatsapp-media";

function ehUrlAssinadaDoProprioStorage(url: URL): boolean {
  let base: URL;
  try {
    base = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  } catch {
    return false;
  }
  // `new URL` já normalizou `..`: `/storage/v1/object/sign/../../rest` não
  // chega aqui com o prefixo.
  return url.origin === base.origin && url.pathname.startsWith("/storage/v1/object/sign/");
}

function ehUrlAssinadaDoProprioS3(url: URL): boolean {
  if (!isS3WhatsappMediaEnabled()) return false;
  const endpointRaw = (process.env.S3_ENDPOINT || "").trim();
  if (!endpointRaw) return false;

  let endpoint: URL;
  try {
    endpoint = new URL(endpointRaw);
  } catch {
    return false;
  }

  // Exige assinatura SigV4 explícita na query string.
  if (!url.searchParams.get("X-Amz-Signature") || !url.searchParams.get("X-Amz-Algorithm")) {
    return false;
  }

  const bucket = (process.env.S3_WHATSAPP_MEDIA_BUCKET || "").trim() || WHATSAPP_MEDIA_BUCKET;

  // Path-style: <S3_ENDPOINT>/<bucket>/<key>?X-Amz-...
  if (url.origin === endpoint.origin && url.pathname.startsWith(`/${bucket}/`)) {
    return true;
  }

  // Virtual-hosted-style: https://<bucket>.<endpoint-host>/<key>?X-Amz-...
  if (
    url.protocol === endpoint.protocol &&
    url.port === endpoint.port &&
    url.hostname === `${bucket}.${endpoint.hostname}` &&
    url.pathname.length > 1
  ) {
    return true;
  }

  return false;
}

/** Lança `unsafe_url:*` quando a URL não pode ser entregue ao gateway. */
export async function assertUrlDeMidiaSegura(bruta: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(bruta);
  } catch {
    throw new Error("unsafe_url:invalid");
  }
  if (ehUrlAssinadaDoProprioStorage(url) || ehUrlAssinadaDoProprioS3(url)) return;
  assertSafeOutboundUrl(bruta);
  await assertDestinoResolvidoSeguro(url.hostname);
}
