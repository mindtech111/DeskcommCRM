import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { sendSupportReplyEmail } from "@/lib/support/resend";
import {
  buildReplySubject,
  generateOutboundMessageId,
  normalizeMessageId,
} from "@/lib/support/threading";
import { createTicketMessageSchema } from "@/lib/support/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const supportBlocked = await requireSupportWrite();
  if (supportBlocked) return supportBlocked;
  const authz = await requireRole("agent", {
    requestId,
    resource: "support_ticket_messages",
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

  const parsed = createTicketMessageSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", "Dados da mensagem inválidos.", 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const data = parsed.data;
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

  const agentName = authz.user.full_name || authz.user.email || "Atendente";
  const agentEmail = authz.user.email || null;
  const nowIso = new Date().toISOString();

  // Internal note — no external email sent
  if (data.direction === "internal_note") {
    const { data: noteMsg, error: noteErr } = await supabase
      .from("support_ticket_messages")
      .insert({
        organization_id: authz.org.orgId,
        ticket_id: ticket.id,
        direction: "internal_note",
        sender_type: "agent",
        sender_name: agentName,
        sender_email: agentEmail,
        author_user_id: authz.user.id,
        body_text: data.body_text,
      })
      .select("*")
      .single();

    if (noteErr || !noteMsg) {
      return fail("internal_error", "Falha ao salvar nota interna.", 500, { requestId });
    }

    return ok({ message: noteMsg, ticket }, { status: 201, requestId });
  }

  // Outbound email reply via Resend
  const { data: inbox, error: inboxErr } = await supabase
    .from("support_inboxes")
    .select("id, name, from_name, from_email, reply_to_email, resend_api_key_encrypted")
    .eq("id", ticket.inbox_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  if (inboxErr || !inbox) {
    return fail("not_found", "Caixa de entrada do ticket não encontrada.", 404, { requestId });
  }

  const fromEmail = (inbox.from_email as string | null)?.trim();
  if (!fromEmail) {
    return fail(
      "inbox_not_configured",
      "Configure o e-mail remetente (from_email) na caixa de entrada antes de responder por e-mail.",
      422,
      { requestId },
    );
  }

  let resendApiKey: string | null = null;
  if (inbox.resend_api_key_encrypted) {
    const admin = createAdminClient();
    resendApiKey = await decryptWebhookSecret(admin, String(inbox.resend_api_key_encrypted));
  }
  if (!resendApiKey) {
    resendApiKey = (await valorDaInstalacao("RESEND_API_KEY")).valor?.trim() || null;
  }
  if (!resendApiKey) {
    return fail(
      "resend_not_configured",
      "Configure a API Key do Resend nesta caixa de entrada (ou RESEND_API_KEY no servidor) antes de enviar e-mails.",
      422,
      { requestId },
    );
  }

  // Collect prior Message-IDs for RFC 5322 In-Reply-To / References threading
  const { data: priorMessages } = await supabase
    .from("support_ticket_messages")
    .select("email_message_id")
    .eq("ticket_id", ticket.id)
    .eq("organization_id", authz.org.orgId)
    .not("email_message_id", "is", null)
    .order("created_at", { ascending: true });

  const priorMessageIds = (priorMessages ?? [])
    .map((m) => normalizeMessageId(m.email_message_id as string | null))
    .filter((v): v is string => Boolean(v));

  const inReplyTo = priorMessageIds.length > 0 ? priorMessageIds[priorMessageIds.length - 1] : null;
  const references = priorMessageIds.length > 0 ? priorMessageIds : undefined;
  const outboundMessageId = generateOutboundMessageId(String(ticket.id), fromEmail);
  const replySubject = buildReplySubject(
    data.subject?.trim() || String(ticket.subject),
    Number(ticket.ticket_number),
  );

  let resendResult: { id: string };
  try {
    resendResult = await sendSupportReplyEmail({
      apiKey: resendApiKey,
      fromEmail,
      fromName: (inbox.from_name as string | null) || (inbox.name as string | null),
      replyToEmail: (inbox.reply_to_email as string | null) || fromEmail,
      toEmail: String(ticket.requester_email),
      subject: replySubject,
      bodyText: data.body_text,
      bodyHtml: data.body_html ?? null,
      messageId: outboundMessageId,
      inReplyTo,
      references,
    });
  } catch (err) {
    logger.error("[support.reply] Resend send failed", {
      ticket_id: ticket.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail(
      "email_delivery_failed",
      err instanceof Error ? err.message : "Falha ao enviar e-mail via Resend.",
      502,
      { requestId },
    );
  }

  const { data: outboundMsg, error: msgErr } = await supabase
    .from("support_ticket_messages")
    .insert({
      organization_id: authz.org.orgId,
      ticket_id: ticket.id,
      direction: "outbound",
      sender_type: "agent",
      sender_name: (inbox.from_name as string | null) || agentName,
      sender_email: fromEmail,
      author_user_id: authz.user.id,
      subject: replySubject,
      body_text: data.body_text,
      body_html: data.body_html ?? null,
      email_message_id: outboundMessageId,
      in_reply_to: inReplyTo,
      references_header: references ? references.join(" ") : null,
      resend_email_id: resendResult.id,
      delivery_status: "sent",
    })
    .select("*")
    .single();

  if (msgErr || !outboundMsg) {
    return fail(
      "internal_error",
      "E-mail enviado via Resend, mas falha ao gravar mensagem no histórico do ticket.",
      500,
      { requestId },
    );
  }

  const ticketPatch: Record<string, unknown> = {
    last_message_at: nowIso,
  };
  if (!ticket.first_response_at) {
    ticketPatch.first_response_at = nowIso;
  }
  if (
    data.set_waiting_customer !== false &&
    ticket.status !== "resolved" &&
    ticket.status !== "closed"
  ) {
    ticketPatch.status = "waiting_customer";
  }

  const { data: updatedTicket } = await supabase
    .from("support_tickets")
    .update(ticketPatch)
    .eq("id", ticket.id)
    .eq("organization_id", authz.org.orgId)
    .select("*")
    .maybeSingle();

  return ok({ message: outboundMsg, ticket: updatedTicket ?? ticket }, { status: 201, requestId });
}
