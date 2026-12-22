/**
 * POST /api/v1/leads/[id]/task-plan — aplica um plano de tarefas a ESTE negócio.
 *
 * A outra porta de `aplicarPlanoDeTarefas`: a automação aplica sozinha quando o
 * negócio entra numa etapa; aqui é a pessoa que decide que este lead merece a
 * sequência. A regra (ordem, prazo, responsável, marca) é a mesma, no módulo.
 *
 * O negócio é lido com o cliente do usuário, para a RLS dizer se ele o enxerga.
 * Só então a escrita sai pelo admin, como na automação.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { aplicarPlanoDeTarefas, type CodigoDaAplicacao } from "@/lib/tarefas/plano";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ plano_id: z.string().trim().min(1).max(64) });

const RECUSA: Record<Exclude<CodigoDaAplicacao, "falha">, string> = {
  plano_nao_encontrado: "Esse plano de tarefas não existe mais.",
  sem_alvo: "Lead não encontrado.",
  sem_dono: "Defina um responsável para o negócio antes de aplicar o plano.",
  titulo_vazio: "Uma tarefa do plano ficou sem título. Revise o plano em Tarefas › Planos.",
  contato_interno: "Este contato é da própria empresa e não recebe tarefas de plano.",
};

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;
  const authz = await requireRole("agent", { requestId, resource: "crm_tasks" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success || !z.string().uuid().safeParse(leadId).success) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }

  const supabase = await createClient();
  const { data: lead, error } = await supabase
    .from("crm_leads")
    .select("id")
    .eq("id", leadId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Lead não encontrado."), 404, { requestId });

  const resultado = await aplicarPlanoDeTarefas(createAdminClient(), {
    organizationId: authz.org.orgId,
    leadId,
    planoId: corpo.data.plano_id,
    origem: "tela:lead",
    porUsuario: authz.user.id,
    requestId,
  });
  if (!resultado.ok) {
    if (resultado.codigo === "falha") {
      return fail("internal_error", resultado.erro ?? "falha", 500, { requestId });
    }
    return fail("validation_failed", t(RECUSA[resultado.codigo]), 422, { requestId });
  }
  return ok(
    { ja_aplicado: resultado.ja_aplicado, tarefas: resultado.tarefa_ids.length },
    { requestId },
  );
}
