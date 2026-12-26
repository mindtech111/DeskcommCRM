import { NextResponse, type NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { HEADER_ASSINATURA_DE_ENTRADA } from "@/lib/webhooks/assinatura";
import { verifyInboundSignature } from "@/lib/webhooks/inbound";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { upsertSupportContact } from "@/lib/support/contacts";
import {
  buildInAppFallbackSubject,
  extractEmailAddress,
  extractTicketNumberFromSubject,
  htmlToPlainTextFallback,
  normalizeMessageId,
  parseReferencesHeader,
} from "@/lib/support/threading";
import { emailIntakeSchema, inAppIntakeSchema } from "@/lib/support/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ token: string }>;
}

const RATE_LIMIT_PER_MIN = 60;

interface InboxRow {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  intake_token: string;
  webhook_secret_encrypted: string | null;
  is_active: boolean;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const { token } = await ctx.params;
  const cleanToken = token?.trim();
  if (!cleanToken || cleanToken.length < 16) {
    return NextResponse.json({ error: "Inbox not found." }, { status: 404 });
  }

  const rate = await checkRateLimit(`support_in:${cleanToken}`, RATE_LIMIT_PER_MIN, 60);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rate.window_sec) } },
    );
  }

  const admin = createAdminClient();
  const { data: inbox, error: inboxErr } = await admin
    .from("support_inboxes")
    .select("id, organization_id, name, slug, intake_token, webhook_secret_encrypted, is_active")
    .eq("intake_token", cleanToken)
    .eq("is_active", true)
    .maybeSingle();

  if (inboxErr) {
    logger.error("[support.intake] inbox lookup failed", { error: inboxErr.message });
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
  if (!inbox) {
    return NextResponse.json({ error: "Inbox not found or inactive." }, { status: 404 });
  }

  const typedInbox = inbox as InboxRow;
  const rawBody = await req.text();

  if (typedInbox.webhook_secret_encrypted) {
    const secret = await decryptWebhookSecret(admin, typedInbox.webhook_secret_encrypted);
    if (!secret) {
      logger.error("[support.intake] failed to decrypt webhook secret (fail-closed)", {
        inbox_id: typedInbox.id,
      });
      return NextResponse.json({ error: "Webhook signature verification unavailable." }, { status: 503 });
    }
    const sigHeader = req.headers.get(HEADER_ASSINATURA_DE_ENTRADA);
    if (!verifyInboundSignature(rawBody, sigHeader, secret)) {
      return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
    }
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "JSON body must be an object." }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.source === "email") {
    return handleEmailIntake(admin, typedInbox, body);
  }
  return handleInAppIntake(admin, typedInbox, body);
}

async function handleInAppIntake(
  admin: ReturnType<typeof createAdminClient>,
  inbox: InboxRow,
  body: Record<string, unknown>,
): Promise<Response> {
  const parsed = inAppIntakeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid in-app support payload.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const normalizedEmail = data.email.trim().toLowerCase();
  const requesterName = data.name?.trim() || null;
  const category = data.category?.trim() || "other";
  const subject = data.subject?.trim() || buildInAppFallbackSubject(data.category, data.message);
  const nowIso = new Date().toISOString();

  const knownKeys = new Set([
    "source",
    "email",
    "name",
    "subject",
    "category",
    "message",
    "appVersion",
    "os",
    "arch",
    "diagnostics",
    "priority",
  ]);
  const metadata: Record<string, unknown> = {};
  if (data.appVersion !== undefined) metadata.appVersion = data.appVersion;
  if (data.os !== undefined) metadata.os = data.os;
  if (data.arch !== undefined) metadata.arch = data.arch;
  if (data.diagnostics !== undefined) metadata.diagnostics = data.diagnostics;
  for (const [k, v] of Object.entries(body)) {
    if (!knownKeys.has(k) && v !== undefined) {
      metadata[k] = v;
    }
  }

  const contactId = await upsertSupportContact(admin, {
    organizationId: inbox.organization_id,
    email: normalizedEmail,
    name: requesterName,
    source: "in_app",
  });

  const { data: ticket, error: ticketErr } = await admin
    .from("support_tickets")
    .insert({
      organization_id: inbox.organization_id,
      inbox_id: inbox.id,
      contact_id: contactId,
      subject,
      status: "open",
      priority: data.priority ?? "normal",
      category,
      source: "in_app",
      requester_email: normalizedEmail,
      requester_name: requesterName,
      metadata,
      last_message_at: nowIso,
    })
    .select("id, ticket_number, status")
    .single();

  if (ticketErr || !ticket) {
    logger.error("[support.intake.in_app] ticket insert failed", { error: ticketErr?.message });
    return NextResponse.json({ error: "Failed to create support ticket." }, { status: 500 });
  }

  const { data: msg, error: msgErr } = await admin
    .from("support_ticket_messages")
    .insert({
      organization_id: inbox.organization_id,
      ticket_id: ticket.id,
      direction: "inbound",
      sender_type: "customer",
      sender_name: requesterName,
      sender_email: normalizedEmail,
      subject,
      body_text: data.message,
      metadata,
    })
    .select("id")
    .single();

  if (msgErr || !msg) {
    logger.error("[support.intake.in_app] message insert failed", { error: msgErr?.message });
    return NextResponse.json({ error: "Failed to record support message." }, { status: 500 });
  }

  await admin
    .from("support_inboxes")
    .update({ last_received_at: nowIso })
    .eq("id", inbox.id)
    .eq("organization_id", inbox.organization_id);

  return NextResponse.json(
    {
      ticket_id: ticket.id,
      ticket_number: ticket.ticket_number,
      message_id: msg.id,
      status: ticket.status,
      threaded: false,
    },
    { status: 201 },
  );
}

