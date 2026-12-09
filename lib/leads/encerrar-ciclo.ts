/**
 * ENCERRAR CICLO — cancela a cadência pendente e leva o negócio para a etapa
 * de follow-up de eventos, no mesmo funil.
 *
 * Não apaga tarefa: o status vira `cancelled`, que a tela de Tarefas chama de
 * «Cancelada». Tarefa feita à mão fica, a menos que o id dela esteja na marca
 * `task_plan_applied` (aí ela nasceu do plano). Não confirmar é continuar o
 * ciclo: não há segunda ação.
 *
 * A etapa de destino é o nome em `organizations.settings.encerrar_ciclo.etapa`.
 * Sem isso, o nome é «Follow-up de eventos», procurado no funil do negócio.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import {
  recusaDeCamposObrigatorios,
  settingsDoFunil,
  validaCamposExigidos,
} from "@/lib/leads/campos-exigidos";
import { emitLeadActivity, stageChangeReason } from "@/lib/leads/activity-emitter";
import type { Idioma } from "@/lib/i18n/idiomas";

export const ETAPA_PADRAO_DO_CICLO = "Follow-up de eventos";

const ABERTAS = new Set(["pending", "in_progress"]);

export interface EtapaDoCiclo {
  id: string;
  name: string;
  pipeline_id: string;
  is_won: boolean;
  is_lost: boolean;
  is_archived: boolean;
}

export type CodigoDaEtapa = "etapa_ausente" | "etapa_ambigua" | "etapa_terminal";

/** O nome que a organização escolheu, ou o padrão quando o bloco não existe. */
export function nomeDaEtapaDoCiclo(settings: unknown): string {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as { encerrar_ciclo?: { etapa?: unknown } }).encerrar_ciclo
      : null;
  const nome = typeof raiz?.etapa === "string" ? raiz.etapa.trim() : "";
  return nome || ETAPA_PADRAO_DO_CICLO;
}

export function etapaDoCicloPersonalizada(settings: unknown): boolean {
  return nomeDaEtapaDoCiclo(settings) !== ETAPA_PADRAO_DO_CICLO;
}

/**
 * Uma etapa viva, do funil do negócio, com o nome pedido.
 *
 * Comparação sem caixa: «follow-up de eventos» e «Follow-up de eventos» são a
 * mesma coluna. Duas colunas com o mesmo nome não têm como escolher. Ganho e
 * perda fecham o negócio — este gesto não é isso.
 */
export function escolherEtapaDoCiclo(
  etapas: EtapaDoCiclo[],
  nome: string,
  pipelineId: string,
): { ok: true; etapa: EtapaDoCiclo } | { ok: false; codigo: CodigoDaEtapa } {
  const alvo = nome.trim().toLocaleLowerCase("pt-BR");
  const vivas = etapas.filter(
    (etapa) =>
      etapa.pipeline_id === pipelineId &&
      !etapa.is_archived &&
      etapa.name.trim().toLocaleLowerCase("pt-BR") === alvo,
  );
  if (vivas.length === 0) return { ok: false, codigo: "etapa_ausente" };
  if (vivas.length > 1) return { ok: false, codigo: "etapa_ambigua" };
  const etapa = vivas[0]!;
  if (etapa.is_won || etapa.is_lost) return { ok: false, codigo: "etapa_terminal" };
  return { ok: true, etapa };
}

export interface MarcaDeAtividade {
  type?: string;
  payload?: unknown;
}

/** Planos já aplicados neste negócio e as tarefas que eles criaram. */
export function planosETarefasDaCadencia(atividades: MarcaDeAtividade[]): {
  planoIds: string[];
  tarefaIds: string[];
} {
  const planoIds = new Set<string>();
  const tarefaIds = new Set<string>();
  for (const atividade of atividades) {
    if (atividade.type !== "task_plan_applied") continue;
    const payload =
      atividade.payload && typeof atividade.payload === "object"
        ? (atividade.payload as { plano_id?: unknown; tarefa_ids?: unknown })
        : null;
    if (!payload) continue;
    if (typeof payload.plano_id === "string" && payload.plano_id.trim()) {
      planoIds.add(payload.plano_id);
    }
    if (Array.isArray(payload.tarefa_ids)) {
      for (const id of payload.tarefa_ids) {
        if (typeof id === "string" && id) tarefaIds.add(id);
      }
    }
  }
  return { planoIds: [...planoIds], tarefaIds: [...tarefaIds] };
}

