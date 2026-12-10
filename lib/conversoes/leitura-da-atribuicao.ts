/**
 * Ler de qual anúncio o contato veio — o outro lado da 0164.
 *
 * A 0164 (`lib/leads/atribuicao-de-anuncio.ts`) ESTAMPA a atribuição no contato,
 * com guarda de primeiro toque e merge atômico no banco. Este arquivo é o
 * primeiro consumidor dela: até aqui o dado era só de escrita.
 *
 * Não reaproveito o tipo `AtribuicaoDeAnuncio` daquele módulo de propósito. Ele
 * é o formato de ESCRITA e carrega `bruto` — o payload inteiro de onde o dado
 * saiu, que existe para ser prova e pode ter qualquer tamanho. Quem vai enviar
 * precisa de três campos, e arrastar o payload cru para dentro do caminho de
 * envio só criaria chance de ele vazar para um log ou para o fio.
 */
import {
  lerIdentificadoresGoogle,
  type IdentificadoresGoogle,
} from "@/lib/plataformas-de-anuncio/google/identificadores";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ehPlataformaConhecida } from "@/lib/plataformas-de-anuncio/registry";
import type { PlataformaDeAnuncio } from "@/lib/plataformas-de-anuncio/types";

export interface AtribuicaoParaEnvio {
  plataforma: PlataformaDeAnuncio;
  /** `ad_source_id` — o `ctwa_clid`, o clique que abriu a conversa. */
  cliqueDeOrigem: string;
  telefone: string | null;
  identificadoresGoogle?: IdentificadoresGoogle;
  /** E-mail do contato, ainda em claro. O transporte da Meta hasheia. */
  email?: string;
  /** Cookie `_fbc` (ou `fb.1.<ms>.<fbclid>` gravado na captação). Não se hasheia. */
  fbc?: string;
  /** Cookie `_fbp`. Não se hasheia. */
  fbp?: string;
}

export type LeituraDeAtribuicao =
  | { temAtribuicao: true; atribuicao: AtribuicaoParaEnvio }
  | { temAtribuicao: false; motivo: "sem_contato" | "sem_atribuicao" | "plataforma_desconhecida" };

/**
 * ⚠️ FILTRA `organization_id` MESMO TENDO O ID DO CONTATO. O chamador é um
 * worker com client service-role, que bypassa RLS: um `contact_id` de outra
 * organização (por dado corrompido ou por bug de quem monta o evento) leria o
 * telefone e o clique de um terceiro e reportaria a venda na conta de anúncios
 * errada. O mesmo padrão de `encerraDemanda`, e pelo mesmo motivo.
 */
