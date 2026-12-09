/**
 * GET   /api/v1/settings/encerrar-ciclo — o nome da etapa de destino.
 * PATCH /api/v1/settings/encerrar-ciclo — grava (manager+).
 *
 * Mora em `organizations.settings.encerrar_ciclo.etapa`. Vazio volta ao padrão
 * «Follow-up de eventos». O merge não mexe nas outras chaves de settings.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  ETAPA_PADRAO_DO_CICLO,
  etapaDoCicloPersonalizada,
  nomeDaEtapaDoCiclo,
} from "@/lib/leads/encerrar-ciclo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  etapa: z.string().trim().max(80),
});

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "encerrar_ciclo" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const settings = (data as { settings?: unknown } | null)?.settings;
  return ok(
    {
      etapa: nomeDaEtapaDoCiclo(settings),
      padrao: ETAPA_PADRAO_DO_CICLO,
      personalizada: etapaDoCicloPersonalizada(settings),
    },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "encerrar_ciclo" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const corpo = await req.json().catch(() => null);
  const parsed = corpoSchema.safeParse(corpo);
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }

  const admin = createAdminClient();
  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (erroLeitura) return fail("internal_error", erroLeitura.message, 500, { requestId });

  const settings = {
    ...(((atual as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<
      string,
      unknown
    >),
  };
  const nome = parsed.data.etapa;
  if (!nome || nome === ETAPA_PADRAO_DO_CICLO) delete settings.encerrar_ciclo;
  else settings.encerrar_ciclo = { etapa: nome };

  const { error } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "encerrar_ciclo.settings_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { personalizada: Boolean(nome) && nome !== ETAPA_PADRAO_DO_CICLO },
  });

  return ok(
    {
      etapa: nome || ETAPA_PADRAO_DO_CICLO,
      padrao: ETAPA_PADRAO_DO_CICLO,
      personalizada: Boolean(nome) && nome !== ETAPA_PADRAO_DO_CICLO,
    },
    { requestId },
  );
}
