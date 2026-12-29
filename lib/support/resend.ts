import { formatReplyHtml } from "./threading";

export interface SendSupportReplyInput {
  apiKey: string;
  fromEmail: string;
  fromName?: string | null;
  replyToEmail?: string | null;
  toEmail: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
}

export interface SendSupportReplyResult {
  id: string;
}

/**
 * Sends a support ticket reply email via Resend REST API with full RFC 5322 threading headers.
 */
export async function sendSupportReplyEmail(
  input: SendSupportReplyInput,
): Promise<SendSupportReplyResult> {
  const fromHeader = input.fromName?.trim()
    ? `${input.fromName.trim()} <${input.fromEmail.trim()}>`.replace(/[\r\n]/g, "")
    : input.fromEmail.trim();

  const headers: Record<string, string> = {
    "Message-ID": input.messageId,
  };
  if (input.inReplyTo) {
    headers["In-Reply-To"] = input.inReplyTo;
  }
  if (input.references && input.references.length > 0) {
    headers["References"] = input.references.join(" ");
  }

  const payload = {
    from: fromHeader,
    to: [input.toEmail.trim()],
    reply_to: input.replyToEmail?.trim() || input.fromEmail.trim(),
    subject: input.subject,
    text: input.bodyText,
    html: input.bodyHtml?.trim() || formatReplyHtml(input.bodyText),
    headers,
  };

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const responseText = await response.text();
  let parsed: { id?: string; message?: string; name?: string } | null = null;
  try {
    parsed = JSON.parse(responseText) as { id?: string; message?: string; name?: string };
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const detail = parsed?.message || responseText.slice(0, 300) || `HTTP ${response.status}`;
    throw new Error(`Resend API error (${response.status}): ${detail}`);
  }

  if (!parsed?.id) {
    throw new Error("Resend API returned success without an email id.");
  }

  return { id: parsed.id };
}
