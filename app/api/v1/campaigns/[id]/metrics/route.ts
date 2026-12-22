/**
 * GET /api/v1/campaigns/:id/metrics — o funil da campanha.
 *
 * As contagens saem dos DESTINATÁRIOS, que são a fonte da verdade; os contadores
 * de `campaigns` são cache do snapshot e não entram na conta de execução. O funil
 * é contado por CARIMBO (`sent_at`, `delivered_at`, …) e não por `status`: quem
 * respondeu vale `replied`, mas também foi entregue e lido — contar por status
 * faria a taxa de entrega CAIR quando a campanha vai bem.
 *
 * Sem RPC e sem `count(*) filter`: o PostgREST não expõe agregação condicional,
 * e criar uma função de banco para isto seria uma peça a mais para manter. A
 * consulta traz só os carimbos (seis colunas, sem PII) e conta em memória, com
 * teto — acima dele a resposta diz que é parcial em vez de mentir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { progresso, taxasDaCampanha, type ContagemDaCampanha } from "@/lib/campanhas/metricas";
import { agregarResultadoComercial } from "@/lib/campanhas/resultado-comercial";
import { buscaEmLotes } from "@/lib/supabase/em-lotes";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Teto de linhas lidas por chamada. Acima disso a resposta se declara parcial. */
const TETO = 20_000;
const PAGINA = 1000;

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const supabase = await createClient();
  type Linha = {
    id: string;
    contact_id: string;
    status: string;
    eligibility_status: string;
    sent_at: string | null;
    delivered_at: string | null;
    read_at: string | null;
    replied_at: string | null;
    opted_out_at: string | null;
  };
  // Página por keyset até a página VAZIA: o PostgREST corta em `max_rows` sem
  // avisar, e um `.limit(20000)` só devolvia as primeiras mil pessoas — o funil
  // de uma campanha maior saía menor do que foi, com `parcial: false`.
  const linhas: Linha[] = [];
  let ultimoId: string | null = null;
  while (linhas.length < TETO) {
    let consulta = supabase
      .from("campaign_recipients")
      .select(
        "id, contact_id, status, eligibility_status, sent_at, delivered_at, read_at, replied_at, opted_out_at",
      )
      .eq("organization_id", authz.org.orgId)
      .eq("campaign_id", id)
      .order("id", { ascending: true })
      .limit(PAGINA);
    if (ultimoId) consulta = consulta.gt("id", ultimoId);
    const { data, error } = await consulta;
    if (error) return fail("internal_error", error.message, 500, { requestId });
    const lote = (data ?? []) as unknown as Linha[];
    if (lote.length === 0) break;
    linhas.push(...lote);
    ultimoId = lote[lote.length - 1]!.id;
  }

  if (linhas.length === 0) {
    // Zero linhas pode ser campanha não preparada OU campanha de outra
    // organização. As duas respondem igual de propósito: a segunda não deve
    // revelar que existe.
    const { data: existe } = await supabase
      .from("campaigns")
      .select("id")
      .eq("organization_id", authz.org.orgId)
      .eq("id", id)
      .maybeSingle();
    if (!existe) {
      return fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
    }
  }

  const c: ContagemDaCampanha = {
    total: linhas.length,
    // Quem recebeu e DEPOIS pediu para parar vira `excluded`, mas estava na
    // lista: tirá-lo daqui encolheria a campanha a cada descadastro.
    elegiveis: linhas.filter((l) => l.eligibility_status === "eligible" || l.sent_at !== null).length,
    excluidos: linhas.filter((l) => l.eligibility_status === "excluded" && l.sent_at === null).length,
    pendentes: linhas.filter((l) => l.status === "pending").length,
    naFila: linhas.filter((l) => l.status === "queued").length,
    enviando: linhas.filter((l) => l.status === "sending").length,
    enviados: linhas.filter((l) => l.sent_at !== null).length,
    entregues: linhas.filter((l) => l.delivered_at !== null).length,
    lidos: linhas.filter((l) => l.read_at !== null).length,
    responderam: linhas.filter((l) => l.replied_at !== null).length,
    falharam: linhas.filter((l) => l.status === "failed").length,
    cancelados: linhas.filter((l) => l.status === "cancelled").length,
    optOut: linhas.filter((l) => l.opted_out_at !== null).length,
  };

  const enviados = linhas
    .filter((l) => l.sent_at !== null)
    .map((l) => ({ contact_id: l.contact_id, sent_at: l.sent_at as string }));
  const ids = [...new Set(enviados.map((e) => e.contact_id))];

  let consultas: Array<{ contact_id: string | null; status: string; created_at: string }> = [];
  let vendas: Array<{
    contact_id: string | null;
    status: string;
    closed_at: string | null;
    value_cents: number | null;
  }> = [];
  if (ids.length > 0) {
    const agenda = await buscaEmLotes(ids, async (lote) => {
      const { data: pagina, error: erro } = await supabase
        .from("calendar_appointments")
        .select("contact_id, status, created_at")
        .eq("organization_id", authz.org.orgId)
        .in("contact_id", lote);
      return { data: pagina, error: erro };
    });
    if (agenda.error) return fail("internal_error", agenda.error.message, 500, { requestId });
    consultas = (agenda.data ?? []) as typeof consultas;

    const ganhos = await buscaEmLotes(ids, async (lote) => {
      const { data: pagina, error: erro } = await supabase
        .from("crm_leads")
        .select("contact_id, status, closed_at, value_cents")
        .eq("organization_id", authz.org.orgId)
        .eq("status", "won")
        .in("contact_id", lote);
      return { data: pagina, error: erro };
    });
    if (ganhos.error) return fail("internal_error", ganhos.error.message, 500, { requestId });
    vendas = (ganhos.data ?? []) as typeof vendas;
  }

  return ok(
    {
      contagem: c,
      taxas: taxasDaCampanha(c),
      progresso: progresso(c),
      comercial: agregarResultadoComercial(enviados, consultas, vendas),
      parcial: linhas.length >= TETO,
    },
    { requestId },
  );
}
