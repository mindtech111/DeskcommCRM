import { randomBytes, randomUUID } from "node:crypto";

/** Normalizes an email address (handles "Name <user@domain.com>" as well). */
export function extractEmailAddress(raw: string): { email: string; name: string | null } {
  const trimmed = raw.trim();
  const angleMatch = trimmed.match(/^(?:"?([^"<]*?)"?s*)?<([^<>s]+@[^<>s]+)>$/);
  if (angleMatch) {
    const parsedName = angleMatch[1]?.trim() || null;
    const parsedEmail = (angleMatch[2] ?? "").trim().toLowerCase();
    return { email: parsedEmail, name: parsedName };
  }
  return { email: trimmed.toLowerCase(), name: null };
}

export function normalizeEmail(email: string): string {
  return extractEmailAddress(email).email;
}

/** Normalizes an RFC 5322 Message-ID so angle brackets and whitespace are consistent. */
export function normalizeMessageId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) return trimmed;
  const stripped = trimmed.replace(/^<+|>+$/g, "").trim();
  return stripped ? `<${stripped}>` : null;
}

/**
 * Extracts individual Message-ID tokens from an RFC 5322 References header
 * (either space/comma-separated string or array of strings).
 */
export function parseReferencesHeader(refs: string | string[] | null | undefined): string[] {
  if (!refs) return [];
  const rawList = Array.isArray(refs) ? refs : refs.split(/[\s,]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const norm = normalizeMessageId(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/** Parses "[Ticket #1001]" (case-insensitive) from an email subject. */
export function extractTicketNumberFromSubject(subject: string | null | undefined): number | null {
  if (!subject) return null;
  const match = subject.match(/\[Ticket\s+#(\d+)\]/i);
  if (!match) return null;
  const num = Number.parseInt(match[1] ?? "", 10);
  return Number.isSafeInteger(num) && num >= 1001 ? num : null;
}

/** Fallback subject for in-app reports when subject is omitted. */
export function buildInAppFallbackSubject(category: string | undefined, message: string): string {
  const cat = (category?.trim() || "support").slice(0, 48);
  const firstLine = message.replace(/\s+/g, " ").trim().slice(0, 80).trim();
  return `[${cat}] ${firstLine || "Novo relato"}`;
}

/**
 * Ensures outbound reply subject includes [Ticket #<num>] and starts with "Re: "
 * without duplicating either marker.
 */
export function buildReplySubject(ticketSubject: string, ticketNumber: number): string {
  const tag = `[Ticket #${ticketNumber}]`;
  let base = ticketSubject.trim() || "Suporte";
  const hasTag = new RegExp(`\\[Ticket\\s+#${ticketNumber}\\]`, "i").test(base);
  if (!hasTag) {
    base = `${tag} ${base}`;
  }
  if (!/^re:/i.test(base)) {
    base = `Re: ${base}`;
  }
  return base;
}

/** Generates a unique RFC 5322 Message-ID for outbound Resend emails. */
export function generateOutboundMessageId(ticketId: string, fromEmail: string): string {
  const domainPart = fromEmail.includes("@") ? (fromEmail.split("@")[1] ?? "crm.mindtech.one").trim().toLowerCase() : "crm.mindtech.one";
  const safeDomain = domainPart.replace(/[^a-z0-9.-]/g, "") || "crm.mindtech.one";
  return `<ticket-${ticketId}-${randomUUID()}@${safeDomain}>`;
}

/** Strips basic HTML tags as a fallback when an inbound email only provides HTML. */
export function htmlToPlainTextFallback(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Converts plain text agent reply into clean, safe HTML email markup. */
export function formatReplyHtml(bodyText: string): string {
  const escaped = bodyText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const paragraphs = escaped
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px 0;line-height:1.5;">${p.replace(/\n/g, "<br />")}</p>`)
    .join("");
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;color:#111827;">${paragraphs}</div>`;
}

export function slugifyInboxName(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || `inbox-${randomBytes(3).toString("hex")}`;
}

export function generateIntakeToken(): string {
  return `sup_${randomBytes(20).toString("hex")}`;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`;
}
