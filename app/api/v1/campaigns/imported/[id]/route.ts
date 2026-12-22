/**
 * GET /api/v1/campaigns/imported/:id — a análise de UMA campanha do histórico
 * importado. Só leitura: não existe rota que edite, duplique ou envie esta linha.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { linhaImportada, type FiltroUsado, type PontoDaSerie } from "@/lib/campanhas/relatorio";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const pontos = z.array(
  z.object({
    dia: z.string(),
    lidas: z.number().default(0),
    cliques: z.number().default(0),
    respostas: z.number().default(0),
    receita_cents: z.number().default(0),
  }),
);
const filtros = z.array(z.object({ filtro: z.string(), valor: z.string() }));

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const id = z.string().uuid().safeParse((await ctx.params).id);
  const naoAchou = () =>
    fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
  if (!id.success) return naoAchou();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("imported_campaigns")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id.data)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return naoAchou();

  const c = data as unknown as Record<string, unknown>;
  const resumo = linhaImportada(c);
  const serie: PontoDaSerie[] = (pontos.safeParse(c.daily_series).data ?? [])
    .map((p) => ({
      momento: p.dia,
      lidas: p.lidas,
      cliques: p.cliques,
      respostas: p.respostas,
      receita_centavos: p.receita_cents,
    }))
    .sort((a, b) => a.momento.localeCompare(b.momento));
  const segmentacao: FiltroUsado[] = filtros.safeParse(c.segmentation).data ?? [];

  const semSepararVenda = resumo.pedidos > 0 || resumo.receita_centavos > 0 ? null : 0;

  return ok(
    {
      resumo,
      mensagem: (c.message_body as string | null) ?? null,
      segmentacao,
      // A origem dá a venda da campanha inteira, não por etapa: sem venda, zero
      // em todas é verdade; com venda, as outras etapas ficam sem número.
      funil: [
        {
          etapa: "recebido",
          pessoas: resumo.entregues,
          pedidos: resumo.pedidos,
          receita_centavos: resumo.receita_centavos,
        },
        { etapa: "lido", pessoas: resumo.lidas, pedidos: semSepararVenda, receita_centavos: semSepararVenda },
        { etapa: "engajado", pessoas: resumo.respostas + (resumo.cliques ?? 0), pedidos: semSepararVenda, receita_centavos: semSepararVenda },
      ],
      serie,
      tem_por_hora: false,
      audience_filter: c.audience_filter,
    },
    { requestId },
  );
}