/**
 * O que ainda está aberto E nasceu de um plano.
 *
 * `done` e `cancelled` ficam. Tarefa cujo id não está na marca fica, mesmo
 * pendente: foi criada à mão. `in_progress` conta como aberta — deixar o
 * follow-up «em andamento» seria continuar o ciclo que se pediu para encerrar.
 */
export function tarefasACancelar(
  tarefas: Array<{ id: string; status: string }>,
  idsDoPlano: ReadonlySet<string>,
): string[] {
  return tarefas
    .filter((tarefa) => idsDoPlano.has(tarefa.id) && ABERTAS.has(tarefa.status))
    .map((tarefa) => tarefa.id);
}

export function jaEncerrado(
  atividades: MarcaDeAtividade[],
  mesmaEtapa: boolean,
  cancelar: readonly string[],
): boolean {
  if (!mesmaEtapa || cancelar.length > 0) return false;
  return atividades.some((atividade) => atividade.type === "cycle_closed");
}

interface LeadDoCiclo {
  id: string;
  organization_id: string;
  pipeline_id: string;
  stage_id: string;
  status: string;
  contact_id: string | null;
  updated_at: string;
  custom_fields?: unknown;
  title?: string | null;
}

export type ResultadoDoCiclo =
  | {
      ok: true;
      ja_encerrado: boolean;
      tarefas_canceladas: number;
      etapa: string;
      lead: Record<string, unknown>;
    }
  | {
      ok: false;
      status: number;
      codigo: string;
      mensagem: string;
      details?: Record<string, unknown>;
    };

export interface PedidoDeCiclo {
  organizationId: string;
  leadId: string;
  expectedUpdatedAt: string;
  actorUserId: string;
  idioma: Idioma;
  requestId: string;
}

const MENSAGEM: Record<CodigoDaEtapa | "negocio_fechado" | "nao_encontrado" | "conflito", string> =
  {
    etapa_ausente:
      "Não há a etapa de destino neste funil. Crie a etapa com o nome configurado (o padrão é Follow-up de eventos) ou escolha outro nome em Tarefas › Planos.",
    etapa_ambigua: "Há mais de uma etapa com o nome de destino neste funil. Deixe só uma ativa.",
    etapa_terminal:
      "A etapa de destino é de ganho ou de perda. O encerramento do ciclo precisa de uma etapa em aberto.",
    negocio_fechado: "Só um negócio em aberto pode encerrar o ciclo.",
    nao_encontrado: "Lead não encontrado.",
    conflito: "Lead foi modificado por outro usuário. Recarregue e tente novamente.",
  };

function falha(
  status: number,
  codigo: string,
  chave: keyof typeof MENSAGEM,
  details?: Record<string, unknown>,
): ResultadoDoCiclo {
  return { ok: false, status, codigo, mensagem: MENSAGEM[chave], ...(details ? { details } : {}) };
}

/**
 * Executa o encerramento. `db` é o client de serviço: a tarefa da cadência
 * pode estar com outro responsável, e a RLS de `crm_tasks` só deixaria o
 * agente cancelar a que é dele. A organização vem da sessão, nunca do body, e
 * a rota só chama isto depois de o client de sessão ter visto o negócio.
 */
