/**
 * A Meta ainda está ENTREGANDO as mensagens dos clientes para cá?
 *
 * O número pode enviar e não receber nada: basta alguém remover a assinatura do
 * webhook no painel da Meta. Nada falha — as respostas só param de chegar, e a
 * tela de Conexões seguia dizendo "Webhook registrado", que é o desfecho do
 * registro e não o estado de agora.
 *
 * Três leituras, nenhuma escrita:
 *   1. `/app` com o token do canal      → qual app fala por este número;
 *   2. `/{waba}/subscribed_apps`        → a conta entrega para esse app?
 *   3. `/{app}/subscriptions`           → o app assina o campo `messages`?
 *      (só aceita o token do APP, `id|segredo`)
 *
 * `null` = não deu para saber (rede, segredo de outro app, permissão). Não é
 * "parou": alarme por falta de resposta ensinaria a ignorar o alarme.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { appDaMeta } from "./app";
import { graphBaseUrl } from "./graph-base";

const OBJETO = "whatsapp_business_account";

type Corpo = Record<string, unknown>;

async function ler(caminho: string, token: string): Promise<Corpo | null> {
  try {
    const res = await fetch(`${graphBaseUrl()}/${caminho}`, {
      // No cabeçalho, nunca na URL: URL vai para log de proxy.
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const corpo = (await res.json().catch(() => null)) as Corpo | null;
    return res.ok && corpo && !corpo.error ? corpo : null;
  } catch {
    return null;
  }
}

const lista = (v: unknown): Corpo[] | null => (Array.isArray(v) ? (v as Corpo[]) : null);

/** A Graph devolve cada campo como texto ou como `{ name, version }`. */
function assina(campos: unknown, nome: string): boolean {
  return (lista(campos) ?? []).some(
    (c) => (c as unknown) === nome || (typeof c === "object" && c !== null && c.name === nome),
  );
}

export async function metaEntregaMensagens(input: {
  wabaId: string;
  token: string;
  appSecret: string;
}): Promise<boolean | null> {
  const app = await ler("app?fields=id", input.token);
  const appId = typeof app?.id === "string" ? app.id : null;
  if (!appId) return null;

  const [daConta, doApp] = await Promise.all([
    ler(`${input.wabaId}/subscribed_apps`, input.token),
    ler(`${appId}/subscriptions`, `${appId}|${input.appSecret}`),
  ]);

  const inscritos = lista(daConta?.data);
  if (
    inscritos &&
    !inscritos.some((i) => (i.whatsapp_business_api_data as Corpo | undefined)?.id === appId)
  ) {
    return false;
  }

  const assinaturas = lista(doApp?.data);
  if (!assinaturas) return null;
  const doWhatsApp = assinaturas.find((a) => a.object === OBJETO);
  if (!doWhatsApp || doWhatsApp.active === false || !assina(doWhatsApp.fields, "messages")) return false;

  return inscritos ? true : null;
}

/** O mesmo, a partir da sessão do canal. Nunca lança: na dúvida, `null`. */
export async function sessaoRecebeMensagens(
  admin: SupabaseClient,
  sessao: { organizationId: string; phoneNumberId: string; token: string },
): Promise<boolean | null> {
  try {
    const { appSecret } = await appDaMeta();
    if (!appSecret) return null;
    const { data } = await admin
      .from("channel_sessions")
      .select("meta_waba_id")
      .eq("organization_id", sessao.organizationId)
      .eq("meta_phone_number_id", sessao.phoneNumberId)
      .is("archived_at", null)
      .maybeSingle();
    const wabaId = (data as { meta_waba_id?: string | null } | null)?.meta_waba_id;
    if (!wabaId) return null;
    return await metaEntregaMensagens({ wabaId, token: sessao.token, appSecret });
  } catch {
    return null;
  }
}