async function handleEmailIntake(
  admin: ReturnType<typeof createAdminClient>,
  inbox: InboxRow,
  body: Record<string, unknown>,
): Promise<Response> {
  const parsed = emailIntakeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid email support payload.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const parsedFrom = extractEmailAddress(data.from);
  if (!parsedFrom.email || !parsedFrom.email.includes("@")) {
    return NextResponse.json({ error: "Invalid 'from' email address." }, { status: 400 });
  }

  const requesterEmail = parsedFrom.email;
  const requesterName = data.fromName?.trim() || parsedFrom.name || null;
  const emailMessageId = normalizeMessageId(data.messageId);
  const inReplyTo = normalizeMessageId(data.inReplyTo);
  const referencesList = parseReferencesHeader(data.references);
  const referencesHeader = referencesList.length > 0 ? referencesList.join(" ") : null;
  const nowIso = new Date().toISOString();

  // 1. Idempotent dedupe by (organization_id, email_message_id)
  if (emailMessageId) {
    const { data: existingMsg } = await admin
      .from("support_ticket_messages")
      .select("id, ticket_id")
      .eq("organization_id", inbox.organization_id)
      .eq("email_message_id", emailMessageId)
      .maybeSingle();

    if (existingMsg) {
      const { data: existingTicket } = await admin
        .from("support_tickets")
        .select("id, ticket_number, status")
        .eq("id", existingMsg.ticket_id)
        .eq("organization_id", inbox.organization_id)
        .maybeSingle();

      if (existingTicket) {
        return NextResponse.json(
          {
            ticket_id: existingTicket.id,
            ticket_number: existingTicket.ticket_number,
            message_id: existingMsg.id,
            status: existingTicket.status,
            threaded: true,
          },
          { status: 200 },
        );
      }
    }
  }

  // 2. Threading lookup scoped to (organization_id, inbox_id)
  let matchedTicket: { id: string; ticket_number: number; status: string } | null = null;

  const threadCandidateIds = Array.from(
    new Set([inReplyTo, ...referencesList].filter((v): v is string => Boolean(v))),
  );

  if (threadCandidateIds.length > 0) {
    const { data: priorMsgs } = await admin
      .from("support_ticket_messages")
      .select("ticket_id")
      .eq("organization_id", inbox.organization_id)
      .in("email_message_id", threadCandidateIds)
      .order("created_at", { ascending: false })
      .limit(5);

    if (priorMsgs && priorMsgs.length > 0) {
      const candidateTicketIds = Array.from(new Set(priorMsgs.map((m) => m.ticket_id as string)));
      const { data: candidateTicket } = await admin
        .from("support_tickets")
        .select("id, ticket_number, status")
        .eq("organization_id", inbox.organization_id)
        .eq("inbox_id", inbox.id)
        .in("id", candidateTicketIds)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (candidateTicket) {
        matchedTicket = candidateTicket as { id: string; ticket_number: number; status: string };
      }
    }
  }

  if (!matchedTicket) {
    const subjectTicketNum = extractTicketNumberFromSubject(data.subject);
    if (subjectTicketNum !== null) {
      const { data: byNumber } = await admin
        .from("support_tickets")
        .select("id, ticket_number, status")
        .eq("organization_id", inbox.organization_id)
        .eq("inbox_id", inbox.id)
        .eq("ticket_number", subjectTicketNum)
        .maybeSingle();

      if (byNumber) {
        matchedTicket = byNumber as { id: string; ticket_number: number; status: string };
      }
    }
  }

  const bodyText =
    data.text?.trim() || (data.html ? htmlToPlainTextFallback(data.html) : "") || "(Mensagem sem texto)";
  const bodyHtml = data.html?.trim() || null;
  const subject = data.subject?.trim() || "(Sem assunto)";

  if (matchedTicket) {
    const { data: appendedMsg, error: msgErr } = await admin
      .from("support_ticket_messages")
      .insert({
        organization_id: inbox.organization_id,
        ticket_id: matchedTicket.id,
        direction: "inbound",
        sender_type: "customer",
        sender_name: requesterName,
        sender_email: requesterEmail,
        subject,
        body_text: bodyText,
        body_html: bodyHtml,
        email_message_id: emailMessageId,
        in_reply_to: inReplyTo,
        references_header: referencesHeader,
        metadata: data.to ? { to: data.to } : {},
      })
      .select("id")
      .single();

    if (msgErr || !appendedMsg) {
      logger.error("[support.intake.email] threaded message insert failed", { error: msgErr?.message });
      return NextResponse.json({ error: "Failed to append reply to ticket." }, { status: 500 });
    }

    const shouldReopen =
      matchedTicket.status === "waiting_customer" || matchedTicket.status === "resolved";
    const nextStatus = shouldReopen ? "open" : matchedTicket.status;

    const ticketUpdate: Record<string, unknown> = {
      last_message_at: nowIso,
      status: nextStatus,
    };
    if (shouldReopen) {
      ticketUpdate.resolved_at = null;
    }

    await admin
      .from("support_tickets")
      .update(ticketUpdate)
      .eq("id", matchedTicket.id)
      .eq("organization_id", inbox.organization_id);

    await admin
      .from("support_inboxes")
      .update({ last_received_at: nowIso })
      .eq("id", inbox.id)
      .eq("organization_id", inbox.organization_id);

    return NextResponse.json(
      {
        ticket_id: matchedTicket.id,
        ticket_number: matchedTicket.ticket_number,
        message_id: appendedMsg.id,
        status: nextStatus,
        threaded: true,
      },
      { status: 200 },
    );
  }

  // 3. No thread match -> create new ticket
  const contactId = await upsertSupportContact(admin, {
    organizationId: inbox.organization_id,
    email: requesterEmail,
    name: requesterName,
    source: "email",
  });

  const { data: newTicket, error: ticketErr } = await admin
    .from("support_tickets")
    .insert({
      organization_id: inbox.organization_id,
      inbox_id: inbox.id,
      contact_id: contactId,
      subject,
      status: "open",
      priority: "normal",
      category: "other",
      source: "email",
      requester_email: requesterEmail,
      requester_name: requesterName,
      metadata: data.to ? { to: data.to } : {},
      last_message_at: nowIso,
    })
    .select("id, ticket_number, status")
    .single();

  if (ticketErr || !newTicket) {
    logger.error("[support.intake.email] ticket insert failed", { error: ticketErr?.message });
    return NextResponse.json({ error: "Failed to create support ticket." }, { status: 500 });
  }

  const { data: initialMsg, error: msgErr } = await admin
    .from("support_ticket_messages")
    .insert({
      organization_id: inbox.organization_id,
      ticket_id: newTicket.id,
      direction: "inbound",
      sender_type: "customer",
      sender_name: requesterName,
      sender_email: requesterEmail,
      subject,
      body_text: bodyText,
      body_html: bodyHtml,
      email_message_id: emailMessageId,
      in_reply_to: inReplyTo,
      references_header: referencesHeader,
      metadata: data.to ? { to: data.to } : {},
    })
    .select("id")
    .single();

  if (msgErr || !initialMsg) {
    logger.error("[support.intake.email] initial message insert failed", { error: msgErr?.message });
    return NextResponse.json({ error: "Failed to record support email." }, { status: 500 });
  }

  await admin
    .from("support_inboxes")
    .update({ last_received_at: nowIso })
    .eq("id", inbox.id)
    .eq("organization_id", inbox.organization_id);

  return NextResponse.json(
    {
      ticket_id: newTicket.id,
      ticket_number: newTicket.ticket_number,
      message_id: initialMsg.id,
      status: newTicket.status,
      threaded: false,
    },
    { status: 201 },
  );
}
