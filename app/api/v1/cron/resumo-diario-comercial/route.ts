/**
 * resumo-diario-comercial — e-mail das 8h (São Paulo) para a gestão comercial.
 *
 * Conteúdo: leads novos de ONTEM por canal, conversas esperando nossa
 * resposta (os 15 mais recentes primeiro), tarefas vencidas, oportunidades
 * sem responsável e contatos feitos ontem (por pessoa no CRM e por número
 * conectado). A conta comercial é a do dashboard (`fn_dashboard_comercial`);
 * os contatos são `fn_contatos_feitos` (0700). Os dois aceitam service_role.
 *
 * Opt-in: só envia para `painel_metas.resumo_diario_emails` (0696). Lista
 * vazia = nada sai. Só dados internos de operação; nenhum dado clínico.
 *
 * Auth: Bearer INTERNAL_SECRET (fail-closed), igual aos demais crons.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { marcaDaSaida } from "@/lib/branding/saida";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { sendEmail } from "@/lib/email/roteador";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import {
  htmlContatosFeitos,
  leContatosFeitos,
  textoContatosFeitos,
} from "@/lib/resumo-diario/contatos-feitos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const OFFSET_SP = "-03:00";
const MAX_NOMES = 15;

function diaSP(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}
function menosUmDia(dia: string): string {
  const t = new Date(`${dia}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
const INT = new Intl.NumberFormat("pt-BR");

interface Pendencias {
  sem_responsavel: number;
  sem_resposta: number;
  sem_resposta_24h: number;
  tarefas_vencidas: number;
  tarefas_hoje: number;
}

export async function GET(req: NextRequest): Promise<Response> {
  return POST(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const { data: linhas, error } = await admin
    .from("painel_metas")
    .select("organization_id, resumo_diario_emails")
    .neq("resumo_diario_emails", "{}");
  if (error) {
    logger.error("[cron.resumo-diario] leitura das organizações falhou", {
      requestId,
      message: error.message,
    });
    return fail("internal_error", "Falha ao ler destinatários.", 500, { requestId });
  }

  // ?previa=1: monta o e-mail e devolve o HTML sem enviar (conferência).
  const previa = new URL(req.url).searchParams.get("previa") === "1";
  const previas: string[] = [];
  const hoje = diaSP(new Date());
  const ontem = menosUmDia(hoje);
  const resultados: Array<{ org: string; enviado: boolean; motivo?: string }> = [];

  // Organização parada (suspensa, cancelada) não recebe resumo.
  const paradas = new Set(await idsDeOrgsParadas(admin));
  for (const linha of (linhas ?? []) as Array<{
    organization_id: string;
    resumo_diario_emails: string[] | null;
  }>) {
    const para = (linha.resumo_diario_emails ?? []).filter((e) =>
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e),
    );
    if (para.length === 0) continue;
    const org = linha.organization_id;
    if (paradas.has(org)) continue;
    try {
      const { data, error: rpcErr } = await admin.rpc("fn_dashboard_comercial", {
        p_org: org,
        p_inicio: `${ontem}T00:00:00${OFFSET_SP}`,
        p_fim: `${hoje}T00:00:00${OFFSET_SP}`,
        p_pipeline: null,
      });
      const r = (data ?? {}) as Record<string, unknown>;
      if (rpcErr || r.erro) {
        resultados.push({ org, enviado: false, motivo: rpcErr?.message ?? String(r.erro) });
        continue;
      }
      const contatosRpc = await admin.rpc("fn_contatos_feitos", {
        p_org: org,
        p_inicio: `${ontem}T00:00:00${OFFSET_SP}`,
        p_fim: `${hoje}T00:00:00${OFFSET_SP}`,
      });
      const contatos = leContatosFeitos(contatosRpc.data);
      if (contatosRpc.error || !contatos) {
        resultados.push({
          org,
          enviado: false,
          motivo: contatosRpc.error?.message ?? "contatos_feitos",
        });
        continue;
      }
      const canais = (r.canais as Array<{ canal: string; leads: number }> | undefined) ?? [];
      const leads = (r.kpis as { leads?: number } | undefined)?.leads ?? 0;
      const pend = ((r.extra as { pendencias?: Pendencias } | undefined)?.pendencias ??
        null) as Pendencias | null;

      // Quem está esperando: o mesmo critério do dashboard (0697), sem as
      // conversas cuja última mensagem do cliente foi só despedida.
      const agora = Date.now();
      const esperando = (
        ((r.extra as { aguardando?: unknown[] } | undefined)?.aguardando ?? []) as Array<{
          nome: string | null;
          nome_exibicao: string | null;
          last_inbound_at: string;
          despedida: boolean | null;
        }>
      )
        .filter((c) => c.despedida !== true)
        .map((c) => ({
          nome:
            nomeDoContato({ name: c.nome, display_name: c.nome_exibicao }) ?? "Contato sem nome",
          horas: Math.max(0, Math.round((agora - Date.parse(c.last_inbound_at)) / 3_600_000)),
        }));

      const marca = await marcaDaSaida(org);
      const base = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
      const dataBR = `${ontem.slice(8, 10)}/${ontem.slice(5, 7)}`;
      const espera = (h: number) => (h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`);

      const linhasCanais = canais.length
        ? canais
            .map(
              (c) =>
                `<tr><td style="padding:4px 12px 4px 0">${esc(c.canal)}</td><td style="text-align:right">${INT.format(c.leads)}</td></tr>`,
            )
            .join("")
        : `<tr><td style="padding:4px 0;color:#666">Nenhum lead novo.</td></tr>`;
      const linhasEspera = esperando
        .slice(0, MAX_NOMES)
        .map(
          (e) => `<li>${esc(e.nome)} <span style="color:#666">(há ${espera(e.horas)})</span></li>`,
        )
        .join("");

      const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#111;max-width:560px">
<h2 style="font-size:18px;margin:0 0 4px">Resumo comercial de ${dataBR}</h2>
<p style="margin:0 0 16px;color:#666">${esc(marca.nome)}</p>
<h3 style="font-size:14px;margin:16px 0 6px">Leads novos ontem: ${INT.format(leads)}</h3>
<table style="border-collapse:collapse">${linhasCanais}</table>
<h3 style="font-size:14px;margin:16px 0 6px">Esperando nossa resposta: ${INT.format(esperando.length)}</h3>
${linhasEspera ? `<ul style="margin:0;padding-left:18px">${linhasEspera}</ul>` : `<p style="margin:0;color:#666">Ninguém esperando.</p>`}
${esperando.length > MAX_NOMES ? `<p style="margin:4px 0 0;color:#666">e mais ${INT.format(esperando.length - MAX_NOMES)}.</p>` : ""}
${htmlContatosFeitos(contatos, (n) => INT.format(n))}
<h3 style="font-size:14px;margin:16px 0 6px">Pendências</h3>
<ul style="margin:0;padding-left:18px">
<li>Tarefas vencidas: ${INT.format(pend?.tarefas_vencidas ?? 0)} (para hoje: ${INT.format(pend?.tarefas_hoje ?? 0)})</li>
<li>Oportunidades abertas sem responsável: ${INT.format(pend?.sem_responsavel ?? 0)}</li>
</ul>
<p style="margin:20px 0 0"><a href="${base}/app/dashboard" style="color:#111;font-weight:600">Abrir o dashboard</a></p>
</div>`;
      const text = [
        `Resumo comercial de ${dataBR}`,
        `Leads novos ontem: ${leads}`,
        ...canais.map((c) => `- ${c.canal}: ${c.leads}`),
        `Esperando nossa resposta: ${esperando.length}`,
        ...esperando.slice(0, MAX_NOMES).map((e) => `- ${e.nome} (há ${espera(e.horas)})`),
        ...textoContatosFeitos(contatos),
        `Tarefas vencidas: ${pend?.tarefas_vencidas ?? 0}`,
        `Oportunidades sem responsável: ${pend?.sem_responsavel ?? 0}`,
        `${base}/app/dashboard`,
      ].join("\n");

      if (previa) {
        previas.push(html);
        resultados.push({ org, enviado: false, motivo: "previa" });
        continue;
      }
      const envio = await sendEmail({
        to: para,
        subject: `Resumo comercial de ${dataBR}: ${leads} leads, ${esperando.length} esperando resposta`,
        html,
        text,
        fromName: marca.nome,
        tags: [{ name: "kind", value: "resumo_diario_comercial" }],
      });
      resultados.push({
        org,
        enviado: envio.ok,
        motivo: envio.ok ? undefined : String(envio.error ?? "falha"),
      });
    } catch (e) {
      resultados.push({ org, enviado: false, motivo: e instanceof Error ? e.message : "falha" });
    }
  }

  logger.info("[cron.resumo-diario] concluído", {
    requestId,
    resultados: resultados.map((r) => ({ ...r, org: r.org.slice(0, 8) })),
  });
  if (previa)
    return new Response(previas.join("<hr>") || "sem destinatários", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  return ok(
    {
      dia: ontem,
      organizacoes: resultados.length,
      enviados: resultados.filter((r) => r.enviado).length,
      resultados,
    },
    { requestId },
  );
}
