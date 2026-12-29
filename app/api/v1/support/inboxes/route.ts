import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import {
  generateIntakeToken,
  generateWebhookSecret,
  slugifyInboxName,
} from "@/lib/support/threading";
import { createInboxSchema, type SupportInboxSummary } from "@/lib/support/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", {
    requestId,
    resource: "support_inboxes",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("support_inboxes")
    .select(
      "id, organization_id, name, slug, intake_token, webhook_secret_encrypted, from_name, from_email, reply_to_email, resend_api_key_encrypted, is_active, last_received_at, created_at, updated_at",
    )
    .eq("organization_id", authz.org.orgId)
    .order("created_at", { ascending: true });

  if (error) {
    return fail("internal_error", "Falha ao listar caixas de entrada.", 500, { requestId });
  }

  return ok(
    { inboxes: (data ?? []).map((row) => toInboxSummary(row as Record<string, unknown>)) }, { status: 200, requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const supportBlocked = await requireSupportWrite();
  if (supportBlocked) return supportBlocked;
  const authz = await requireRole("manager", {
    requestId,
    resource: "support_inboxes",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("validation_failed", "Corpo JSON inválido.", 400, { requestId });
  }

  const parsed = createInboxSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", "Dados da caixa de entrada inválidos.", 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const data = parsed.data;
  const slug = data.slug?.trim() || slugifyInboxName(data.name);
  const intakeToken = generateIntakeToken();
  const admin = createAdminClient();

  let plaintextWebhookSecret: string | null = null;
  let webhookSecretEncrypted: string | null = null;
  if (data.generate_webhook_secret) {
    plaintextWebhookSecret = generateWebhookSecret();
    webhookSecretEncrypted = await encryptWebhookSecret(admin, plaintextWebhookSecret);
    if (!webhookSecretEncrypted) {
      return fail(
        "encryption_unavailable",
        "Chave de criptografia do servidor não configurada para cifrar o webhook secret.",
        422,
        { requestId },
      );
    }
  }

  let resendApiKeyEncrypted: string | null = null;
  if (data.resend_api_key?.trim()) {
    resendApiKeyEncrypted = await encryptWebhookSecret(admin, data.resend_api_key.trim());
    if (!resendApiKeyEncrypted) {
      return fail(
        "encryption_unavailable",
        "Chave de criptografia do servidor não configurada para cifrar a chave do Resend.",
        422,
        { requestId },
      );
    }
  }

  const supabase = await createClient();
  const { data: created, error } = await supabase
    .from("support_inboxes")
    .insert({
      organization_id: authz.org.orgId,
      name: data.name,
      slug,
      intake_token: intakeToken,
      webhook_secret_encrypted: webhookSecretEncrypted,
      from_name: data.from_name?.trim() || null,
      from_email: data.from_email?.trim() || null,
      reply_to_email: data.reply_to_email?.trim() || null,
      resend_api_key_encrypted: resendApiKeyEncrypted,
      is_active: data.is_active,
    })
    .select(
      "id, organization_id, name, slug, intake_token, webhook_secret_encrypted, from_name, from_email, reply_to_email, resend_api_key_encrypted, is_active, last_received_at, created_at, updated_at",
    )
    .single();

  if (error || !created) {
    const isDuplicate = error?.code === "23505";
    return fail(
      isDuplicate ? "conflict" : "internal_error",
      isDuplicate ? "Já existe uma caixa de entrada com este slug." : "Falha ao criar caixa de entrada.",
      isDuplicate ? 409 : 500,
      { requestId },
    );
  }

  return ok(
    {
      inbox: toInboxSummary(created as Record<string, unknown>),
      webhook_secret: plaintextWebhookSecret,
    }, { status: 201, requestId });
}
