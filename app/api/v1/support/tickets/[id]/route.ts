import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { updateTicketSchema, type SupportInboxSummary } from "@/lib/support/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", {
    requestId,
    resource: "support_tickets",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return fail("validation_failed", "ID de ticket inválido.", 400, { requestId });
  }

  const supabase = await createClient();
  const { data: ticket, error: ticketErr } = await supabase
    .from("support_tickets")
    .select("*")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  if (ticketErr) {
    return fail("internal_error", "Falha ao carregar ticket.", 500, { requestId });
  }
  if (!ticket) {
    return fail("not_found", "Ticket não encontrado.", 404, { requestId });
  }

  const [{ data: messages, error: msgErr }, { data: inboxRow }] = await Promise.all([
    supabase
      .from("support_ticket_messages")
      .select("*")
      .eq("ticket_id", ticket.id)
      .eq("organization_id", authz.org.orgId)
      .order("created_at", { ascending: true }),
    supabase
      .from("support_inboxes")
      .select(
        "id, organization_id, name, slug, intake_token, webhook_secret_encrypted, from_name, from_email, reply_to_email, resend_api_key_encrypted, is_active, last_received_at, created_at, updated_at",
      )
      .eq("id", ticket.inbox_id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle(),
  ]);

  if (msgErr) {
    return fail("internal_error", "Falha ao carregar mensagens do ticket.", 500, { requestId });
  }

  const inbox: SupportInboxSummary | null = inboxRow
    ? {
        id: String(inboxRow.id),
        organization_id: String(inboxRow.organization_id),
        name: String(inboxRow.name),
        slug: String(inboxRow.slug),
        intake_token: String(inboxRow.intake_token),
        from_name: (inboxRow.from_name as string | null) ?? null,
        from_email: (inboxRow.from_email as string | null) ?? null,
        reply_to_email: (inboxRow.reply_to_email as string | null) ?? null,
        is_active: Boolean(inboxRow.is_active),
        has_webhook_secret: Boolean(inboxRow.webhook_secret_encrypted),
        has_resend_api_key: Boolean(inboxRow.resend_api_key_encrypted),
        last_received_at: (inboxRow.last_received_at as string | null) ?? null,
        created_at: String(inboxRow.created_at),
        updated_at: String(inboxRow.updated_at),
      }
    : null;

  return ok({ ticket, messages: messages ?? [], inbox }, { status: 200, requestId });
}

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const supportBlocked = await requireSupportWrite();
  if (supportBlocked) return supportBlocked;
  const authz = await requireRole("agent", {
    requestId,
    resource: "support_tickets",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return fail("validation_failed", "ID de ticket inválido.", 400, { requestId });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("validation_failed", "Corpo JSON inválido.", 400, { requestId });
  }

  const parsed = updateTicketSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos para atualizar o ticket.", 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const data = parsed.data;
  const patch: Record<string, unknown> = {};
  if (data.status !== undefined) {
    patch.status = data.status;
    if (data.status === "resolved" || data.status === "closed") {
      patch.resolved_at = new Date().toISOString();
    } else {
      patch.resolved_at = null;
    }
  }
  if (data.priority !== undefined) patch.priority = data.priority;
  if (data.category !== undefined) patch.category = data.category;
  if (data.assignee_id !== undefined) patch.assignee_id = data.assignee_id;
  if (data.tags !== undefined) patch.tags = data.tags;
  if (data.subject !== undefined) patch.subject = data.subject;

  if (Object.keys(patch).length === 0) {
    return fail("validation_failed", "Nenhum campo informado para atualização.", 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("support_tickets")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select("*")
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Falha ao atualizar ticket.", 500, { requestId });
  }
  if (!updated) {
    return fail("not_found", "Ticket não encontrado.", 404, { requestId });
  }

  return ok({ ticket: updated }, { status: 200, requestId });
}
