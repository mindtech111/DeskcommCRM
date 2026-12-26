# Helpdesk Intake API — DeskcommCRM

Documentação do contrato público de intake de tickets de suporte do DeskcommCRM (`crm.mindtech.one`), usado tanto pelo botão in-app **"Report a problem"** (ex.: Magik Studio) quanto pelo encaminhamento de e-mails recebidos (ex.: `support@magikvideo.app` via Cloudflare Email Worker).

---

## Endpoint

```http
POST https://crm.mindtech.one/api/v1/support/in/{intake_token}
Content-Type: application/json
X-Deskcomm-Signature: <hex-hmac-sha256-of-raw-body>   # obrigatório se webhook_secret estiver configurado na caixa
```

- **Autenticação:** `{intake_token}` no path identifica a `support_inboxes` ativa (e portanto a organização/tenant). Quando a caixa possui `webhook_secret_encrypted`, o header `X-Deskcomm-Signature` é obrigatório e validado com `timingSafeEqual` contra o HMAC-SHA256 em hexadecimal do corpo bruto (`rawBody`).
- **Rate limit:** 60 requisições por minuto por `intake_token` (retorna `429` com `Retry-After`).

---

## Assinatura HMAC-SHA256 (`X-Deskcomm-Signature`)

### Node.js / Electron / Backend

```ts
import { createHmac } from "node:crypto";

const rawBody = JSON.stringify(payload);
const signature = createHmac("sha256", process.env.DESKCOMM_WEBHOOK_SECRET!)
  .update(rawBody)
  .digest("hex");

const res = await fetch(`https://crm.mindtech.one/api/v1/support/in/${process.env.DESKCOMM_INTAKE_TOKEN}`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Deskcomm-Signature": signature,
  },
  body: rawBody,
});
```

### Cloudflare Workers (Web Crypto API)

```ts
async function signHmacSha256Hex(secret: string, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
```

---

## Modo 1 — In-App (`source: "in_app"` ou omitido)

Ideal para o botão **"Report a problem"** do aplicativo desktop/web.

### Payload JSON

```json
{
  "source": "in_app",
  "email": "user@example.com",
  "name": "Jane Doe",
  "subject": "Export travando em 4K",
  "category": "bug",
  "priority": "high",
  "message": "Ao exportar vídeo 4K o app fecha sozinho.",
  "appVersion": "1.4.2",
  "os": "darwin",
  "arch": "arm64",
  "diagnostics": {
    "ffmpegVersion": "7.1",
    "freeDiskMb": 48200,
    "lastErrors": ["ENOMEM on frame 1420"]
  }
}
```

| Campo | Obrigatório | Descrição |
|---|---|---|
| `source` | Não | `"in_app"` (padrão quando omitido) |
| `email` | **Sim** | E-mail do solicitante (faz upsert automático em `contacts`) |
| `message` | **Sim** | Texto principal do relato |
| `name` | Não | Nome do solicitante |
| `subject` | Não | Assunto. Fallback automático: `[${category \|\| 'support'}] ${message.slice(0, 80)}` |
| `category` | Não | Categoria livre (ex.: `bug`, `billing`, `feature`, `other`) |
| `priority` | Não | `low` \| `normal` (padrão) \| `high` \| `urgent` |
| `appVersion`, `os`, `arch`, `diagnostics` | Não | Salvos em `support_tickets.metadata` e exibidos no card **Diagnóstico do App** |

### Resposta (`201 Created`)

```json
{
  "ticket_id": "550e8400-e29b-41d4-a716-446655440000",
  "ticket_number": 1001,
  "message_id": "660e8400-e29b-41d4-a716-446655440001",
  "status": "open",
  "threaded": false
}
```

---

## Modo 2 — E-mail (`source: "email"`)

Ideal para encaminhamento de e-mails recebidos em `support@magikvideo.app` via Cloudflare Email Worker.

### Payload JSON

```json
{
  "source": "email",
  "from": "user@example.com",
  "fromName": "Jane Doe",
  "to": "support@magikvideo.app",
  "subject": "Re: [Ticket #1001] Export travando em 4K",
  "text": "Testei a versão nova e funcionou!",
  "html": "<p>Testei a versão nova e funcionou!</p>",
  "messageId": "<abc123@mail.gmail.com>",
  "inReplyTo": "<ticket-550e8400-...-uuid@magikvideo.app>",
  "references": "<ticket-550e8400-...-uuid@magikvideo.app>"
}
```

### Regras de Deduplicação e Threading

1. **Idempotência:** se `messageId` já existir em `support_ticket_messages` para a mesma organização, retorna `200 OK` com os dados do ticket/mensagem existentes (`threaded: true`) sem duplicar.
2. **Threading (escopo `organization_id` + `inbox_id`):**
   - Primeiro procura `inReplyTo` ou qualquer token de `references` em `support_ticket_messages.email_message_id`.
   - Caso não encontre, procura `[Ticket #<num>]` (case-insensitive) no `subject` e casa com `support_tickets.ticket_number`.
3. **Quando encontra um ticket existente (`200 OK`, `threaded: true`):**
   - Anexa a nova mensagem `inbound`, atualiza `last_message_at` e reabre o ticket para `open` se ele estava em `waiting_customer` ou `resolved`.
4. **Quando não encontra (`201 Created`, `threaded: false`):**
   - Faz upsert do contato por `from` e cria um novo ticket + mensagem inicial.

---

## Cloudflare Email Worker pronto para deploy (`support@magikvideo.app`)

### 1. `wrangler.toml`

```toml
name = "magik-support-email-intake"
main = "src/index.ts"
compatibility_date = "2026-12-01"

[vars]
DESKCOMM_INTAKE_URL = "https://crm.mindtech.one/api/v1/support/in/<SEU_INTAKE_TOKEN>"
```

Defina o segredo via Wrangler (nunca commite o valor):

```bash
npx wrangler secret put DESKCOMM_WEBHOOK_SECRET
```

### 2. `package.json`

```json
{
  "name": "magik-support-email-intake",
  "private": true,
  "dependencies": {
    "postal-mime": "^2.4.0"
  }
}
```

### 3. `src/index.ts`

```ts
import PostalMime from "postal-mime";

export interface Env {
  DESKCOMM_INTAKE_URL: string;
  DESKCOMM_WEBHOOK_SECRET?: string;
}

async function signHmacSha256Hex(secret: string, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const rawEmail = await new Response(message.raw).arrayBuffer();
    const parser = new PostalMime();
    const parsed = await parser.parse(rawEmail);

    const payload = {
      source: "email" as const,
      from: parsed.from?.address || message.from,
      fromName: parsed.from?.name || undefined,
      to: message.to,
      subject: parsed.subject || message.headers.get("subject") || "(Sem assunto)",
      text: parsed.text || undefined,
      html: parsed.html || undefined,
      messageId: parsed.messageId || message.headers.get("message-id") || undefined,
      inReplyTo: parsed.inReplyTo || message.headers.get("in-reply-to") || undefined,
      references: parsed.references || message.headers.get("references") || undefined,
    };

    const rawBody = JSON.stringify(payload);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (env.DESKCOMM_WEBHOOK_SECRET) {
      headers["X-Deskcomm-Signature"] = await signHmacSha256Hex(
        env.DESKCOMM_WEBHOOK_SECRET,
        rawBody,
      );
    }

    const res = await fetch(env.DESKCOMM_INTAKE_URL, {
      method: "POST",
      headers,
      body: rawBody,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`DeskcommCRM intake failed (${res.status}): ${errText.slice(0, 300)}`);
    }
  },
};
```