export async function lerAtribuicao(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null,
): Promise<LeituraDeAtribuicao> {
  if (!contactId) return { temAtribuicao: false, motivo: "sem_contato" };

  const { data, error } = await admin
    .from("contacts")
    .select("phone_number, email, source_metadata")
    .eq("id", contactId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) throw new Error("Não foi possível ler a origem do contato.");
  if (!data) return { temAtribuicao: false, motivo: "sem_contato" };

  const linha = data as {
    phone_number: string | null;
    email: string | null;
    source_metadata: unknown;
  };
  const meta =
    linha.source_metadata && typeof linha.source_metadata === "object"
      ? (linha.source_metadata as Record<string, unknown>)
      : {};

  const clique = typeof meta.ad_source_id === "string" ? meta.ad_source_id.trim() : "";
  const telefone = linha.phone_number ? linha.phone_number.replace(/\D/g, "") || null : null;
  const email = emailUtil(linha.email);

  // Página (link do WhatsApp ou formulário) é carimbada `site`.
  //
  // UTM da Meta, com ou sem clique ao lado: a venda vai para a Meta pelo
  // telefone. O gclid solto que o código `[dk1:]` também grava NÃO vira Google
  // — só `ad_raw.click_identifiers`, que o formulário escreve quando o envio
  // não é anúncio da Meta. Assim o caminho antigo da página não muda de plataforma.
  if (meta.ad_platform === "site") {
    if (utmDaMeta(meta.utm_source)) {
      return {
        temAtribuicao: true,
        atribuicao: completarMatch(
          { plataforma: "meta_ads", cliqueDeOrigem: "", telefone },
          meta,
          email,
        ),
      };
    }
    const bruto =
      meta.ad_raw && typeof meta.ad_raw === "object"
        ? (meta.ad_raw as Record<string, unknown>)
        : {};
    const ids = lerIdentificadoresGoogle(bruto.click_identifiers);
    const cliqueGoogle = ids?.gclid ?? ids?.gbraid ?? ids?.wbraid ?? "";
    if (ids && cliqueGoogle) {
      return {
        temAtribuicao: true,
        atribuicao: {
          plataforma: "google_ads",
          cliqueDeOrigem: cliqueGoogle,
          telefone,
          identificadoresGoogle: ids,
        },
      };
    }
    return { temAtribuicao: false, motivo: "sem_atribuicao" };
  }

  // Sem o clique não há atribuição utilizável: é ele que liga a venda ao anúncio.
  // Ter `ad_platform` sem `ad_source_id` acontece quando o payload trouxe o
  // referral sem o identificador — a 0164 grava os dois como vieram.
  if (!clique) return { temAtribuicao: false, motivo: "sem_atribuicao" };

  // Plataforma que não está no vocabulário significa dado gravado por uma versão
  // futura (ou corrompido). Recusar explicitamente é melhor que assumir a Meta e
  // reportar a venda na conta errada.
  if (!ehPlataformaConhecida(meta.ad_platform)) {
    return { temAtribuicao: false, motivo: "plataforma_desconhecida" };
  }

  const bruto =
    meta.ad_raw && typeof meta.ad_raw === "object" ? (meta.ad_raw as Record<string, unknown>) : {};
  const ids =
    meta.ad_platform === "google_ads"
      ? lerIdentificadoresGoogle(bruto.click_identifiers ?? { gclid: clique })
      : null;
  if (meta.ad_platform === "google_ads" && !ids)
    return { temAtribuicao: false, motivo: "sem_atribuicao" };

  return {
    temAtribuicao: true,
    atribuicao: completarMatch(
      {
        plataforma: meta.ad_platform,
        ...(ids ? { identificadoresGoogle: ids } : {}),
        cliqueDeOrigem: clique,
        // Só dígitos: a plataforma exige E.164 sem `+` nem separadores ANTES do
        // hash. Normalizar depois do hash seria tarde — o hash já estaria errado.
        telefone,
      },
      meta,
      email,
    ),
  };
}

const RE_ID = /^[A-Za-z0-9._~-]+$/;

function textoDeId(valor: unknown): string | undefined {
  if (typeof valor !== "string") return undefined;
  const limpo = valor.trim();
  if (limpo === "" || limpo.length > 512 || !RE_ID.test(limpo)) return undefined;
  return limpo;
}

function emailUtil(valor: unknown): string | undefined {
  if (typeof valor !== "string") return undefined;
  const limpo = valor.trim().toLowerCase();
  if (limpo.length > 320 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(limpo)) return undefined;
  return limpo;
}

/** Acrescenta o que a CAPI casa, só quando o contato tem. Ausente = o objeto de antes. */
function completarMatch(
  base: AtribuicaoParaEnvio,
  meta: Record<string, unknown>,
  email: string | undefined,
): AtribuicaoParaEnvio {
  const fbc = textoDeId(meta.fbc);
  const fbp = textoDeId(meta.fbp);
  return {
    ...base,
    ...(email ? { email } : {}),
    ...(fbc ? { fbc } : {}),
    ...(fbp ? { fbp } : {}),
  };
}

/**
 * Os `utm_source` que significam "anúncio da Meta". Lista fechada e explícita:
 * quem monta o link escolhe o texto, e casar por "contém face" pegaria
 * `facebook_organico` e mandaria venda orgânica para a conta de anúncios.
 */
export const UTM_SOURCES_DA_META: ReadonlySet<string> = new Set([
  "meta",
  "facebook",
  "fb",
  "instagram",
  "ig",
]);

function utmDaMeta(valor: unknown): boolean {
  return typeof valor === "string" && UTM_SOURCES_DA_META.has(valor.trim().toLowerCase());
}
