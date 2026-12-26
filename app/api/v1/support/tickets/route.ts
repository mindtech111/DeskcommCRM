import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { upsertSupportContact } from "@/lib/support/contacts";
import {
  createTicketSchema,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_SOURCES,
  SUPPORT_TICKET_STATUSES,
  type SupportStatusCounts,
  type SupportTicketPriority,
  type SupportTicketSource,
  type SupportTicketStatus,
} from "@/lib/support/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", {
    requestId,
    resource: "support_tickets",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const statusParam = url.searchParams.get("status")?.trim() || "";
  const priorityParam = url.searchParams.get("priority")?.trim() || "";
  const categoryParam = url.searchParams.get("category")?.trim() || "";
  const inboxIdParam = url.searchParams.get("inbox_id")?.trim() || "";
  const sourceParam = url.searchParams.get("source")?.trim() || "";
  const qParam = url.searchParams.get("q")?.trim() || "";
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 100;

  const supabase = await createClient();

  let query = supabase
    .from("support_tickets")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .order("last_message_at", { ascending: false })
    .limit(limit);

  if (statusParam && statusParam !== "all") {
    if (!(SUPPORT_TICKET_STATUSES as readonly string[]).includes(statusParam)) {
      return fail("validation_failed", "Filtro de status inválido.", 422, { requestId });
    }
    query = query.eq("status", statusParam as SupportTicketStatus);
  }
  if (priorityParam && priorityParam !== "all") {
    if (!(SUPPORT_TICKET_PRIORITIES as readonly string[]).includes(priorityParam)) {
      return fail("validation_failed", "Filtro de prioridade inválido.", 422, { requestId });
    }
    query = query.eq("priority", priorityParam as SupportTicketPriority);
  }
  if (categoryParam && categoryParam !== "all") {
    query = query.eq("category", categoryParam);
  }
  if (inboxIdParam && inboxIdParam !== "all") {
    if (!UUID_RE.test(inboxIdParam)) {
      return fail("validation_failed", "Filtro de inbox inválido.", 422, { requestId });
    }
    query = query.eq("inbox_id", inboxIdParam);
  }
  if (sourceParam && sourceParam !== "all") {
    if (!(SUPPORT_TICKET_SOURCES as readonly string[]).includes(sourceParam)) {
      return fail("validation_failed", "Filtro de origem inválido.", 422, { requestId });
    }
    query = query.eq("source", sourceParam as SupportTicketSource);
  }
  if (qParam) {
    const safeQ = qParam.replace(/[%_,()]/g, " ").trim();
    const numericMatch = safeQ.match(/^#?(\d+)$/);
    if (numericMatch) {
      const num = Number.parseInt(numericMatch[1] ?? "", 10);
      query = query.or(
        `ticket_number.eq.${num},subject.ilike.%${safeQ}%,requester_email.ilike.%${safeQ}%`,
      );
    } else if (safeQ) {
      query = query.or(
        `subject.ilike.%${safeQ}%,requester_email.ilike.%${safeQ}%,requester_name.ilike.%${safeQ}%`,
      );
    }
  }

  const [{ data: tickets, error: ticketsErr }, { data: allStatuses, error: countsErr }] =
    await Promise.all([
      query,
      supabase
        .from("support_tickets")
        .select("status")
        .eq("organization_id", authz.org.orgId),
    ]);

  if (ticketsErr || countsErr) {
    return fail("internal_error", "Falha ao listar tickets de suporte.", 500, { requestId });
  }

  const counts: SupportStatusCounts = {
    open: 0,
    pending: 0,
    waiting_customer: 0,
    resolved: 0,
    closed: 0,
    all: 0,
  };
  for (const row of allStatuses ?? []) {
    const st = row.status as SupportTicketStatus;
    if (st in counts) {
      counts[st] += 1;
    }
    counts.all += 1;
  }

  return ok({ tickets: tickets ?? [], counts }, { status: 200, requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const supportBlocked = await requireSupportWrite();
  if (supportBlocked) return supportBlocked;
  const authz = await requireRole("agent", {
    requestId,
    resource: "support_tickets",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("validation_failed", "Corpo JSON inválido.", 400, { requestId });
  }

  const parsed = createTicketSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", "Dados do ticket inválidos.", 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const data = parsed.data;
  const supabase = await createClient();

  const { data: inbox, error: inboxErr } = await supabase
    .from("support_inboxes")
    .select("id")
    .eq("id", data.inbox_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  if (inboxErr || !inbox) {
    return fail("not_found", "Caixa de entrada não encontrada nesta organização.", 404, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const normalizedEmail = data.requester_email.trim().toLowerCase();
  const contactId = await upsertSupportContact(admin, {
    organizationId: authz.org.orgId,
    email: normalizedEmail,
    name: data.requester_name ?? null,
    source: "manual",
  });

  const nowIso = new Date().toISOString();
  const { data: ticket, error: ticketErr } = await supabase
    .from("support_tickets")
    .insert({
      organization_id: authz.org.orgId,
      inbox_id: data.inbox_id,
      contact_id: contactId,
      subject: data.subject,
      status: "open",
      priority: data.priority,
      category: data.category,
      source: "manual",
      requester_email: normalizedEmail,
      requester_name: data.requester_name?.trim() || null,
      assignee_id: data.assignee_id ?? authz.user.id,
      tags: data.tags,
      last_message_at: nowIso,
    })
    .select("*")
    .single();

  if (ticketErr || !ticket) {
    return fail("internal_error", "Falha ao criar ticket.", 500, { requestId });
  }

  const { data: initialMsg, error: msgErr } = await supabase
    .from("support_ticket_messages")
    .insert({
      organization_id: authz.org.orgId,
      ticket_id: ticket.id,
      direction: "inbound",
      sender_type: "customer",
      sender_name: data.requester_name?.trim() || null,
      sender_email: normalizedEmail,
      author_user_id: authz.user.id,
      subject: data.subject,
      body_text: data.message,
    })
    .select("*")
    .single();

  if (msgErr) {
    return fail("internal_error", "Ticket criado, mas falha ao gravar mensagem inicial.", 500, {
      requestId,
    });
  }

  return ok({ ticket, message: initialMsg }, { status: 201, requestId });
}
