/**
 * GET /api/v1/campaigns/qualidade — a "Qualidade do nº" do painel de campanhas.
 *
 * Classificação de qualidade e nível de limite de cada número oficial: é o
 * sinal que diz se dá para disparar hoje. Só leitura.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { qualidadeDosNumerosOficiais } from "@/lib/channels/qualidade-dos-numeros";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  try {
    return ok(await qualidadeDosNumerosOficiais(createAdminClient(), authz.org.orgId), { requestId });
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : String(err), 500, { requestId });
  }
}
