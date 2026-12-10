/**
 * GET /api/v1/metrics/dashboard?inicio=YYYY-MM-DD&fim=YYYY-MM-DD&pipeline=<uuid>
 *
 * Dashboard comercial (/app/dashboard): a visão comercial da 0694 mais período
 * anterior, ciclo médio, interesse, meta mensal e vendas do mês (0695).
 * A conta é
 * `fn_dashboard_comercial` (0695), definer com guarda manager+/MFA; a
 * organização é a ativa da sessão — nunca a query.
 *
 * As datas são dias civis em America/Sao_Paulo (UTC−3, sem horário de verão
 * desde 2019); `fim` é inclusivo. Sem datas: o mês corrente até agora.
 * Read-only: sem audit. Piso `manager`, o mesmo do painel.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import {
  interesseDaOrigem,
  lerGastoComCache,
  montarCampanhas,
  type LinhaPorAnuncioId,
  type LinhaRotulada,
} from "@/lib/metrics/campanhas-do-dashboard";
import { lerCredencialDeLeitura } from "@/lib/plataformas-de-anuncio/credenciais-de-leitura";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { comercialSchema } from "@/lib/metrics/painel-comercial";
import { notaDoLead } from "@/lib/metrics/nota-do-lead";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";

export const dynamic = "force-dynamic";

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({
  inicio: dia.optional(),
  fim: dia.optional(),
  pipeline: z.string().uuid().optional(),
});

const OFFSET_SP = "-03:00";

function hojeEmSaoPaulo(agora: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}

function diaSeguinte(d: string): string {
  const dt = new Date(`${d}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

interface Prioridade {
  responsavel_id: string | null;
  [k: string]: unknown;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "metrics",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    inicio: url.searchParams.get("inicio") ?? undefined,
    fim: url.searchParams.get("fim") ?? undefined,
    pipeline: url.searchParams.get("pipeline") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Período inválido."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const agora = new Date();
  const hoje = hojeEmSaoPaulo(agora);
  const inicioDia = parsed.data.inicio ?? `${hoje.slice(0, 7)}-01`;
  const fimDia = parsed.data.fim ?? hoje;
  if (fimDia < inicioDia) {
    return fail("validation_failed", t("O fim do período vem antes do início."), 422, { requestId });
  }
  const inicio = `${inicioDia}T00:00:00${OFFSET_SP}`;
  const fimExclusivo = `${diaSeguinte(fimDia)}T00:00:00${OFFSET_SP}`;
  const fim = Date.parse(fimExclusivo) > agora.getTime() ? agora.toISOString() : fimExclusivo;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_dashboard_comercial", {
    p_org: authz.org.orgId,
    p_inicio: inicio,
    p_fim: fim,
    p_pipeline: parsed.data.pipeline ?? null,
  });
  if (error) {
    logger.error("[metrics.dashboard] leitura falhou", {
      requestId,
      organization_id: authz.org.orgId,
      message: error.message,
    });
    return fail("internal_error", t("Não foi possível ler o painel agora."), 500, { requestId });
  }
  const resposta = (data ?? {}) as Record<string, unknown>;
  if (resposta.erro === "janela_invalida") {
    return fail("validation_failed", t("Janela inválida (máximo de um ano)."), 422, { requestId });
  }
  if (resposta.erro === "sem_permissao") {
    return fail("forbidden", t("Sem permissão para o painel."), 403, { requestId });
  }
  if (resposta.erro === "funil_inexistente") {
    return fail("not_found", t("Funil não encontrado."), 404, { requestId });
  }

  const prioridades = (resposta.prioridades as Prioridade[] | undefined) ?? [];
  const ids = [...new Set(prioridades.map((p) => p.responsavel_id).filter((v): v is string => !!v))];

  // Gasto por anúncio na Meta (só leitura, cache de 10 min). Sem conexão ou com
  // falha, a tabela de campanhas continua de pé — só sem investimento/ROI.
  const leituraMeta = (async () => {
    const credencial = await lerCredencialDeLeitura(createAdminClient(), authz.org.orgId, "meta_ads");
    if (!credencial.ok) return { conectado: false as const, falha: credencial.motivo };
    const conta = credencial.credencial.contaPadrao;
    if (!conta) return { conectado: true as const, falha: "sem_conta_padrao" };
    const token = credencial.credencial.accessToken;
    // Período anterior com a MESMA janela que os outros cards comparam (a da 0695).
    const ant = resposta.anterior as { inicio?: string; fim?: string } | undefined;
    const antDe = ant?.inicio ? diaEmSaoPaulo(Date.parse(ant.inicio)) : null;
    const antAte = ant?.fim ? diaEmSaoPaulo(Date.parse(ant.fim) - 1000) : null;
    const [gasto, gastoAnterior] = await Promise.all([
      lerGastoComCache(authz.org.orgId, token, conta, inicioDia, fimDia),
      antDe && antAte && antAte >= antDe
        ? lerGastoComCache(authz.org.orgId, token, conta, antDe, antAte)
        : Promise.resolve(null),
    ]);
    if (!gasto.ok) {
      logger.warn("[metrics.dashboard] gasto da Meta indisponível", { requestId, falha: gasto.falha });
      return { conectado: true as const, falha: gasto.falha };
    }
    const anteriorCents = gastoAnterior?.ok ? somaGastoCents(gastoAnterior.dados) : null;
    return { conectado: true as const, falha: null, conta, gastos: gasto.dados, anteriorCents };
  })().catch((e: unknown) => ({
    conectado: true as const,
    falha: e instanceof Error ? e.message : "falha",
  }));

  let semDonoNoPeriodo = 0;
  // Desempenho por atendente: fn_painel_comercial (0702, definidor com guarda
  // de gerente — a rota já exige manager), mesma janela.
  const leituraEquipe = (async () => {
    const { data: eq, error: eqErr } = await supabase.rpc("fn_painel_comercial", {
      p_org: authz.org.orgId,
      p_inicio: inicio,
      p_fim: fim,
    });
    if (eqErr) {
      logger.warn("[metrics.dashboard] equipe indisponível", { requestId, message: eqErr.message });
      return null;
    }
    const parsed = comercialSchema.safeParse(eq);
    if (!parsed.success) return null;
    semDonoNoPeriodo = parsed.data.equipe.sem_responsavel.leads_recebidos;
    return parsed.data.equipe.pessoas;
  })().catch(() => null);

  const [meta, pessoas] = await Promise.all([leituraMeta, leituraEquipe]);
  const idsEquipe = (pessoas ?? []).map((p) => p.user_id);
  const nomes = await nomesDosAtendentes([...new Set([...ids, ...idsEquipe])]);
  const gastos = "gastos" in meta ? (meta.gastos ?? null) : null;
  const campanhaDoAnuncio = new Map((gastos ?? []).filter((g) => g.ad_id).map((g) => [g.ad_id as string, g.campaign_name ?? null]));
  const campanhas = montarCampanhas(
    (resposta.por_anuncio_id as LinhaPorAnuncioId[] | undefined) ?? [],
    (resposta.anuncios as LinhaRotulada[] | undefined) ?? [],
    gastos,
  );

  // CPL: leads que chegaram por um anúncio da Meta (têm ad_id), no período.
  const leadsDeAnuncio = ((resposta.por_anuncio_id as LinhaPorAnuncioId[] | undefined) ?? []).reduce(
    (t, l) => t + (Number(l.leads) || 0),
    0,
  );
  const extra = (resposta.extra ?? {}) as Record<string, unknown>;
  const aguardando = ((extra.aguardando as LinhaAguardando[] | undefined) ?? []).map((a) => ({
    conversation_id: a.conversation_id,
    contact_id: a.contact_id,
    nome: nomeDoContato({ name: a.nome, display_name: a.nome_exibicao }) ?? t("Contato sem nome"),
    last_inbound_at: a.last_inbound_at,
    despedida: a.despedida === true,
    tipo: a.tipo,
    previa: a.previa ?? "",
  }));

  return ok(
    {
      ...resposta,
      extra: { ...extra, aguardando },
      janela: { inicio: inicioDia, fim: fimDia, fuso: "America/Sao_Paulo" },
      campanhas,
      meta_ads: {
        conectado: meta.conectado,
        falha: meta.falha,
        investido_cents: gastos ? somaGastoCents(gastos) : null,
        investido_anterior_cents: "anteriorCents" in meta ? (meta.anteriorCents ?? null) : null,
        leads_de_anuncio: leadsDeAnuncio,
        // Dias corridos medidos (até hoje), base da média por dia/semana.
        dias_medidos: diasEntre(inicioDia, fimDia < hoje ? fimDia : hoje),
        lido_em: gastos ? new Date().toISOString() : null,
      },
      equipe_leads_sem_responsavel: semDonoNoPeriodo,
      equipe:
        pessoas === null
          ? null
          : pessoas
              .map((p) => ({
                user_id: p.user_id,
                nome: nomes.get(p.user_id) ?? null,
                leads: p.leads_recebidos,
                agendamentos: p.agendamentos,
                vendas: p.vendas,
                conversao: p.leads_recebidos > 0 ? p.vendas / p.leads_recebidos : null,
                resposta_p50_segundos: p.p50_segundos,
                amostra_resposta: p.amostra_resposta,
                mensagens: p.mensagens_enviadas,
              }))
              .filter((p) => p.leads + p.mensagens + p.vendas > 0)
              .sort((a, b) => b.vendas - a.vendas || b.leads - a.leads),
      prioridades: prioridades.map((p) => comNota({
        ...p,
        responsavel: p.responsavel_id ? (nomes.get(p.responsavel_id) ?? null) : null,
        interesse:
          ((resposta.extra as { interesses?: Record<string, string> } | undefined)?.interesses ?? {})[
            String(p.lead_id)
          ] ??
          interesseDaOrigem(
            typeof p.ad_id === "string" ? campanhaDoAnuncio.get(p.ad_id) : null,
            typeof p.ad_titulo === "string" ? p.ad_titulo : null,
          ),
      })),
    },
    { requestId },
  );
}

/** Linha de `extra.aguardando` como a RPC devolve (0697). */
interface LinhaAguardando {
  conversation_id: string;
  contact_id: string | null;
  nome: string | null;
  nome_exibicao: string | null;
  last_inbound_at: string;
  despedida: boolean | null;
  tipo: string | null;
  previa: string | null;
}

