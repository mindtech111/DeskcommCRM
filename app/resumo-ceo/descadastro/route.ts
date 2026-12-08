/**
 * Descadastro do resumo do CEO.
 *
 * GET só mostra a confirmação: scanner de e-mail que abre o link não tira
 * ninguém da lista. POST com o botão, ou o POST one-click do RFC 8058
 * (corpo List-Unsubscribe=One-Click), remove o e-mail de resumo_ceo_emails.
 * Token adulterado não muda nada.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { logger } from "@/lib/logger";
import { semEsteEmail } from "@/lib/resumo-ceo/lista";
import { segredoDoResumo, verificarDescadastro } from "@/lib/resumo-ceo/token";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function html(titulo: string, corpo: string, status: number): Response {
  const pagina = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title>
</head>
<body style="margin:0;background:#EFE7DC;color:#3A342C;font-family:Arial,Helvetica,sans-serif;">
  <main style="max-width:460px;margin:48px auto;background:#FBF8F2;border:1px solid #DCCBB1;padding:28px;">
    <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:30px;">${titulo}</p>
    <div style="margin-top:14px;font-size:15px;line-height:22px;color:#6F6458;">${corpo}</div>
  </main>
</body>
</html>`;
  return new Response(pagina, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

function ipDe(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd && fwd.length > 0 ? fwd : "local";
}

export async function GET(req: NextRequest): Promise<Response> {
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const segredo = segredoDoResumo();
  if (!segredo || !verificarDescadastro(token, segredo)) {
    return html("Link inválido", "<p>Este link de descadastro não é válido.</p>", 400);
  }
  const acao = `/resumo-ceo/descadastro?t=${encodeURIComponent(token)}`;
  return html(
    "Deixar de receber o resumo diário",
    `<p>Você deixa de receber o resumo diário do CRM. As outras mensagens da operação não mudam.</p>
     <form method="post" action="${acao}">
       <input type="hidden" name="t" value="${token.replace(/"/g, "")}">
       <input type="hidden" name="confirmar" value="sim">
       <button type="submit" style="margin-top:8px;background:#856839;color:#fff;border:0;font:bold 14px Arial,sans-serif;padding:12px 18px;cursor:pointer;">Deixar de receber o resumo diário</button>
     </form>`,
    200,
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const limite = await checkRateLimit(`resumo-ceo-descadastro:${ipDe(req)}`, 10, 600);
  if (!limite.allowed) {
    return html("Muitas tentativas", "<p>Espere alguns minutos e abra o link de novo.</p>", 429);
  }

  const url = new URL(req.url);
  const bruto = await req.text();
  const campos = new URLSearchParams(bruto);
  const token = campos.get("t") || url.searchParams.get("t") || "";
  const segredo = segredoDoResumo();
  const alvo = segredo ? verificarDescadastro(token, segredo) : null;
  if (!alvo) {
    return html("Link inválido", "<p>Este link de descadastro não é válido.</p>", 400);
  }

  const umClique = campos.get("List-Unsubscribe") === "One-Click";
  const confirmado = campos.get("confirmar") === "sim";
  if (!umClique && !confirmado) {
    return html(
      "Deixar de receber o resumo diário",
      "<p>Abra o link e confirme no botão. Um acesso automático não cancela o envio.</p>",
      400,
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("painel_metas")
    .select("resumo_ceo_emails")
    .eq("organization_id", alvo.orgId)
    .maybeSingle();
  if (error) {
    logger.error("[resumo-ceo.descadastro] leitura falhou", { requestId, message: error.message });
    return html("Não foi possível concluir", "<p>Tente de novo em alguns minutos.</p>", 500);
  }

  const atual = ((data as { resumo_ceo_emails?: string[] | null } | null)?.resumo_ceo_emails ??
    []) as string[];
  const nova = semEsteEmail(atual, alvo.email);
  if (data && nova.length !== atual.length) {
    const gravado = await admin
      .from("painel_metas")
      .update({ resumo_ceo_emails: nova })
      .eq("organization_id", alvo.orgId);
    if (gravado.error) {
      logger.error("[resumo-ceo.descadastro] gravação falhou", {
        requestId,
        message: gravado.error.message,
      });
      return html("Não foi possível concluir", "<p>Tente de novo em alguns minutos.</p>", 500);
    }
    void audit({
      action: "resumo_ceo.descadastrado",
      organizationId: alvo.orgId,
      requestId,
      bypassedRls: true,
      metadata: { um_clique: umClique },
    });
  }

  return html(
    "Você não recebe mais o resumo diário",
    "<p>O endereço saiu da lista deste resumo. Para voltar a receber, alguém da operação inclui o e-mail de novo.</p>",
    200,
  );
}
