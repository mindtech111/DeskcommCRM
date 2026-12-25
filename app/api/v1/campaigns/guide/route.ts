/**
 * GET /api/v1/campaigns/guide — baixa o guia de uso dos disparos da organização.
 *
 * Confere a sessão e o papel, e só então redireciona para um link assinado de
 * um minuto. A organização vem sempre da sessão. Ver `lib/campanhas/guia.ts`.
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { linkDoGuia } from "@/lib/campanhas/guia";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;

  const link = await linkDoGuia(authz.org.orgId);
  if (!link) {
    return fail("not_found", traduzir("O guia não está disponível.", authz.user.idioma), 404, { requestId });
  }
  const resposta = NextResponse.redirect(link, 302);
  resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}
