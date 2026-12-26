import { z } from "zod";

export const SUPPORT_TICKET_STATUSES = [
  "open",
  "pending",
  "waiting_customer",
  "resolved",
  "closed",
] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

export const SUPPORT_TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type SupportTicketPriority = (typeof SUPPORT_TICKET_PRIORITIES)[number];

export const SUPPORT_TICKET_SOURCES = ["in_app", "email", "manual"] as const;
export type SupportTicketSource = (typeof SUPPORT_TICKET_SOURCES)[number];

export const SUPPORT_MESSAGE_DIRECTIONS = ["inbound", "outbound", "internal_note"] as const;
export type SupportMessageDirection = (typeof SUPPORT_MESSAGE_DIRECTIONS)[number];

export const SUPPORT_SENDER_TYPES = ["customer", "agent", "system"] as const;
export type SupportSenderType = (typeof SUPPORT_SENDER_TYPES)[number];

export const STATUS_LABELS_PT: Record<SupportTicketStatus, string> = {
  open: "Aberto",
  pending: "Pendente",
  waiting_customer: "Aguardando cliente",
  resolved: "Resolvido",
  closed: "Fechado",
};

export const PRIORITY_LABELS_PT: Record<SupportTicketPriority, string> = {
  low: "Baixa",
  normal: "Normal",
  high: "Alta",
  urgent: "Urgente",
};

export const SOURCE_LABELS_PT: Record<SupportTicketSource, string> = {
  in_app: "In-app",
  email: "E-mail",
  manual: "Manual",
};

export interface SupportInboxSummary {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  intake_token: string;
  from_name: string | null;
  from_email: string | null;
  reply_to_email: string | null;
  is_active: boolean;
  has_webhook_secret: boolean;
  has_resend_api_key: boolean;
  last_received_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportTicket {
  id: string;
  organization_id: string;
  inbox_id: string;
  ticket_number: number;
  contact_id: string | null;
  subject: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  category: string;
  source: SupportTicketSource;
  requester_email: string;
  requester_name: string | null;
  assignee_id: string | null;
  metadata: Record<string, unknown>;
  tags: string[];
  last_message_at: string;
  first_response_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportTicketMessage {
  id: string;
  organization_id: string;
  ticket_id: string;
  direction: SupportMessageDirection;
  sender_type: SupportSenderType;
  sender_name: string | null;
  sender_email: string | null;
  author_user_id: string | null;
  subject: string | null;
  body_text: string;
  body_html: string | null;
  email_message_id: string | null;
  in_reply_to: string | null;
  references_header: string | null;
  resend_email_id: string | null;
  delivery_status: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SupportStatusCounts {
  open: number;
  pending: number;
  waiting_customer: number;
  resolved: number;
  closed: number;
  all: number;
}

export const createInboxSchema = z.object({
  name: z.string().trim().min(1, "Nome é obrigatório.").max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Slug deve conter apenas letras minúsculas, números e hífen.")
    .optional(),
  from_name: z.string().trim().max(120).nullable().optional(),
  from_email: z.string().trim().email("E-mail remetente inválido.").nullable().optional().or(z.literal("")),
  reply_to_email: z.string().trim().email("E-mail Reply-To inválido.").nullable().optional().or(z.literal("")),
  resend_api_key: z.string().trim().min(8).max(500).nullable().optional().or(z.literal("")),
  generate_webhook_secret: z.boolean().optional().default(true),
  is_active: z.boolean().optional().default(true),
});

export const updateInboxSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  from_name: z.string().trim().max(120).nullable().optional(),
  from_email: z.string().trim().email("E-mail remetente inválido.").nullable().optional().or(z.literal("")),
  reply_to_email: z.string().trim().email("E-mail Reply-To inválido.").nullable().optional().or(z.literal("")),
  resend_api_key: z.string().trim().max(500).nullable().optional(),
  clear_resend_api_key: z.boolean().optional(),
  rotate_webhook_secret: z.boolean().optional(),
  clear_webhook_secret: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

export const createTicketSchema = z.object({
  inbox_id: z.string().uuid("Caixa de entrada inválida."),
  subject: z.string().trim().min(1, "Assunto é obrigatório.").max(250),
  requester_email: z.string().trim().email("E-mail do solicitante inválido."),
  requester_name: z.string().trim().max(160).nullable().optional(),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).optional().default("normal"),
  category: z.string().trim().min(1).max(64).optional().default("other"),
  message: z.string().trim().min(1, "Mensagem inicial é obrigatória.").max(20000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  assignee_id: z.string().uuid().nullable().optional(),
});

export const updateTicketSchema = z.object({
  status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).optional(),
  category: z.string().trim().min(1).max(64).optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  subject: z.string().trim().min(1).max(250).optional(),
});

export const createTicketMessageSchema = z.object({
  direction: z.enum(["outbound", "internal_note"]),
  body_text: z.string().trim().min(1, "Mensagem não pode estar vazia.").max(30000),
  body_html: z.string().max(100000).nullable().optional(),
  subject: z.string().trim().max(250).nullable().optional(),
  set_waiting_customer: z.boolean().optional().default(true),
});

export const inAppIntakeSchema = z.object({
  source: z.literal("in_app").optional(),
  email: z.string().trim().email("E-mail inválido."),
  name: z.string().trim().max(160).optional(),
  subject: z.string().trim().max(250).optional(),
  category: z.string().trim().max(64).optional(),
  message: z.string().trim().min(1, "Campo 'message' é obrigatório.").max(30000),
  appVersion: z.string().trim().max(80).optional(),
  os: z.string().trim().max(80).optional(),
  arch: z.string().trim().max(40).optional(),
  diagnostics: z.unknown().optional(),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).optional(),
}).passthrough();

export const emailIntakeSchema = z.object({
  source: z.literal("email"),
  from: z.string().trim().min(3, "Campo 'from' é obrigatório.").max(320),
  fromName: z.string().trim().max(160).optional(),
  to: z.string().trim().max(320).optional(),
  subject: z.string().trim().max(500).optional(),
  text: z.string().max(200000).optional(),
  html: z.string().max(500000).optional(),
  messageId: z.string().trim().max(500).optional(),
  inReplyTo: z.string().trim().max(500).optional(),
  references: z.union([z.string().max(4000), z.array(z.string().max(500))]).optional(),
}).passthrough();
