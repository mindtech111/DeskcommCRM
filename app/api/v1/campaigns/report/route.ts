/**
 * GET /api/v1/campaigns/report — todas as campanhas com os números de cada uma:
 * as do CRM (somadas no banco por `fn_campaigns_report`) e o histórico importado
 * de outra ferramenta. Só leitura.
 *
 * A lista vem inteira (até 1.000 de cada) porque a tela soma os cartões do
 * período escolhido: total sobre uma página mentiria.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { categoriasDosModelos } from "@/lib/campanhas/categoria-do-modelo";
import { linhaDoCrm, linhaImportada, ordenarRelatorio } from "@/lib/campanhas/relatorio";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const TETO = 1000;

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const supabase = await createClient();
  const [campanhas, numeros, importadas] = await Promise.all([
    supabase
      .from("campaigns")
      .select("id, name, status, started_at, created_at, meta_template_name")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .limit(TETO),
    supabase.rpc("fn_campaigns_report", { p_org: orgId }),
    supabase
      .from("imported_campaigns")
      .select(
        "id, source, name, template_name, sent_at, recipients_count, sent_count, delivered_count, read_count, " +
          "click_count, reply_count, error_count, opt_out_count, order_count, revenue_cents, cost_cents",
      )
      .eq("organization_id", orgId)
      .order("sent_at", { ascending: false })
      .limit(TETO),
  ]);
  const erro = campanhas.error ?? numeros.error ?? importadas.error;
  if (erro) return fail("internal_error", erro.message, 500, { requestId });

  const porId = new Map(
    ((numeros.data ?? []) as unknown as Array<Record<string, unknown>>).map((r) => [r.campaign_id as string, r]),
  );
  const doCrm = (campanhas.data ?? []) as unknown as Array<Record<string, unknown>>;
  const categorias = await categoriasDosModelos(
    supabase,
    orgId,
    doCrm.map((c) => c.meta_template_name as string | null),
  );
  const linhas = [
    ...doCrm.map((c) =>
      linhaDoCrm(c, porId.get(c.id as string), categorias.get(c.meta_template_name as string)),
    ),
    ...((importadas.data ?? []) as unknown as Array<Record<string, unknown>>).map(linhaImportada),
  ];
  return ok(ordenarRelatorio(linhas), { requestId });
}
