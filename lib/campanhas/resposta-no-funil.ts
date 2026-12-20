/**
 * Depois que a resposta foi carimbada: o card vai para o funil da campanha
 * (movendo o aberto, sem duplicar) e a conversa/card ganham o atendente
 * configurado.
 *
 * Falha aqui não desfaz o `replied_at`: a métrica de resposta já está gravada,
 * e o handler devolve erro para o drain tentar de novo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { logger } from "@/lib/logger";
import { marcaDaOrigem, ORIGEM_CAMPANHA } from "./origem-do-lead";
import { escolherAtendenteDaResposta } from "./atribuicao-da-resposta";
import { decidirCardDaResposta, type CardAberto } from "./destino-da-resposta";
import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";

export interface ResumoDoDestinoDaResposta {
  acao: "manter" | "mover" | "criar" | "nada";
  leadId: string | null;
  atendenteId: string | null;
}

async function primeiraEtapa(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
): Promise<string | null> {
  const { data } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as { id?: string } | null)?.id ?? null;
}

async function funilPadrao(
  db: SupabaseClient,
  organizationId: string,
): Promise<{ pipelineId: string; stageId: string } | null> {
  const { data: funil } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();
  const pipelineId = (funil as { id?: string } | null)?.id;
  if (!pipelineId) return null;
  const stageId = await primeiraEtapa(db, organizationId, pipelineId);
  if (!stageId) return null;
  return { pipelineId, stageId };
}

async function posicaoNoFimDaEtapa(
  db: SupabaseClient,
  organizationId: string,
  stageId: string,
): Promise<number> {
  const { data } = await db
    .from("crm_leads")
    .select("position_in_stage")
    .eq("organization_id", organizationId)
    .eq("stage_id", stageId)
    .eq("status", "open")
    .order("position_in_stage", { ascending: false })
    .limit(1)
    .maybeSingle();
  const atual = (data as { position_in_stage?: number } | null)?.position_in_stage;
  return typeof atual === "number" ? atual + 1000 : 1000;
}

export async function aplicarDestinoDaRespostaDaCampanha(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    contactId: string;
    conversationId: string | null;
    campaignId: string;
  },
): Promise<ResumoDoDestinoDaResposta> {
  const { organizationId, contactId, conversationId, campaignId } = entrada;

  const { data: campanha, error: erroCampanha } = await admin
    .from("campaigns")
    .select(
      "id, name, pipeline_id, stage_id, reply_assignment_mode, reply_assignee_user_id, reply_assignee_user_ids, reply_round_robin_cursor",
    )
    .eq("organization_id", organizationId)
    .eq("id", campaignId)
    .maybeSingle();
  if (erroCampanha) throw new Error(`destino da resposta: campanha — ${erroCampanha.message}`);
  if (!campanha) return { acao: "nada", leadId: null, atendenteId: null };

  const c = campanha as {
    id: string;
    name: string;
    pipeline_id: string | null;
    stage_id: string | null;
    reply_assignment_mode: "specific" | "round_robin" | null;
    reply_assignee_user_id: string | null;
    reply_assignee_user_ids: string[] | null;
    reply_round_robin_cursor: number | null;
  };

  let pipelineId = c.pipeline_id;
  let stageId = c.stage_id;
  if (!pipelineId) {
    const padrao = await funilPadrao(admin, organizationId);
    if (!padrao) return { acao: "nada", leadId: null, atendenteId: null };
    pipelineId = padrao.pipelineId;
    stageId = padrao.stageId;
  } else if (!stageId) {
    stageId = await primeiraEtapa(admin, organizationId, pipelineId);
  }
  if (!pipelineId || !stageId) return { acao: "nada", leadId: null, atendenteId: null };

  const { data: cards, error: erroCards } = await admin
    .from("crm_leads")
    .select("id, pipeline_id, updated_at, source, source_metadata")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open");
  if (erroCards) throw new Error(`destino da resposta: cards — ${erroCards.message}`);

  const decisao = decidirCardDaResposta((cards ?? []) as CardAberto[], pipelineId);
  const marca = marcaDaOrigem({
    campanhaId: c.id,
    nome: c.name,
    pipelineId,
    stageId,
  });

  let leadId: string | null = null;
  let acao: ResumoDoDestinoDaResposta["acao"] = decisao.acao;

  if (decisao.acao === "criar") {
    if (!conversationId) return { acao: "nada", leadId: null, atendenteId: null };
    const nascimento = await garantirLeadDaConversa(admin, {
      organizationId,
      contactId,
      conversationId,
      nomeDoContato: null,
    });
    if (nascimento.criado) {
      leadId = nascimento.leadId;
    } else if (nascimento.motivo === "ja_existe") {
      // A pós-entrada chegou primeiro e o card nasceu. Relê e segue como manter/mover.
      const { data: aberto } = await admin
        .from("crm_leads")
        .select("id, pipeline_id, updated_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .eq("status", "open");
      const deNovo = decidirCardDaResposta((aberto ?? []) as CardAberto[], pipelineId);
      if (deNovo.acao === "criar") return { acao: "nada", leadId: null, atendenteId: null };
      leadId = deNovo.leadId;
      acao = deNovo.acao;
    } else {
      return { acao: "nada", leadId: null, atendenteId: null };
    }
  } else {
    leadId = decisao.leadId;
  }

  if (!leadId) return { acao: "nada", leadId: null, atendenteId: null };

  if (acao === "mover") {
    const posicao = await posicaoNoFimDaEtapa(admin, organizationId, stageId);
    const { error: erroMove } = await admin
      .from("crm_leads")
      .update({
        pipeline_id: pipelineId,
        stage_id: stageId,
        position_in_stage: posicao,
        source: marca.source,
        source_metadata: marca.source_metadata,
        updated_at: new Date().toISOString(),
      })
      .eq("organization_id", organizationId)
      .eq("id", leadId)
      .eq("status", "open");
    if (erroMove) throw new Error(`destino da resposta: mover — ${erroMove.message}`);
    await emitLeadActivity(admin, {
      organizationId,
      leadId,
      contactId,
      type: "stage_changed",
      sourceModule: "campanha.resposta",
      sourceId: campaignId,
      actor: { type: "webhook_source", id: "canal-inbound" },
      reason: "Respondeu a campanha e o card aberto foi para o funil de destino",
      payload: { campaign_id: campaignId, pipeline_id: pipelineId, stage_id: stageId },
    });
  } else {
    const atual = ((cards ?? []) as Array<{ id: string; source_metadata?: unknown }>).find(
      (l) => l.id === leadId,
    );
    const metaAtual =
      atual?.source_metadata && typeof atual.source_metadata === "object" && !Array.isArray(atual.source_metadata)
        ? (atual.source_metadata as Record<string, unknown>)
        : {};
    await admin
      .from("crm_leads")
      .update({
        source: ORIGEM_CAMPANHA,
        source_metadata: { ...metaAtual, ...marca.source_metadata },
        updated_at: new Date().toISOString(),
      })
      .eq("organization_id", organizationId)
      .eq("id", leadId);
    await emitLeadActivity(admin, {
      organizationId,
      leadId,
      contactId,
      type: "note",
      sourceModule: "campanha.resposta",
      sourceId: campaignId,
      actor: { type: "webhook_source", id: "canal-inbound" },
      reason: "Respondeu a campanha",
      payload: { campaign_id: campaignId },
    });
  }

  const escolha = escolherAtendenteDaResposta({
    modo: c.reply_assignment_mode,
    atendenteId: c.reply_assignee_user_id,
    pool: c.reply_assignee_user_ids ?? [],
    cursor: c.reply_round_robin_cursor ?? 0,
  });

  let atendenteId: string | null = null;
  if (escolha) {
    atendenteId = escolha.userId;
    if (c.reply_assignment_mode === "round_robin") {
      await admin
        .from("campaigns")
        .update({ reply_round_robin_cursor: escolha.proximoCursor })
        .eq("organization_id", organizationId)
        .eq("id", campaignId);
    }
    if (conversationId) {
      const { error: erroConv } = await admin
        .from("conversations")
        .update({ assigned_to_user_id: escolha.userId })
        .eq("organization_id", organizationId)
        .eq("id", conversationId);
      if (erroConv) {
        logger.warn("destino da resposta: conversa não atribuída", {
          organization_id: organizationId,
          conversation_id: conversationId,
          error: erroConv.message.slice(0, 120),
        });
      }
    }
    await admin
      .from("crm_leads")
      .update({
        owner_user_id: escolha.userId,
        owner_kind: "user",
        updated_at: new Date().toISOString(),
      })
      .eq("organization_id", organizationId)
      .eq("id", leadId)
      .eq("status", "open");
  }

  return { acao, leadId, atendenteId };
}
