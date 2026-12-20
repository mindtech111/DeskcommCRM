/**
 * Gestão das definições aprovadas do canal oficial — listar, criar, editar e
 * apagar na Graph API da Meta.
 *
 * O canal oficial já espelhava (`template-sync.ts`); criar, editar e apagar
 * só existiam nos adapters de parceiro. Este módulo é o mesmo contrato
 * (`ChannelTemplateOps`) falando com `graph.facebook.com`.
 *
 * DELETE por nome SEM `hsm_id` apaga TODAS as variantes de idioma. A
 * assinatura exige o idioma, o id da variante é resolvido antes, e só então
 * a chamada sai — o mesmo cuidado do parceiro Graph-compatível.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  ChannelTemplate,
  ChannelTemplateDraft,
  ChannelTemplateOps,
  ChannelTenantScope,
} from "../types";
import { resolveMetaCreds } from "./credentials";
import { graphBaseUrl } from "./graph-base";
import { metaSessionForOrg } from "./session";

interface RawTemplate {
  id?: string;
  name?: string;
  language?: string;
  status?: string;
  category?: string | null;
  components?: unknown[];
  rejected_reason?: string | null;
  parameter_format?: string | null;
  error?: { message?: string; error_user_msg?: string; code?: number };
}

type Escopo = ChannelTenantScope & { sessionRef: string };

interface CredsOficial {
  token: string;
  graphVersion: string;
  wabaId: string;
}

async function creds(escopo: Escopo): Promise<CredsOficial> {
  const admin = createAdminClient();
  const c = await resolveMetaCreds(admin, {
    organizationId: escopo.organizationId,
    phoneNumberId: escopo.sessionRef,
  });
  if (!c) throw new Error("meta_not_configured: sem token para esta conexão.");

  const sessao = await metaSessionForOrg(escopo.organizationId);
  const wabaId = sessao?.wabaId ?? process.env.META_WABA_ID ?? null;
  if (!wabaId) throw new Error("meta_sem_waba: a conexão não tem conta (WABA).");
  return { token: c.token, graphVersion: c.graphVersion, wabaId };
}

function toNeutral(t: RawTemplate | null): ChannelTemplate {
  const componentes = t?.components;
  return {
    name: t?.name ?? "",
    language: t?.language ?? "",
    status: t?.status ?? "UNKNOWN",
    category: t?.category ?? null,
    components: Array.isArray(componentes) ? componentes : [],
    rejectedReason: t?.rejected_reason ?? null,
    parameterFormat: t?.parameter_format ?? null,
  };
}

async function lerJson(res: Response): Promise<RawTemplate | null> {
  return (await res.json().catch(() => null)) as RawTemplate | null;
}

function erroDaGraph(res: Response, json: RawTemplate | null, acao: string): Error {
  const detalhe = json?.error?.error_user_msg ?? json?.error?.message ?? json?.error?.code ?? "";
  return new Error(`meta_template_${acao}: ${res.status} ${detalhe}`.trim());
}

function mesmaOrigem(url: string, graphVersion: string): boolean {
  try {
    return new URL(url).origin === new URL(graphBaseUrl(graphVersion)).origin;
  } catch {
    return false;
  }
}

const CAMPOS_DA_LISTA =
  "id,name,language,status,category,parameter_format,rejected_reason,quality_score,components";

async function varrerModelos(
  c: CredsOficial,
  fields: string,
  emCada: (t: RawTemplate) => boolean,
  nome?: string,
): Promise<void> {
  const filtro = nome ? `&name=${encodeURIComponent(nome)}` : "";
  let url: string | null =
    `${graphBaseUrl(c.graphVersion)}/${encodeURIComponent(c.wabaId)}/message_templates?limit=100&fields=${fields}${filtro}`;

  for (let pagina = 0; pagina < 50 && url; pagina += 1) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${c.token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as
      (RawTemplate & { data?: RawTemplate[]; paging?: { next?: string } }) | null;
    if (!res.ok || json?.error) throw erroDaGraph(res, json, "failed");
    for (const t of json?.data ?? []) {
      if (!emCada(t)) return;
    }
    const proxima = json?.paging?.next;
    url = proxima && proxima !== url && mesmaOrigem(proxima, c.graphVersion) ? proxima : null;
  }
}

async function idDaVariante(c: CredsOficial, name: string, language: string): Promise<string> {
  const achados: string[] = [];
  await varrerModelos(
    c,
    "id,name,language",
    (t) => {
      if (t.id && t.name === name && t.language === language) {
        achados.push(t.id);
        return false;
      }
      return true;
    },
    name,
  );
  const id = achados[0];
  if (!id) {
    throw new Error(`meta_template_variante_ausente: ${name} (${language}) não está nesta conta.`);
  }
  return id;
}

async function postar(
  c: CredsOficial,
  caminho: string,
  body: Record<string, unknown>,
): Promise<ChannelTemplate> {
  const url = `${graphBaseUrl(c.graphVersion)}${caminho}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = await lerJson(res);
  if (!res.ok || json?.error) throw erroDaGraph(res, json, "failed");
  return toNeutral(json);
}

export const metaCloudTemplateOps: ChannelTemplateOps = {
  async list({ organizationId, sessionRef }): Promise<ChannelTemplate[]> {
    const c = await creds({ organizationId, sessionRef });
    const todos: ChannelTemplate[] = [];
    await varrerModelos(c, CAMPOS_DA_LISTA, (t) => {
      todos.push(toNeutral(t));
      return true;
    });
    return todos;
  },

  async create({ organizationId, sessionRef, draft }): Promise<ChannelTemplate> {
    const c = await creds({ organizationId, sessionRef });
    return postar(c, `/${encodeURIComponent(c.wabaId)}/message_templates`, {
      name: draft.name,
      language: draft.language,
      category: draft.category,
      components: draft.components,
      ...(draft.parameterFormat ? { parameter_format: draft.parameterFormat } : {}),
    });
  },

  async update({ organizationId, sessionRef, name, language, patch }): Promise<ChannelTemplate> {
    const c = await creds({ organizationId, sessionRef });
    const id = await idDaVariante(c, name, language);
    const editado = await postar(c, `/${encodeURIComponent(id)}`, {
      ...(patch.category ? { category: patch.category } : {}),
      ...(patch.components ? { components: patch.components } : {}),
    });
    return { ...editado, language };
  },

  async remove({ organizationId, sessionRef, name, language }): Promise<void> {
    const c = await creds({ organizationId, sessionRef });
    const id = await idDaVariante(c, name, language);
    const url =
      `${graphBaseUrl(c.graphVersion)}/${encodeURIComponent(c.wabaId)}/message_templates` +
      `?name=${encodeURIComponent(name)}&hsm_id=${encodeURIComponent(id)}`;
    const res = await fetch(url, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${c.token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw erroDaGraph(res, await lerJson(res), "failed");
  },
};

export type { ChannelTemplate, ChannelTemplateDraft };
