/**
 * Origem de anúncio de um lead que chegou por FORMULÁRIO.
 *
 * A conversão não lê o card. Ela lê o contato (`lib/conversoes/leitura-da-atribuicao.ts`):
 * a Meta aceita `ad_platform = "site"` com `utm_source` de anúncio, e o Google
 * aceita o clique em `ad_raw.click_identifiers` (o mesmo lugar do caminho de
 * WhatsApp). O webhook já guardava `utm_*` e deixava `gclid` / `fbclid` /
 * `fbp` / `fbc` no card — daí o lead da landing nunca ser elegível.
 *
 * Primeiro toque fica no banco (`fn_estampar_origem_de_formulario`): se o
 * contato já tem `ad_platform`, o UPDATE casa zero linhas. A função NÃO mexe
 * em `contacts.source` — um contato que nasceu no WhatsApp continua WhatsApp.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { UTM_SOURCES_DA_META } from "@/lib/conversoes/leitura-da-atribuicao";

const TETO_UTM = 200;
const TETO_ID = 512;
const RE_UTM = /^(?:ft_|lt_)?utm_[a-z0-9_]+$/;
const RE_ID = /^[A-Za-z0-9._~-]+$/;

export interface CamposDoFormulario {
  source_metadata?: Record<string, unknown> | null;
  custom_fields?: Record<string, unknown> | null;
}

function texto(valor: unknown, teto: number): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  if (limpo === "" || limpo.length > teto) return null;
  if (/[\u0000-\u001f]/.test(limpo)) return null;
  return limpo;
}

function identificador(valor: unknown): string | null {
  const limpo = texto(valor, TETO_ID);
  if (!limpo || !RE_ID.test(limpo)) return null;
  return limpo;
}

function bolsa(entrada: CamposDoFormulario): Record<string, unknown> {
  // source_metadata por último: o mapeador já separou utm_* para lá, e essa
  // cópia vence um campo de formulário com o mesmo nome.
  return { ...(entrada.custom_fields ?? {}), ...(entrada.source_metadata ?? {}) };
}

/**
 * O metadata que vai para o contato, ou `null` quando o envio não trouxe
 * origem nenhuma — aí não se carimba `ad_platform`, e um anúncio posterior
 * ainda pode ser o primeiro toque.
 *
 * UTM da Meta vence o clique do Google no mesmo envio: a régua que já existe
 * para página é o `utm_source`, e pôr o gclid em `ad_source_id` faria a leitura
 * tratar o contato como plataforma desconhecida. O gclid continua gravado;
 * só não disputa a plataforma.
 */
export function atribuicaoDeFormulario(
  entrada: CamposDoFormulario,
  agoraMs: number = Date.now(),
): Record<string, unknown> | null {
  const campos = bolsa(entrada);
  const utm: Record<string, string> = {};
  for (const [bruta, valor] of Object.entries(campos)) {
    const chave = bruta.trim().toLowerCase();
    if (!RE_UTM.test(chave)) continue;
    const limpo = texto(valor, TETO_UTM);
    if (limpo) utm[chave] = limpo;
  }
  if (!utm.utm_source) {
    const fallback = utm.lt_utm_source ?? utm.ft_utm_source;
    if (fallback) utm.utm_source = fallback;
  }

  const gclid = identificador(campos.gclid);
  const gbraid = identificador(campos.gbraid);
  const wbraid = identificador(campos.wbraid);
  const fbclid = identificador(campos.fbclid);
  const fbp = identificador(campos.fbp);
  let fbc = identificador(campos.fbc);
  if (!fbc && fbclid) {
    const sintetico = `fb.1.${agoraMs}.${fbclid}`;
    if (sintetico.length <= TETO_ID) fbc = sintetico;
  }

  const temUtm = Object.keys(utm).length > 0;
  const temGoogle = Boolean(gclid || gbraid || wbraid);
  const temNavegador = Boolean(fbclid || fbc || fbp);
  if (!temUtm && !temGoogle && !temNavegador) return null;

  const utmMeta =
    typeof utm.utm_source === "string" &&
    UTM_SOURCES_DA_META.has(utm.utm_source.trim().toLowerCase());
  const cliqueGoogle = gclid ?? gbraid ?? wbraid ?? null;
  const reivindicaGoogle = Boolean(cliqueGoogle) && !utmMeta;

  const metadata: Record<string, unknown> = {
    ad_platform: "site",
    ad_source_id: reivindicaGoogle ? cliqueGoogle : null,
    origem: "site",
    ...utm,
  };
  if (gclid) metadata.gclid = gclid;
  if (gbraid) metadata.gbraid = gbraid;
  if (wbraid) metadata.wbraid = wbraid;
  if (fbclid) metadata.fbclid = fbclid;
  if (fbc) metadata.fbc = fbc;
  if (fbp) metadata.fbp = fbp;
  if (reivindicaGoogle && cliqueGoogle) {
    metadata.ad_raw = {
      click_identifiers: {
        ...(gclid ? { gclid } : {}),
        ...(gbraid ? { gbraid } : {}),
        ...(wbraid ? { wbraid } : {}),
      },
    };
  }
  return metadata;
}

/**
 * Melhor esforço: perder a origem não pode recusar o lead. A guarda de não
 * sobrescrever mora na função do banco, não aqui.
 */
export async function estamparAtribuicaoDoFormulario(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  entrada: CamposDoFormulario,
): Promise<void> {
  const metadata = atribuicaoDeFormulario(entrada);
  if (!metadata) return;
  try {
    const resultado = (await admin.rpc(
      "fn_estampar_origem_de_formulario" as never,
      {
        p_org: organizationId,
        p_contact: contactId,
        p_metadata: metadata,
      } as never,
    )) as { error: { message: string } | null };
    if (resultado.error) {
      logger.warn("[webhooks.formulario] origem de anúncio não gravada", {
        organizationId,
        contactId,
        detail: resultado.error.message.slice(0, 200),
      });
    }
  } catch (erro) {
    logger.warn("[webhooks.formulario] origem de anúncio não gravada", {
      organizationId,
      contactId,
      detail: erro instanceof Error ? erro.message.slice(0, 200) : "falha ao gravar",
    });
  }
}
