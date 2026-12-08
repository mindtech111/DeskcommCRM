/**
 * resumo-ceo — e-mail das 6h (São Paulo), segunda a sexta, para a direção.
 *
 * Separado do resumo comercial das 8h: outra lista, outro horário, outro
 * conteúdo. Opt-in em painel_metas.resumo_ceo_emails. Lista vazia = nada sai.
 *
 * ?previa=1 devolve o HTML e não envia. ?para=<email> manda só para esse
 * endereço, ignorando a lista, uma mensagem por organização. Os dois pedem o
 * mesmo Bearer dos outros crons.
 *
 * O corpo é agregado. Nome, telefone e texto de mensagem não entram.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { marcaDaSaida } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { acoesSugeridas } from "@/lib/resumo-ceo/acoes";
import { htmlDoResumo, textoDoResumo, urlDoLogo } from "@/lib/resumo-ceo/html";
import { diasNoMes, janelaDoResumo, partesEmSaoPaulo } from "@/lib/resumo-ceo/janela";
import { lerResumoCeo } from "@/lib/resumo-ceo/leitura";
import { emailValido, emailsValidos } from "@/lib/resumo-ceo/lista";
import { assinarDescadastro, segredoDoResumo, urlDeDescadastro } from "@/lib/resumo-ceo/token";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

interface Linha {
  organization_id: string;
  resumo_ceo_emails: string[] | null;
}

export async function GET(req: NextRequest): Promise<Response> {
  return POST(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const url = new URL(req.url);
  const previa = url.searchParams.get("previa") === "1";
  const paraBruto = url.searchParams.get("para");
  const para = paraBruto?.trim().toLowerCase() ?? "";
  if (paraBruto != null && !emailValido(para)) {
    return fail("invalid_request", "O parâmetro para não é um e-mail.", 400, { requestId });
  }

  const admin = createAdminClient();
  let consulta = admin.from("painel_metas").select("organization_id, resumo_ceo_emails");
  if (!para) consulta = consulta.neq("resumo_ceo_emails", "{}");
  const { data: linhas, error } = await consulta;
  if (error) {
    logger.error("[cron.resumo-ceo] leitura das organizações falhou", {
      requestId,
      message: error.message,
    });
    return fail("internal_error", "Falha ao ler destinatários.", 500, { requestId });
  }

  const agora = new Date();
  const janela = janelaDoResumo(agora);
  const partes = partesEmSaoPaulo(agora);
  const segredo = segredoDoResumo();
  const base = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const paradas = new Set(await idsDeOrgsParadas(admin));
  const previas: string[] = [];
  const resultados: Array<{ org: string; enviado: boolean; motivo?: string }> = [];

  for (const linha of (linhas ?? []) as Linha[]) {
    const org = linha.organization_id;
    if (paradas.has(org)) continue;
    const destinatarios = para ? [para] : emailsValidos(linha.resumo_ceo_emails);
    if (destinatarios.length === 0) continue;

    try {
      const { data, error: rpcErr } = await admin.rpc("fn_resumo_ceo", {
        p_org: org,
        p_inicio: janela.inicio,
        p_fim: janela.fim,
      });
      if (rpcErr) {
        resultados.push({ org, enviado: false, motivo: rpcErr.message });
        continue;
      }
      const lido = lerResumoCeo(data);
      if (!lido.ok) {
        resultados.push({ org, enviado: false, motivo: lido.erro });
        continue;
      }

      const marca = await marcaDaSaida(org);
      const acoes = acoesSugeridas({
        dados: lido.dados,
        diaDoMes: partes.dia,
        diasNoMes: diasNoMes(partes.ano, partes.mes),
        leadsMediaJanela: (lido.dados.leads.soma_7d / 7) * janela.dias,
      });
      const fromName = `${marca.nome} · Resumo diário`;
      let enviadosDaOrg = 0;

      for (const destino of destinatarios) {
        const token = segredo ? assinarDescadastro(org, destino, segredo) : null;
        const linkDescadastro = token ? urlDeDescadastro(base, token) : null;
        if (!previa && !linkDescadastro) {
          resultados.push({ org, enviado: false, motivo: "sem_segredo_de_assinatura" });
          continue;
        }
        const corpo = {
          marcaNome: marca.nome,
          logoUrl: urlDoLogo(base, marca.logoUrl),
          janela,
          dados: lido.dados,
          acoes,
          linkCrm: `${base}/app/dashboard`,
          linkDescadastro,
          previa,
        };
        const html = htmlDoResumo(corpo);
        if (previa) {
          previas.push(html);
          resultados.push({ org, enviado: false, motivo: "previa" });
          continue;
        }
        const envio = await sendEmail({
          to: destino,
          subject: `Resumo diário · ${janela.rotulo}`,
          html,
          text: textoDoResumo(corpo),
          fromName,
          headers: {
            "List-Unsubscribe": `<${linkDescadastro}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
          tags: [{ name: "kind", value: "resumo_ceo" }],
        });
        if (envio.ok) enviadosDaOrg += 1;
        resultados.push({
          org,
          enviado: envio.ok,
          motivo: envio.ok ? undefined : String(envio.error ?? "falha"),
        });
      }

      if (enviadosDaOrg > 0) {
        void audit({
          action: "resumo_ceo.enviado",
          organizationId: org,
          requestId,
          bypassedRls: true,
          metadata: {
            dia: janela.diaInicio,
            fim_de_semana: janela.fimDeSemana,
            destinatarios: enviadosDaOrg,
            teste: Boolean(para),
          },
        });
      }
    } catch (e) {
      resultados.push({ org, enviado: false, motivo: e instanceof Error ? e.message : "falha" });
    }
  }

  logger.info("[cron.resumo-ceo] concluído", {
    requestId,
    previa,
    teste: Boolean(para),
    resultados: resultados.map((r) => ({
      enviado: r.enviado,
      motivo: r.motivo,
      org: r.org.slice(0, 8),
    })),
  });

  if (previa) {
    const html = previas.join("<hr>") || "<p>Nenhuma organização com destinatário.</p>";
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  return ok(
    {
      dia: janela.diaInicio,
      fim_de_semana: janela.fimDeSemana,
      organizacoes: resultados.length,
      enviados: resultados.filter((r) => r.enviado).length,
      resultados,
    },
    { requestId },
  );
}
