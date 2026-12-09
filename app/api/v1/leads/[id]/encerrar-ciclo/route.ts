import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/leads/[id]/encerrar-ciclo
 *
 * Cancela as tarefas pendentes da cadência (status Cancelada, sem apagar) e
 * move o negócio para a etapa de follow-up de eventos do mesmo funil. A etapa
 * é o nome em `organizations.settings.encerrar_ciclo.etapa`, ou
 * «Follow-up de eventos» quando a organização não escolheu outro.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { encerrarCiclo } from "@/lib/leads/encerrar-ciclo";
import { encerrarCicloSchema } from "@/lib/schemas/leads";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const corpo = await req.json().catch(() => null);
  const lido = encerrarCicloSchema.safeParse(corpo);
  if (!lido.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }

  // O client de sessão é quem decide se ESTE usuário vê o negócio. O de
  // serviço, abaixo, só age no id que passou por aqui e na organização da sessão.
  const sessao = await createClient();
  const visivel = await sessao.from("crm_leads").select("id").eq("id", leadId).maybeSingle();
  if (visivel.error) return fail("internal_error", visivel.error.message, 500, { requestId });
  if (!visivel.data) return fail("not_found", t("Lead não encontrado."), 404, { requestId });

  const resultado = await encerrarCiclo(createAdminClient(), {
    organizationId: authz.org.orgId,
    leadId,
    expectedUpdatedAt: lido.data.expected_updated_at,
    actorUserId: authz.user.id,
    idioma: authz.user.idioma,
    requestId,
  });
  if (!resultado.ok) {
    return fail(resultado.codigo, t(resultado.mensagem), resultado.status, {
      requestId,
      ...(resultado.details ? { details: resultado.details } : {}),
    });
  }
  return ok(resultado.lead, { requestId });
}
