import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { generateWebhookSecret } from "@/lib/support/threading";
import { updateInboxSchema, type SupportInboxSummary } from "@/lib/support/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toInboxSummary(row: Record<string, unknown>): SupportInboxSummary {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name),
    slug: String(row.slug),
    intake_token: String(row.intake_token),
    from_name: (row.from_name as string | null) ?? null,
    from_email: (row.from_email as string | null) ?? null,
    reply_to_email: (row.reply_to_email as string | null) ?? null,
    is_active: Boolean(row.is_active),
    has_webhook_secret: Boolean(row.webhook_secret_encrypted),
    has_resend_api_key: Boolean(row.resend_api_key_encrypted),
    last_received_at: (row.last_received_at as string | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const supportBlocked = await requireSupportWrite();
  if (supportBlocked) return supportBlocked;
  const authz = await requireRole("manager", {
    requestId,
    resource: "support_inboxes",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return fail("validation_failed", "ID de caixa de entrada inválido.", 400, { requestId });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("validation_failed", "Corpo JSON inválido.", 400, { requestId });
  }

  const parsed = updateInboxSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos para atualizar a caixa de entrada.", 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const data = parsed.data;
  const patch: Record<string, unknown> = {};
  if (data.name !== undefined) patch.name = data.name;
  if (data.from_name !== undefined) patch.from_name = data.from_name?.trim() || null;
  if (data.from_email !== undefined) patch.from_email = data.from_email?.trim() || null;
  if (data.reply_to_email !== undefined) patch.reply_to_email = data.reply_to_email?.trim() || null;
  if (data.is_active !== undefined) patch.is_active = data.is_active;

  const admin = createAdminClient();
  let rotatedWebhookSecret: string | null = null;

  if (data.rotate_webhook_secret) {
    rotatedWebhookSecret = generateWebhookSecret();
    const enc = await encryptWebhookSecret(admin, rotatedWebhookSecret);
    if (!enc) {
      return fail(
        "encryption_unavailable",
        "Chave de criptografia do servidor não configurada para rotacionar o segredo.",
        422,
        { requestId },
      );
    }
    patch.webhook_secret_encrypted = enc;
  } else if (data.clear_webhook_secret) {
    patch.webhook_secret_encrypted = null;
  }

  if (data.clear_resend_api_key) {
    patch.resend_api_key_encrypted = null;
  } else if (data.resend_api_key?.trim()) {
    const enc = await encryptWebhookSecret(admin, data.resend_api_key.trim());
    if (!enc) {
      return fail(
        "encryption_unavailable",
        "Chave de criptografia do servidor não configurada para salvar a chave do Resend.",
        422,
        { requestId },
      );
    }
    patch.resend_api_key_encrypted = enc;
  }

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("support_inboxes")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select(
      "id, organization_id, name, slug, intake_token, webhook_secret_encrypted, from_name, from_email, reply_to_email, resend_api_key_encrypted, is_active, last_received_at, created_at, updated_at",
    )
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Falha ao atualizar caixa de entrada.", 500, { requestId });
  }
  if (!updated) {
    return fail("not_found", "Caixa de entrada não encontrada.", 404, { requestId });
  }

  return ok(
    {
      inbox: toInboxSummary(updated as Record<string, unknown>),
      webhook_secret: rotatedWebhookSecret,
    }, { status: 200, requestId });
}