export async function encerrarCiclo(
  db: SupabaseClient,
  pedido: PedidoDeCiclo,
): Promise<ResultadoDoCiclo> {
  const { organizationId, leadId } = pedido;

  const organizacao = await db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (organizacao.error)
    return {
      ok: false,
      status: 500,
      codigo: "internal_error",
      mensagem: organizacao.error.message,
    };

  const leadRes = await db
    .from("crm_leads")
    .select("*")
    .eq("id", leadId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (leadRes.error)
    return { ok: false, status: 500, codigo: "internal_error", mensagem: leadRes.error.message };
  const lead = leadRes.data as LeadDoCiclo | null;
  if (!lead) return falha(404, "not_found", "nao_encontrado");
  if (lead.status !== "open") return falha(422, "validation_failed", "negocio_fechado");

  const nome = nomeDaEtapaDoCiclo((organizacao.data as { settings?: unknown } | null)?.settings);
  const etapasRes = await db
    .from("crm_stages")
    .select("id, name, pipeline_id, is_won, is_lost, is_archived")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", lead.pipeline_id);
  if (etapasRes.error)
    return { ok: false, status: 500, codigo: "internal_error", mensagem: etapasRes.error.message };

  const escolha = escolherEtapaDoCiclo(
    (etapasRes.data ?? []) as EtapaDoCiclo[],
    nome,
    lead.pipeline_id,
  );
  if (!escolha.ok) return falha(422, "validation_failed", escolha.codigo, { etapa: nome });
  const etapa = escolha.etapa;

  const atividadesRes = await db
    .from("crm_lead_activities")
    .select("type, payload")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId)
    .in("type", ["task_plan_applied", "cycle_closed"])
    .limit(200);
  if (atividadesRes.error) {
    return {
      ok: false,
      status: 500,
      codigo: "internal_error",
      mensagem: atividadesRes.error.message,
    };
  }
  const atividades = (atividadesRes.data ?? []) as MarcaDeAtividade[];
  const { planoIds, tarefaIds } = planosETarefasDaCadencia(atividades);

  const tarefasRes = await db
    .from("crm_tasks")
    .select("id, status")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId);
  if (tarefasRes.error)
    return { ok: false, status: 500, codigo: "internal_error", mensagem: tarefasRes.error.message };
  const cancelar = tarefasACancelar(
    (tarefasRes.data ?? []) as Array<{ id: string; status: string }>,
    new Set(tarefaIds),
  );

  const mesmaEtapa = lead.stage_id === etapa.id;
  if (jaEncerrado(atividades, mesmaEtapa, cancelar)) {
    return {
      ok: true,
      ja_encerrado: true,
      tarefas_canceladas: 0,
      etapa: etapa.name,
      lead: lead as unknown as Record<string, unknown>,
    };
  }

  if (!mesmaEtapa) {
    const settings = await settingsDoFunil(db, lead.pipeline_id);
    const veredito = validaCamposExigidos({
      lead: lead as unknown as Record<string, unknown>,
      settingsDoFunil: settings,
      destino: { stageId: etapa.id, desfecho: null },
    });
    if (veredito.faltando.length > 0) {
      const recusa = recusaDeCamposObrigatorios(veredito.faltando, pedido.idioma);
      return {
        ok: false,
        status: 422,
        codigo: recusa.codigo,
        mensagem: recusa.mensagem,
        details: { faltando: veredito.faltando },
      };
    }
  }

  let moved = false;
  if (!mesmaEtapa) {
    const topo = await db
      .from("crm_leads")
      .select("position_in_stage")
      .eq("organization_id", organizationId)
      .eq("stage_id", etapa.id)
      .order("position_in_stage", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (topo.error)
      return { ok: false, status: 500, codigo: "internal_error", mensagem: topo.error.message };
    const maxima = (topo.data as { position_in_stage?: number | null } | null)?.position_in_stage;
    const posicao = maxima === null || maxima === undefined ? 1000 : Number(maxima) + 1000;

    const atualizado = await db
      .from("crm_leads")
      .update({
        stage_id: etapa.id,
        position_in_stage: posicao,
        updated_at: new Date().toISOString(),
      })
      .eq("id", leadId)
      .eq("organization_id", organizationId)
      .eq("updated_at", pedido.expectedUpdatedAt)
      .select("id")
      .maybeSingle();
    if (atualizado.error) {
      return {
        ok: false,
        status: 500,
        codigo: "internal_error",
        mensagem: atualizado.error.message,
      };
    }
    if (!atualizado.data) return falha(409, "lead_stage_changed_concurrent", "conflito");
    moved = true;
  }

  let tarefasCanceladas = 0;
  if (cancelar.length > 0) {
    const cancelamento = await db
      .from("crm_tasks")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .in("id", cancelar)
      .eq("organization_id", organizationId)
      .eq("lead_id", leadId)
      .in("status", ["pending", "in_progress"])
      .select("id");
    if (cancelamento.error) {
      return {
        ok: false,
        status: 500,
        codigo: "internal_error",
        mensagem: cancelamento.error.message,
      };
    }
    tarefasCanceladas = (cancelamento.data ?? []).length;
  }

  const deOnde = moved
    ? ((await db.from("crm_stages").select("name").eq("id", lead.stage_id).maybeSingle()).data as {
        name?: string;
      } | null)
    : null;

  const gravada = await emitLeadActivity(db, {
    organizationId,
    leadId,
    contactId: lead.contact_id,
    type: "cycle_closed",
    sourceModule: "crm",
    sourceId: leadId,
    actor: { type: "user", id: pedido.actorUserId },
    reason: `Ciclo encerrado. ${tarefasCanceladas} tarefa(s) da cadência cancelada(s). Destino: ${etapa.name}.`,
    payload: {
      plano_ids: planoIds,
      tarefas_canceladas: tarefasCanceladas,
      from_stage_id: lead.stage_id,
      to_stage_id: etapa.id,
      etapa: etapa.name,
    },
  });
  if (!gravada.ok) {
    return { ok: false, status: 500, codigo: "internal_error", mensagem: gravada.error ?? "falha" };
  }

  if (moved) {
    const mudanca = await emitLeadActivity(db, {
      organizationId,
      leadId,
      contactId: lead.contact_id,
      type: "stage_changed",
      sourceModule: "crm",
      sourceId: leadId,
      actor: { type: "user", id: pedido.actorUserId },
      reason: stageChangeReason(deOnde?.name ?? null, etapa.name),
      payload: {
        from_stage_id: lead.stage_id,
        to_stage_id: etapa.id,
        pipeline_id: lead.pipeline_id,
        origem: "encerrar_ciclo",
      },
    });
    if (!mudanca.ok) {
      logger.warn("encerrar_ciclo_sem_stage_changed", {
        organization_id: organizationId,
        lead_id: leadId,
        error: mudanca.error,
      });
    }

    const evento = await db.rpc("emit_event", {
      p_event_type: "lead.stage_changed",
      p_entity_kind: "crm_lead",
      p_entity_id: leadId,
      p_payload: {
        from_stage_id: lead.stage_id,
        to_stage_id: etapa.id,
        status: lead.status,
        origem: "encerrar_ciclo",
      },
      p_metadata: { request_id: pedido.requestId, actor_user_id: pedido.actorUserId },
      p_organization_id: organizationId,
    });
    if (evento.error) {
      logger.warn("encerrar_ciclo_sem_evento", {
        organization_id: organizationId,
        lead_id: leadId,
        error: evento.error.message,
      });
    }
  }

  await audit({
    action: "lead.cycle_closed",
    actorUserId: pedido.actorUserId,
    organizationId,
    resourceType: "crm_lead",
    resourceId: leadId,
    requestId: pedido.requestId,
    metadata: {
      from_stage_id: lead.stage_id,
      to_stage_id: etapa.id,
      tarefas_canceladas: tarefasCanceladas,
      planos: planoIds.length,
    },
  });

  const fresco = await db
    .from("crm_leads")
    .select("*")
    .eq("id", leadId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  return {
    ok: true,
    ja_encerrado: false,
    tarefas_canceladas: tarefasCanceladas,
    etapa: etapa.name,
    lead: (fresco.data ?? lead) as Record<string, unknown>,
  };
}
