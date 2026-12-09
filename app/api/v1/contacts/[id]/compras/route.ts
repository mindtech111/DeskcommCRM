/**
 * GET /api/v1/contacts/[id]/compras — histórico de compras do contato.
 *
 * Só negócios ganhos (`status = 'won'`), de todos os funis da organização
 * que a pessoa já pode ver. A leitura é pelo cliente de SESSÃO: a RLS de
 * `crm_leads` (`fn_can_view_lead`) recorta o que o papel enxerga. O
 * `organization_id` sai do contato que essa mesma sessão conseguiu ler,
 * nunca do body.
 *
 * Não audita: é leitura. Não soma no painel comercial nem no resumo do CEO.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { LIMITE_DE_COMPRAS, agregarCompras, type NegocioParaCompra } from "@/lib/contacts/compras";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUNAS =
  "id, title, status, value_cents, currency, closed_at, pipeline_id, custom_fields, crm_pipelines(name, settings)";

type FunilEmbutido =
  { name: string; settings: unknown } | { name: string; settings: unknown }[] | null;

type Linha = {
  id: string;
  title: string;
  status: string;
  value_cents: number | null;
  currency: string | null;
  closed_at: string | null;
  pipeline_id: string;
  custom_fields: unknown;
  crm_pipelines: FunilEmbutido;
};

function um<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const supabase = await createClient();
  const { data: contato, error: contatoErr } = await supabase
    .from("contacts")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (contatoErr) return fail("internal_error", contatoErr.message, 500, { requestId });
  if (!contato) return fail("not_found", t("Contato não encontrado."), 404, { requestId });

  const filtro = supabase
    .from("crm_leads")
    .select(COLUNAS)
    .eq("contact_id", id)
    .eq("organization_id", authz.org.orgId)
    .eq("status", "won");

  const [lista, contagem] = await Promise.all([
    filtro.order("closed_at", { ascending: false, nullsFirst: false }).limit(LIMITE_DE_COMPRAS),
    supabase
      .from("crm_leads")
      .select("id", { count: "exact", head: true })
      .eq("contact_id", id)
      .eq("organization_id", authz.org.orgId)
      .eq("status", "won"),
  ]);

  if (lista.error) return fail("internal_error", lista.error.message, 500, { requestId });
  if (contagem.error) return fail("internal_error", contagem.error.message, 500, { requestId });

  const negocios: NegocioParaCompra[] = ((lista.data ?? []) as unknown as Linha[]).map((linha) => {
    const funil = um(linha.crm_pipelines);
    return {
      id: linha.id,
      title: linha.title,
      status: linha.status,
      value_cents: linha.value_cents,
      currency: linha.currency,
      closed_at: linha.closed_at,
      pipeline_id: linha.pipeline_id,
      pipeline_name: funil?.name ?? "",
      custom_fields: linha.custom_fields,
      pipeline_settings: funil?.settings,
    };
  });

  const total = contagem.count ?? negocios.length;
  return ok(agregarCompras(negocios, { truncado: total > negocios.length }), { requestId });
}
