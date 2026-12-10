/**
 * GET/PUT /api/v1/settings/numeros-internos
 *
 * Lista de telefones da própria clínica, em `organizations.settings.numeros_internos`.
 * O admin preenche. A migration não semeia número nenhum.
 *
 * Negócio cujo contato está nesta lista (ou com `contacts.is_internal`) sai do
 * painel, do funil, do e-mail diário e da cadência.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { normalizarNumerosInternos, numerosInternosDe } from "@/lib/contatos/interno";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  numeros: z.array(z.string().max(40)).max(50),
});

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "numeros_internos" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ numeros: numerosInternosDe(data?.settings) }, { requestId });
}

export async function PUT(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "numeros_internos" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const corpo = await req.json().catch(() => null);
  const lido = corpoSchema.safeParse(corpo);
  if (!lido.success) {
    return fail("validation_failed", t("Informe os telefones da clínica, um por linha."), 422, {
      requestId,
    });
  }
  const normalizado = normalizarNumerosInternos(lido.data.numeros);
  if (!normalizado.ok) {
    return fail("validation_failed", t("Há um telefone que não consegui ler. Use DDD e número."), 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (erroLeitura) return fail("internal_error", erroLeitura.message, 500, { requestId });

  const settings =
    atual?.settings && typeof atual.settings === "object" && !Array.isArray(atual.settings)
      ? (atual.settings as Record<string, unknown>)
      : {};
  const { error } = await admin
    .from("organizations")
    .update({ settings: { ...settings, numeros_internos: normalizado.numeros } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "settings.numeros_internos_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { quantidade: normalizado.numeros.length },
  });

  return ok({ numeros: normalizado.numeros }, { requestId });
}
