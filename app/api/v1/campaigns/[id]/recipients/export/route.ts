/**
 * GET /api/v1/campaigns/:id/recipients/export?tipo=erros|bloqueados — CSV.
 *
 * O "Exportar" das abas "Erros de envio" e "Clientes bloqueados" da Revi: a
 * equipe baixa a lista para limpar a base (número inválido, quem pediu para
 * parar) fora da tela. Diferente da lista da tela, o telefone VAI no arquivo —
 * sem ele a limpeza não acontece. Por isso exige gerente, como a lista.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { linhasDoCsv, type TipoDoCsv } from "@/lib/campanhas/exportacao";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const PAGINA = 1000;
/** Teto de segurança: uma campanha tem no máximo 5.000 destinatários. */
const MAXIMO = 20_000;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const tipoBruto = new URL(req.url).searchParams.get("tipo");
  if (tipoBruto !== "erros" && tipoBruto !== "bloqueados") {
    return fail("validation_failed", t("Tipo de exportação inválido."), 422, { requestId });
  }
  const tipo: TipoDoCsv = tipoBruto;

  const supabase = await createClient();
  const { data: campanha } = await supabase
    .from("campaigns")
    .select("id, name, meta_template_name")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!campanha) return fail("not_found", t("Campanha não encontrada."), 404, { requestId });

  const linhas: Array<Record<string, unknown>> = [];
  let ultimoId: string | null = null;
  for (;;) {
    let q = supabase
      .from("campaign_recipients")
      .select(
        "id, status, eligibility_status, exclusion_reason, recipient_address, last_error_code, " +
          "last_error_detail, last_attempt_at, sent_at, opted_out_at, created_at, contacts(name, display_name, phone_number, email)",
      )
      .eq("organization_id", authz.org.orgId)
      .eq("campaign_id", id)
      .order("id", { ascending: true })
      .limit(PAGINA);
    q =
      tipo === "erros"
        ? q.eq("status", "failed")
        : q.or("status.eq.opted_out,status.eq.skipped,eligibility_status.eq.excluded");
    if (ultimoId) q = q.gt("id", ultimoId);
    const { data, error } = await q;
    if (error) return fail("internal_error", error.message, 500, { requestId });
    const lote = (data ?? []) as unknown as Array<Record<string, unknown>>;
    if (lote.length === 0) break;
    linhas.push(...lote);
    ultimoId = lote[lote.length - 1]!.id as string;
    if (lote.length < PAGINA || linhas.length >= MAXIMO) break;
  }

  const c = campanha as { name: string; meta_template_name: string | null };
  const csv = linhasDoCsv(tipo, linhas, {
    modelo: c.meta_template_name ?? c.name,
    traduzir: t,
    tagDeIdioma: tagDeIdioma(authz.user.idioma),
  });
  const nome = `campanha-${id.slice(0, 8)}-${tipo}.csv`;
  // BOM: o Excel em português abre UTF-8 sem acento quebrado.
  return new Response("\uFEFF" + csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nome}"`,
      "cache-control": "no-store",
      "x-request-id": requestId,
    },
  });
}
