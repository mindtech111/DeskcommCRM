/**
 * GET /api/v1/campaigns/:id/analysis?por=dia|hora — funil com vendas, evolução
 * das leituras e respostas, e o público usado. Só leitura.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { categoriasDosModelos } from "@/lib/campanhas/categoria-do-modelo";
import { FUSO_DO_LIMITE_DIARIO, valoresDoTemplateComoTexto } from "@/lib/campanhas/disparo-oficial";
import { funilDoCrm, linhaDoCrm, segmentacaoDoFiltro, type PontoDaSerie } from "@/lib/campanhas/relatorio";
import { textoDoModelo } from "@/lib/campanhas/texto-do-modelo";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;
  const id = z.string().uuid().safeParse((await ctx.params).id);
  const naoAchou = () =>
    fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
  if (!id.success) return naoAchou();
  const porHora = new URL(req.url).searchParams.get("por") === "hora";

  const supabase = await createClient();
  const [campanha, numeros, serie] = await Promise.all([
    supabase
      .from("campaigns")
      .select("id, name, status, started_at, created_at, meta_template_name, meta_template_language, meta_template_values, channel_session_id, message_body, audience_filter")
      .eq("organization_id", orgId)
      .eq("id", id.data)
      .maybeSingle(),
    supabase.rpc("fn_campaigns_report", { p_org: orgId }).eq("campaign_id", id.data),
    supabase.rpc("fn_campaign_engagement", {
      p_org: orgId,
      p_campaign: id.data,
      p_por_hora: porHora,
      p_tz: FUSO_DO_LIMITE_DIARIO,
    }),
  ]);
  const erro = campanha.error ?? numeros.error ?? serie.error;
  if (erro) return fail("internal_error", erro.message, 500, { requestId });
  if (!campanha.data) return naoAchou();

  const c = campanha.data as unknown as Record<string, unknown>;
  const r = ((numeros.data ?? []) as unknown as Array<Record<string, unknown>>)[0];
  const nomeDoModelo = c.meta_template_name as string | null;
  const categorias = await categoriasDosModelos(supabase, orgId, [nomeDoModelo]);
  const resumo = linhaDoCrm(c, r, categorias.get(nomeDoModelo ?? ""));
  const pontos: PontoDaSerie[] = ((serie.data ?? []) as unknown as Array<Record<string, unknown>>).map((p) => ({
    momento: String(p.momento).slice(0, porHora ? 16 : 10),
    lidas: Number(p.lidas),
    cliques: 0,
    respostas: Number(p.respostas),
    receita_centavos: Number(p.receita_cents),
  }));

  const texto = await textoDoModelo(supabase, {
    organizationId: orgId,
    channelSessionId: c.channel_session_id as string,
    nome: c.meta_template_name as string | null,
    idioma: c.meta_template_language as string | null,
    valores: valoresDoTemplateComoTexto(c.meta_template_values),
  });

  return ok(
    {
      resumo,
      mensagem: texto ?? (c.message_body as string | null) ?? null,
      segmentacao: segmentacaoDoFiltro(c.audience_filter as Record<string, unknown> | null),
      funil: funilDoCrm(resumo, r),
      serie: pontos,
      tem_por_hora: true,
    },
    { requestId },
  );
}
