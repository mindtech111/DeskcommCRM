/**
 * POST marca o contato como número interno da clínica.
 * DELETE desmarca.
 *
 * A lista em Configurações cobre o telefone mesmo sem esta marca. As duas
 * portas respondem à mesma pergunta (`contatoEInterno` / `fn_contato_e_interno`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Context): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  return trocar(req, ctx, true);
}

export async function DELETE(req: NextRequest, ctx: Context): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  return trocar(req, ctx, false);
}

async function trocar(_req: NextRequest, ctx: Context, ligar: boolean): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("admin", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Contato inválido."), 422, { requestId });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("contacts")
    .update({ is_internal: ligar })
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select("id, is_internal")
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", t("Contato não encontrado."), 404, { requestId });

  void audit({
    action: ligar ? "contact.marked_internal" : "contact.unmarked_internal",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "contact",
    resourceId: id,
    requestId,
    metadata: { is_internal: ligar },
  });

  return ok({ id: data.id, is_internal: data.is_internal }, { requestId });
}