/** Soma do gasto (em centavos) de todas as linhas lidas da Meta. */
function somaGastoCents(linhas: Array<{ spend?: string | number | null }>): number {
  return linhas.reduce((t, g) => {
    const c = Math.round(Number(g.spend ?? 0) * 100);
    return t + (Number.isFinite(c) ? c : 0);
  }, 0);
}

/** Dia civil de São Paulo (YYYY-MM-DD) de um instante em ms. */
function diaEmSaoPaulo(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ms));
}

/** Dias corridos entre duas datas YYYY-MM-DD, inclusive (mínimo 1). */
function diasEntre(de: string, ate: string): number {
  const d = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000 + 1;
  return Number.isFinite(d) && d >= 1 ? Math.round(d) : 1;
}

/** Acrescenta a nota (quente/morno/frio) e os motivos a uma oportunidade. */
function comNota<T extends Record<string, unknown>>(p: T): T & { nota: string; motivos: string[] } {
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  const r = notaDoLead({
    ultima_entrada: str(p.ultima_entrada),
    ultima_saida: str(p.ultima_saida),
    probabilidade: num(p.probabilidade),
    interesse: str(p.interesse),
    dias_sem_contato: num(p.dias_sem_contato),
    etapa: str(p.etapa),
  });
  return { ...p, nota: r.nota, motivos: r.motivos };
}
