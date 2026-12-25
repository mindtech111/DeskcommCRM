/**
 * Uma RODADA de campanha: no máximo um envio por NÚMERO, e só se o ritmo
 * permitir.
 *
 * ═══ Por que um por número, e não um lote ═══
 *
 * O ritmo é o produto. Quem dispara 500 de uma vez queima o número, e número
 * queimado não volta em dias — volta em semanas de warm-up, com o cliente sem
 * canal. A rodada pergunta ao motor de pacing (o MESMO do agente, não um espelho)
 * se pode enviar AGORA, envia um, registra no `pacing_ledger`, e acabou. A
 * cadência real é a do cron × a do throttle, o que for mais lento.
 *
 * Um por NÚMERO e não um por instalação: duas conexões diferentes não disputam
 * ritmo entre si — o `pacing_ledger` é por `channel_session_id` —, e serializar
 * tudo faria a campanha de um cliente esperar a do outro.
 *
 * ═══ Por que o motor de pacing do AGENTE ═══
 *
 * `lib/automation/throttle.ts` espaça por um `Map` de módulo (não sobrevive a
 * restart nem a dois processos) e o cap diário dele lê `channel_session_warmup`,
 * tabela sem escritor — o ramo nunca dispara (medido; está escrito no cabeçalho
 * de lá). Campanha é exatamente o caso que estoura número: precisa do contador
 * real (`pacing_ledger`) e do mesmo lock por número que a cadeia de envio usa,
 * para campanha e agente não furarem o ritmo um do outro.
 *
 * ═══ Por que a rodada vazia não audita ═══
 *
 * Regra do `CLAUDE.md`: rodada de cron que não fez nada NÃO é mutação. Numa
 * instalação sem campanha rodando, auditar cada tique encheria o audit log — foi
 * o achado 17 do mapa de jornadas (95% do audit log de uma VPS era batida de
 * cron vazia).
 *
 * Nunca lança para o cron: uma campanha quebrada não pode derrubar a rodada.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { decidePacing, dayStartInTz } from "@/lib/agent-engine/pacing/engine";
import { loadChannelKnobs, loadPacingState, recordSend } from "@/lib/agent-engine/pacing/store";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { logger } from "@/lib/logger";
import { OrgNaoOperanteError, STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";

import { canalExigeTemplate } from "@/lib/channels/exige-template";
import { temRiscoDeBan } from "@/lib/channels/risco-de-ban";
import { folgaDaContaOficial } from "@/lib/channels/limite-oficial";

import {
  classificarFalhaDeDisparo,
  FUSO_DO_LIMITE_DIARIO,
  idiomaDoTemplate,
  interpolarValoresDoTemplate,
  limiteDiarioEfetivo,
  MAX_TENTATIVAS,
  MOTIVO_FORA_DA_CAMPANHA,
  valoresDoTemplateComoTexto,
  vinteEQuatroHorasDepois,
} from "./disparo-oficial";
import { aplicarRecusaQueChegouAntes } from "./falha-oficial";
import { pausarPorFalha, pausarSeRepetirAFalha } from "./pausa-por-falha";
import { CODIGO_RECUSA_DE_MARKETING, registrarRecusaDeMarketing } from "./recusa-de-marketing";
import { textoDoModelo } from "./texto-do-modelo";
import { motivoParaExcluir, recusouMarketing, statusDaSaida } from "./elegibilidade";
import { hashDoEndereco } from "./exclusoes";
import { renderizar } from "./renderizador";
import { escolherNumero, poolDaCampanha, type NumeroDisponivel } from "./rodizio";
import { podeMandarAgora, type RitmoDaCampanha } from "./ritmo";
import { emEsperaDaPlataforma, esperarAPlataforma } from "./ritmo-da-plataforma";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { TEXTO_DA_EXCLUSAO } from "./tipos";

export interface ResultadoDaRodada {
  /** Mensagens que saíram de fato. */
  enviadas: number;
  /** Destinatários marcados como excluídos nesta rodada (veto revalidado). */
  pulados: number;
  /** Campanhas que terminaram. */
  concluidas: number;
  /** Campanhas agendadas que viraram `running` porque a hora chegou. */
  promovidas: number;
  detalhe: string;
}

const VAZIA: ResultadoDaRodada = {
  enviadas: 0,
  pulados: 0,
  concluidas: 0,
  promovidas: 0,
  detalhe: "nada_a_fazer",
};

/** Teto de números atendidos por rodada — a rodada é de um minuto, não de um dia. */
const NUMEROS_POR_RODADA = 10;

/** Teto de agendadas promovidas por rodada: a sobra vira `running` no minuto seguinte. */
const PROMOVIDAS_POR_RODADA = 100;

interface CampanhaRow {
  id: string;
  organization_id: string;
  /** O número PRINCIPAL. O pool efetivo inclui os vinculados (migration 0377). */
  channel_session_id: string;
  name: string;
  message_body: string | null;
  content_version: number;
  intervalo_segundos: number | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;
  teto_diario: number | null;
  teto_horario: number | null;
  meta_template_name: string | null;
  meta_template_language: string | null;
  meta_template_values: unknown;
  daily_limit: number | null;
  audience_filter: unknown;
}

const COLUNAS_DA_CAMPANHA =
  "id, organization_id, channel_session_id, name, message_body, content_version, " +
  "intervalo_segundos, janela_inicio_hora, janela_fim_hora, teto_diario, teto_horario, " +
  "meta_template_name, meta_template_language, meta_template_values, daily_limit, audience_filter";

/**
 * O status da organização embutido com `!inner` no `select`, e filtrado na
 * própria consulta (`organizations.status`): o corte sai no banco, ANTES do
 * `limit`. Filtrar só em memória deixaria a campanha da org parada ocupar a
 * janela — ela nunca conclui, e a ordem por `started_at` a mantém no topo. Nunca
 * se trafega a lista de ids das paradas numa `in (...)` da URL: ela cresce sem
 * teto e corta em `max_rows` sem aviso (issue #2015).
 */
const COLUNAS_DA_CAMPANHA_COM_EMBED = `${COLUNAS_DA_CAMPANHA}, organizations:organization_id!inner(status)`;

export async function rodarUmaRodadaDeCampanha(
  admin: SupabaseClient,
  agora: Date = new Date(),
): Promise<ResultadoDaRodada> {
  // Organização que não OPERA (suspensa, redigida ou arquivada) não dispara
  // campanha: disparo em massa custa ao dono da instalação e sai para fora. A
  // régua é a única do produto, `lib/organizacao/operante.ts`. O comentário que
  // morava aqui dizia que `= 'suspended'` era "a mesma decisão da fila do
  // agente"; a fila nunca filtrou status (o `CLAIM_SQL` de
  // `lib/agent-engine/queue/queue.ts` não olha `organizations`), e quem fecha a
  // fila é `fn_suspender_organizacao`, que falha os jobs pendentes.
  const promovidas = await promoverAgendadas(admin, agora);

  const { data: campanhas, error: falhaDaBusca } = await admin
    .from("campaigns")
    .select(COLUNAS_DA_CAMPANHA_COM_EMBED)
    .eq("status", "running")
    .eq("organizations.status", STATUS_OPERANTE)
    .order("started_at", { ascending: true })
    .limit(NUMEROS_POR_RODADA * 3);
  if (falhaDaBusca) {
    // Sem isto a falha virava "nada_a_fazer": indistinguível de rodada vazia.
    logger.warn("[campanha] busca das campanhas em andamento falhou", { motivo: falhaDaBusca.message });
    return { ...VAZIA, promovidas, detalhe: "busca_falhou" };
  }
  // `as unknown as`: a lista de colunas é montada por concatenação, e o tipo
  // gerado do PostgREST só sabe inferir literal — o mesmo caminho que
  // `lib/asaas/*` já usa para tabela que ainda não está em `database.types.ts`.
  // ponytail: o `ehOperante` aqui é cinto — o banco já cortou; ele só segura o
  // dia em que alguém tirar o filtro da consulta.
  const emExecucao = ((campanhas ?? []) as unknown as Array<
    CampanhaRow & { organizations?: { status?: string | null } | Array<{ status?: string | null }> | null }
  >).filter((campanha) => ehOperante(statusDaOrgEmbutida(campanha.organizations)));
  if (emExecucao.length === 0) {
    return promovidas > 0 ? { ...VAZIA, promovidas, detalhe: "promovidas" } : VAZIA;
  }

  const numerosAtendidos = new Set<string>();
  const total: ResultadoDaRodada = { ...VAZIA, promovidas, detalhe: "" };
  const detalhes: string[] = [];

  for (const campanha of emExecucao) {
    // Um número, uma mensagem por rodada. A campanha mais antiga do número ganha
    // a vez: sem isso, a última criada poderia monopolizar a fila para sempre.
    if (numerosAtendidos.has(campanha.channel_session_id)) continue;
    if (numerosAtendidos.size >= NUMEROS_POR_RODADA) break;

    try {
      const r = await rodarUmaCampanha(admin, campanha, agora);
      total.enviadas += r.enviadas;
      total.pulados += r.pulados;
      total.concluidas += r.concluidas;
      detalhes.push(`${campanha.id.slice(0, 8)}:${r.detalhe}`);
      // Só ocupa o número quem o usou ou levou um veto que é DELE (canal, conta,
      // plataforma): a campanha seguinte receberia o mesmo veto. Quem parou pelo
      // próprio ritmo deixa o número livre — senão a campanha que já bateu o
      // limite do dia prende todas as outras do mesmo número até amanhã.
      if (r.concluidas === 0 && !r.numeroLivre) numerosAtendidos.add(campanha.channel_session_id);
    } catch (err) {
      const motivo = err instanceof Error ? err.message : String(err);
      logger.warn("[campanha] rodada falhou", { campanha: campanha.id, motivo });
      detalhes.push(`${campanha.id.slice(0, 8)}:erro`);
      numerosAtendidos.add(campanha.channel_session_id);
    }
  }

  total.detalhe = detalhes.join(" ") || "nada_a_fazer";
  return total;
}

/**
 * `scheduled` cuja hora chegou vira `running` — só de org operante, em dois
 * passos limitados. O PostgREST filtra por recurso EMBUTIDO, e um `update` não
 * embute: `organizations.status` ali ou dá erro ou não corta nada. Por isso:
 * (a) escolhe os ids no banco, com o embed `!inner` e o corte antes do
 * `limit`; (b) promove só esses ids, e só se ainda estão `scheduled` (outra
 * rodada concorrente não promove duas vezes). A lista que vai na URL é a das
 * campanhas a promover, com teto — nunca a das orgs paradas, que não tem teto.
 */
async function promoverAgendadas(
  admin: SupabaseClient,
  agora: Date,
): Promise<number> {
  const { data: vencidas, error: falhaDaEscolha } = await admin
    .from("campaigns")
    .select("id, organizations:organization_id!inner(status)")
    .eq("status", "scheduled")
    .lte("scheduled_at", agora.toISOString())
    .eq("organizations.status", STATUS_OPERANTE)
    .order("scheduled_at", { ascending: true })
    .limit(PROMOVIDAS_POR_RODADA);
  if (falhaDaEscolha) {
    logger.warn("[campanha] promoção de agendadas falhou", { motivo: falhaDaEscolha.message });
    return 0;
  }
  const ids = ((vencidas ?? []) as Array<{ id: string }>).map((c) => c.id);
  if (ids.length === 0) return 0;
  // O início é o da PRIMEIRA vez: a campanha pausada e reagendada mantém o dela.
  await admin
    .from("campaigns")
    .update({ started_at: agora.toISOString() })
    .in("id", ids)
    .eq("status", "scheduled")
    .is("started_at", null);
  const { data, error } = await admin
    .from("campaigns")
    .update({ status: "running" })
    .in("id", ids)
    .eq("status", "scheduled")
    .select("id");
  if (error) {
    logger.warn("[campanha] promoção de agendadas falhou", { motivo: error.message });
    return 0;
  }
  return (data ?? []).length;
}

interface DestinatarioRow {
  id: string;
  contact_id: string;
  recipient_address: string | null;
  rendered_body: string | null;
  attempt_count?: number | null;
  contacts: {
    id: string;
    name: string | null;
    display_name: string | null;
    phone_number: string | null;
    is_blocked: boolean;
    is_personal: boolean;
    is_anonymized: boolean;
    consent: unknown;
  } | null;
}

async function rodarUmaCampanha(
  admin: SupabaseClient,
  campanha: CampanhaRow,
  agora: Date,
): Promise<{
  enviadas: number;
  pulados: number;
  concluidas: number;
  detalhe: string;
  /** A espera é só desta campanha: outra do mesmo número pode ter a vez. */
  numeroLivre?: boolean;
}> {
  const { data: fila } = await admin
    .from("campaign_recipients")
    .select(
      "id, contact_id, recipient_address, rendered_body, attempt_count, " +
        "contacts(id, name, display_name, phone_number, is_blocked, is_personal, is_anonymized, consent)",
    )
    .eq("campaign_id", campanha.id)
    .eq("status", "pending")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${agora.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(1);
  const alvo = (fila ?? [])[0] as DestinatarioRow | undefined;

  if (!alvo) {
    // Nada pendente AGORA não é o mesmo que nada pendente: pode haver gente
    // esperando `next_attempt_at`. Só conclui quem não tem mais nenhum em voo.
    const { count } = await admin
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campanha.id)
      .in("status", ["pending", "queued", "sending"]);
    if ((count ?? 0) > 0) {
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "aguardando", numeroLivre: true };
    }

    const { data } = await admin
      .from("campaigns")
      .update({ status: "completed", completed_at: agora.toISOString() })
      .eq("id", campanha.id)
      .eq("status", "running")
      .select("id");
    return {
      enviadas: 0,
      pulados: 0,
      concluidas: (data ?? []).length,
      detalhe: (data ?? []).length > 0 ? "concluida" : "ja_concluida",
    };
  }

  // ─── Os vetos por PESSOA, revalidados ───
  // Vêm ANTES do ritmo de propósito: pular não gasta janela de envio, e uma fila
  // cheia de bloqueados não pode consumir o teto diário do número. E são
  // revalidados porque entre a preparação e agora a pessoa pode ter pedido para
  // parar — honrar o pedido com um dia de atraso é o mesmo que não honrar.
  const contato = alvo.contacts;
  const motivo = motivoParaExcluir({
    contactId: alvo.contact_id,
    telefone: contato?.phone_number ?? alvo.recipient_address,
    bloqueado: !!contato?.is_blocked,
    pessoal: !!contato?.is_personal,
    anonimizado: !!contato?.is_anonymized,
    recusouMarketing: recusouMarketing(contato?.consent),
  });
  if (motivo) {
    await admin
      .from("campaign_recipients")
      .update({
        status: statusDaSaida(motivo),
        eligibility_status: "excluded",
        exclusion_reason: motivo,
        opted_out_at: motivo === "opt_out" ? agora.toISOString() : null,
      })
      .eq("id", alvo.id)
      .eq("status", "pending");
    return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: `pulado:${motivo}` };
  }

  // A lista de exclusão da operação, revalidada AQUI e não só na preparação:
  // ela pode ter crescido depois do snapshot, e o ponto dela é impedir o envio.
  const enderecoAtual = (contato?.phone_number ?? alvo.recipient_address ?? "").trim();
  if (enderecoAtual !== "") {
    const { data: suprimido } = await admin
      .from("campaign_suppressions")
      .select("id")
      .eq("organization_id", campanha.organization_id)
      .eq("recipient_address_hash", hashDoEndereco(enderecoAtual))
      .maybeSingle();
    if (suprimido) {
      await admin
        .from("campaign_recipients")
        .update({
          status: "skipped",
          eligibility_status: "excluded",
          exclusion_reason: "suprimido",
        })
        .eq("id", alvo.id)
        .eq("status", "pending");
      return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: "pulado:suprimido" };
    }
  }

  // ─── O ritmo da CAMPANHA, que vale para ela inteira ───
  //
  // Antes do rodízio de propósito: o intervalo e o teto da campanha somam TODOS
  // os números dela. Quem quer que o rodízio aumente o volume deixa o ritmo da
  // campanha em branco e herda o de cada número; quem põe 60s aqui manda uma a
  // cada 60s no total, com um número ou com cinco.
  const pool = getRequestPool();
  const ritmo: RitmoDaCampanha = {
    intervaloSegundos: campanha.intervalo_segundos,
    janelaInicioHora: campanha.janela_inicio_hora,
    janelaFimHora: campanha.janela_fim_hora,
    tetoDiario: campanha.teto_diario,
    tetoHorario: campanha.teto_horario,
  };
  const numeros = await numerosDaCampanha(admin, campanha);
  // O fuso da janela da campanha é o do número PRINCIPAL: ela é uma decisão da
  // campanha, e precisa de um relógio só — três números em fusos diferentes
  // fariam a mesma campanha abrir e fechar a janela três vezes.
  const knobsDoPrincipal = await loadChannelKnobs(pool, campanha.organization_id, campanha.channel_session_id);
  // ⚠️ O estado do ritmo é lido DEPOIS dos knobs porque precisa do MESMO fuso
  // que a janela usa. Com `setUTCHours`, o "dia" virava 21h no horário de
  // Brasília — DENTRO da janela de envio —, e uma campanha que já tinha batido
  // o teto diário voltava a enviar com uma hora de janela pela frente.
  const estado = await estadoDeEnvio(admin, campanha.id, agora, knobsDoPrincipal.knobs.timezone);
  const doRitmo = podeMandarAgora(ritmo, estado, agora, knobsDoPrincipal.knobs.timezone);
  if (!doRitmo.pode) {
    // Espera não é falha, e é da CAMPANHA: não se grava nada na pessoa da vez.
    // Gravar `next_attempt_at` nela adiava um contato por minuto, trocava a
    // ordem da fila e o segurava até amanhã mesmo se o limite subisse hoje.
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `ritmo:${doRitmo.motivo}`, numeroLivre: true };
  }

  const { data: canalPrincipal } = await admin
    .from("channel_sessions")
    .select("provider")
    .eq("organization_id", campanha.organization_id)
    .eq("id", campanha.channel_session_id)
    .maybeSingle();
  const provedor = (canalPrincipal as { provider?: string | null } | null)?.provider;
  const exigeTemplate = canalExigeTemplate(provedor);
  const volumeDiario = volumeDiarioDoFiltro(campanha.audience_filter);
  const tetoDoDia = limiteDiarioEfetivo({
    dailyLimit: campanha.daily_limit,
    volumeDiario,
    exigeTemplate,
  });
  if (tetoDoDia !== null) {
    const estadoDoLimite = await estadoDeEnvio(admin, campanha.id, agora, FUSO_DO_LIMITE_DIARIO);
    if (estadoDoLimite.enviadasHoje >= tetoDoDia) {
      // Teto do dia NÃO falha a campanha: o destinatário continua pendente e o
      // envio volta sozinho à meia-noite de São Paulo, ou antes, se o limite subir.
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "ritmo:limite_diario", numeroLivre: true };
    }
  }

  // O limite da CONTA oficial, somando tudo o que já saiu nas últimas 24 horas.
  const folga = await folgaDaContaOficial(admin, pool, {
    organizationId: campanha.organization_id,
    channelSessionId: campanha.channel_session_id,
    provider: provedor,
    agora,
  });
  if (folga.liberaEm) {
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "ritmo:limite_da_conta" };
  }
  if (exigeTemplate && (await emEsperaDaPlataforma(admin, campanha.id, agora))) {
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "ritmo:pedido_da_plataforma" };
  }

  // ─── O RODÍZIO: qual número fala com esta pessoa ───
  const disponiveis: NumeroDisponivel[] = [];
  const knobsPorNumero = new Map<string, Awaited<ReturnType<typeof loadChannelKnobs>>>();
  for (const sessionId of numeros) {
    const k =
      sessionId === campanha.channel_session_id
        ? knobsDoPrincipal
        : await loadChannelKnobs(pool, campanha.organization_id, sessionId);
    knobsPorNumero.set(sessionId, k);

    const { data: canal } = await admin
      .from("channel_sessions")
      .select("daily_message_limit, status, provider")
      .eq("organization_id", campanha.organization_id)
      .eq("id", sessionId)
      .maybeSingle();
    const linha = canal as {
      daily_message_limit: number | null;
      status: string;
      provider: string | null;
    } | null;
    // Número fora do ar não entra no rodízio: mandar por ele seria fabricar uma
    // mensagem presa em `sending` que o recovery depois marca como falha.
    if (!linha || linha.status !== "WORKING") continue;

    const estadoDoNumero = await loadPacingState(pool, campanha.organization_id, sessionId, {
      now: agora,
      timezone: k.knobs.timezone,
      numberActivatedAt: k.numberActivatedAt,
    });
    // Aquecimento e teto do número existem para o número não ser BANIDO. No canal
    // oficial quem limita é a plataforma (nível da conta, acima), e aplicá-los
    // aqui prendia um número novo em 20 mensagens por dia.
    const banRisk = temRiscoDeBan(linha.provider);
    const decisao = decidePacing({
      now: agora,
      knobs: k.knobs,
      state: estadoDoNumero,
      crmDailyLimit: linha.daily_message_limit ?? null,
      banRisk,
    });
    disponiveis.push({
      sessionId,
      folgaDoDia:
        !banRisk || linha.daily_message_limit === null
          ? null
          : Math.max(0, linha.daily_message_limit - estadoDoNumero.sentToday),
      podeAgora: decisao.allow,
      ultimoEnvio: estadoDoNumero.lastSentAt,
    });
  }

  const escolha = escolherNumero(disponiveis, await numeroDoHistorico(admin, campanha, alvo.contact_id));
  if (!escolha) {
    // Nenhum número pode agora. Não é falha do destinatário: é o ritmo dos
    // números. Volta para a fila e tenta no próximo tique.
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "canal:sem_numero_livre" };
  }
  const sessionEscolhida = escolha.sessionId;
  const knobs = knobsPorNumero.get(sessionEscolhida)!.knobs;

  // ─── O envio ───
  // O id da mensagem nasce AQUI, e não do insert: com ele, o destinatário já
  // aponta para a mensagem antes de ela existir, e o trigger de ack sempre
  // encontra a linha. É também a chave de idempotência do `sendMessageHandler` —
  // uma repetição depois de queda relê a linha em vez de mandar de novo.
  const messageId = randomUUID();
  const contexto: ContextoDaRecusa = {
    campanhaId: campanha.id,
    organizationId: campanha.organization_id,
    contactId: alvo.contact_id,
    tentativa: (alvo.attempt_count ?? 0) + 1,
  };
  const reserva = await reservarDestinatario(admin, alvo.id, agora, contexto.tentativa);
  if (!reserva.reservado) {
    return {
      enviadas: 0,
      pulados: 0,
      concluidas: 0,
      detalhe: reserva.erro ? `erro_na_reserva:${reserva.erro.slice(0, 40)}` : "ja_reservado",
    };
  }

  // O corpo é montado DEPOIS do ritmo: a saudação ("bom dia" × "boa tarde") tem
  // de ser a do instante em que a mensagem SAI, no fuso do canal. Montá-la na
  // preparação produziria "bom dia" numa mensagem enviada à tarde — foi o
  // defeito do primeiro piloto.
  const congelado = alvo.rendered_body ?? campanha.message_body ?? "";
  const corpo = renderizar(
    congelado,
    { nome: nomeDoContato(contato), telefone: contato?.phone_number ?? alvo.recipient_address },
    { agora, fuso: knobs.timezone },
  ).texto;

  try {
    const boundary = await beginServiceAtOrigin(
      admin,
      campanha.organization_id,
      alvo.contact_id,
      sessionEscolhida,
    );
    await admin
      .from("campaign_recipients")
      .update({ conversation_id: boundary.conversation_id, channel_session_id: sessionEscolhida })
      .eq("id", alvo.id);

    const metadados = {
      source: "campaign",
      campaign_id: campanha.id,
      campaign_recipient_id: alvo.id,
      campaign_content_version: campanha.content_version,
      idempotency_key: `campaign:${alvo.id}`,
    };

    let payload: Record<string, unknown>;
    if (exigeTemplate) {
      const nomeModelo = (campanha.meta_template_name ?? "").trim();
      if (nomeModelo === "") {
        const { detalhe } = await registrarFalhaDoEnvio(
          admin,
          alvo.id,
          agora,
          { error_code: "template_incompleto", error_message: null, message_id: null },
          contexto,
        );
        return { enviadas: 0, pulados: 0, concluidas: 0, detalhe };
      }
      const interpolado = interpolarValoresDoTemplate(
        valoresDoTemplateComoTexto(campanha.meta_template_values),
        {
          nome: nomeDoContato(contato),
          telefone: contato?.phone_number ?? alvo.recipient_address,
        },
        { agora, fuso: knobs.timezone },
      );
      if (interpolado.faltando.length > 0) {
        await admin
          .from("campaign_recipients")
          .update({
            status: "skipped",
            eligibility_status: "excluded",
            exclusion_reason: "variavel_ausente",
            last_error_detail: `Falta ${interpolado.faltando.join(", ")} no cadastro.`,
          })
          .eq("id", alvo.id)
          .eq("status", "sending");
        return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: "pulado:variavel_ausente" };
      }
      payload = {
        conversation_id: boundary.conversation_id,
        type: "template",
        body:
          (await textoDoModelo(admin, {
            organizationId: campanha.organization_id,
            channelSessionId: sessionEscolhida,
            nome: nomeModelo,
            idioma: campanha.meta_template_language,
            valores: interpolado.values,
          })) ?? (corpo || nomeModelo),
        template_name: nomeModelo,
        template_language: idiomaDoTemplate(campanha.meta_template_language),
        template_values: interpolado.values,
        metadata: metadados,
      };
    } else {
      payload = {
        conversation_id: boundary.conversation_id,
        type: "text",
        body: corpo,
        metadata: metadados,
      };
    }

    const mensagem = await sendMessageHandler(
      admin,
      {
        organization_id: campanha.organization_id,
        serviceBoundary: boundary,
        proactiveContext: { organizationId: campanha.organization_id, contactId: alvo.contact_id },
        actor: { type: "webhook_source", id: `campaign:${campanha.id}` },
        requestId: `campaign:${campanha.id}:${alvo.id}`,
        internalMessageId: messageId,
        envioDeCampanha: true,
      } as Parameters<typeof sendMessageHandler>[1],
      payload as Parameters<typeof sendMessageHandler>[2],
    );
    await recordSend(pool, campanha.organization_id, sessionEscolhida, agora);

    // O desfecho vem do ESTADO da mensagem, nunca da ausência de exceção — o
    // handler marca `failed` e devolve normalmente.
    const status = (mensagem as { status?: string }).status;
    const falhou = status === "failed";
    const idDaMensagem = (mensagem as { id?: string }).id ?? messageId;
    if (falhou) {
      const desfecho = await registrarFalhaDoEnvio(admin, alvo.id, agora, {
        error_code: (mensagem as { error_code?: string | null }).error_code ?? null,
        error_message: (mensagem as { error_message?: string | null }).error_message ?? null,
        message_id: idDaMensagem,
      }, contexto);
      if (exigeTemplate && desfecho.detalhe.startsWith("falhou") && (await pausarSeRepetirAFalha(admin, campanha, agora))) {
        return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "pausada:falhas_seguidas" };
      }
      return { enviadas: 0, pulados: desfecho.pulados, concluidas: 0, detalhe: desfecho.detalhe };
    }
    if (status === "queued" && exigeTemplate) {
      // Canal sem credencial: a mensagem fica na fila e nada a tira de lá. Voltar
      // o contato para `pending` criaria uma mensagem presa por minuto.
      await pausarPorFalha(admin, {
        campanhaId: campanha.id,
        organizationId: campanha.organization_id,
        destinatarioId: alvo.id,
        codigo: "canal_desconectado",
        motivo: "O número oficial está sem acesso à Meta. Refaça a conexão e retome a campanha.",
        agora,
      });
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "pausada:canal_desconectado" };
    }
    if (status === "queued") {
      await admin
        .from("campaign_recipients")
        .update({ status: "pending", sending_at: null, message_id: idDaMensagem })
        .eq("id", alvo.id)
        .eq("status", "sending");
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "queued" };
    }
    // `.eq("status","sending")` porque o ack pode ter chegado ANTES desta linha:
    // o trigger já teria avançado o destinatário para `sent`/`delivered`, e
    // escrever por cima o rebaixaria.
    await admin
      .from("campaign_recipients")
      .update({
        status: "sent",
        sent_at: agora.toISOString(),
        last_error_code: null,
        // O `message_id` só pode ser gravado AQUI: a coluna tem FK para
        // `messages`, e a linha da mensagem só existe depois do envio. Gravá-lo
        // antes — que era o desenho original, para o trigger de ack sempre achar
        // o destinatário — viola a FK e a reserva falha inteira.
        message_id: idDaMensagem,
      })
      .eq("id", alvo.id)
      .eq("status", "sending");
    if (exigeTemplate && (await aplicarRecusaQueChegouAntes(admin, campanha.organization_id, idDaMensagem))) {
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "recusada:aviso_antes_do_registro" };
    }

    return {
      enviadas: 1,
      pulados: 0,
      concluidas: 0,
      detalhe: `enviado:${status ?? "?"}:${escolha.motivo}`,
    };
  } catch (err) {
    logger.warn("[campanha] envio falhou", { campanha: campanha.id, destinatario: alvo.id });
    const detalhe = await registrarExcecaoDoEnvio(admin, alvo.id, err, contexto);
    if (exigeTemplate) await pausarSeRepetirAFalha(admin, campanha, agora);
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe };
  }
}

function volumeDiarioDoFiltro(filtro: unknown): number | null {
  if (!filtro || typeof filtro !== "object") return null;
  const v = (filtro as { volume_diario?: unknown }).volume_diario;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/** De quem é o destinatário, para a recusa que alcança a campanha ou o contato. */
export interface ContextoDaRecusa {
  campanhaId: string;
  organizationId: string;
  contactId: string;
  /** Qual tentativa foi esta (1 = primeira). */
  tentativa: number;
}

/**
 * Recusa do canal depois da reserva, conforme a classe:
 *
 *   - vale para a lista inteira (cartão, acesso, modelo): PAUSA a campanha;
 *   - limite de marketing da pessoa (131049): espera 24 h, até o máximo de tentativas;
 *   - ritmo da plataforma: a campanha espera, cada vez mais, e depois pausa;
 *   - instabilidade: volta para a fila, até o máximo de tentativas;
 *   - o resto falha com motivo em português.
 */
export async function registrarFalhaDoEnvio(
  admin: SupabaseClient,
  destinatarioId: string,
  agora: Date,
  falha: { error_code: string | null; error_message: string | null; message_id: string | null },
  contexto?: ContextoDaRecusa,
): Promise<{ pulados: number; detalhe: string }> {
  const classe = classificarFalhaDeDisparo(falha.error_code, falha.error_message);
  const tentativa = contexto?.tentativa ?? 1;
  const daMensagem = falha.message_id ? { message_id: falha.message_id } : {};
  const erro = { last_error_code: classe.codigo, last_error_detail: classe.motivo };
  const gravar = (mudanca: Record<string, unknown>) =>
    admin
      .from("campaign_recipients")
      .update({ ...erro, ...daMensagem, ...mudanca })
      .eq("id", destinatarioId)
      .eq("status", "sending");
  const voltarEm = (quando: Date) =>
    gravar({ status: "pending", sending_at: null, next_attempt_at: quando.toISOString() });

  if (classe.classe === "exige_pausa" && contexto) {
    await pausarPorFalha(admin, {
      campanhaId: contexto.campanhaId,
      organizationId: contexto.organizationId,
      destinatarioId,
      codigo: classe.codigo,
      motivo: classe.motivo,
      agora,
    });
    return { pulados: 0, detalhe: `pausada:${classe.codigo}` };
  }
  if (classe.classe === "limite_por_contato") {
    if (tentativa >= MAX_TENTATIVAS) {
      await gravar({ status: "skipped", last_error_detail: MOTIVO_FORA_DA_CAMPANHA });
      return { pulados: 1, detalhe: `pulado:${classe.codigo}` };
    }
    await voltarEm(vinteEQuatroHorasDepois(agora));
    return { pulados: 0, detalhe: `adiado:${classe.codigo}` };
  }
  if (classe.classe === "ritmo_da_plataforma" && contexto) {
    const { pausou } = await esperarAPlataforma(admin, {
      campanhaId: contexto.campanhaId,
      organizationId: contexto.organizationId,
      destinatarioId,
      tentativa,
      codigo: classe.codigo,
      motivo: classe.motivo,
      agora,
    });
    return { pulados: 0, detalhe: `${pausou ? "pausada" : "ritmo"}:${classe.codigo}` };
  }
  if (classe.classe === "repetivel" && tentativa < MAX_TENTATIVAS) {
    await voltarEm(new Date(agora.getTime() + tentativa * 5 * 60_000));
    return { pulados: 0, detalhe: `repetir:${classe.codigo}` };
  }
  if (classe.codigo === CODIGO_RECUSA_DE_MARKETING && contexto) {
    await registrarRecusaDeMarketing(admin, {
      organizationId: contexto.organizationId,
      contactId: contexto.contactId,
      agora,
    });
  }
  await gravar({ status: "failed" });
  return { pulados: 0, detalhe: `falhou:${classe.codigo}` };
}

/**
 * O que a exceção do envio faz com o destinatário já reservado (`sending`).
 * Exportada para o teste: o caminho inteiro da rodada precisa de ritmo, canal
 * e pool.
 *
 * Organização parada entre a leitura da rodada e o envio (`OrgNaoOperanteError`
 * da porta de saída) NÃO é falha do destinatário: ele volta a `pending` e sai
 * na reativação, no ritmo da campanha. Marcar `send_exception` o tiraria da
 * campanha para sempre por algo que não é dele.
 */
export async function registrarExcecaoDoEnvio(
  admin: SupabaseClient,
  destinatarioId: string,
  err: unknown,
  contexto?: ContextoDaRecusa,
): Promise<string> {
  if (err instanceof OrgNaoOperanteError) {
    await admin
      .from("campaign_recipients")
      .update({ status: "pending", sending_at: null })
      .eq("id", destinatarioId)
      .eq("status", "sending");
    return "org_nao_operante";
  }
  const motivoErro = err instanceof Error ? err.message : String(err);
  const classe = classificarFalhaDeDisparo(motivoErro, motivoErro);
  if (classe.classe !== "transitoria") {
    const { detalhe } = await registrarFalhaDoEnvio(
      admin,
      destinatarioId,
      new Date(),
      { error_code: motivoErro, error_message: motivoErro, message_id: null },
      contexto,
    );
    return detalhe;
  }
  await admin
    .from("campaign_recipients")
    .update({
      status: "failed",
      last_error_code: "send_exception",
      last_error_detail: motivoErro.slice(0, 300),
    })
    .eq("id", destinatarioId)
    .eq("status", "sending");
  return "falhou";
}

/**
 * Reserva o destinatário para ESTA rodada: `pending` → `sending`, em
 * compare-and-set.
 *
 * ═══ Por que o erro é devolvido, e não engolido ═══
 *
 * A primeira versão lia só o `data` do update. Qualquer falha dura — e houve
 * uma, a FK de `message_id` — virava "zero linhas", que o chamador lia como
 * "outro worker ganhou a corrida". Resultado medido em produção: a campanha
 * ficava `running` para sempre, o destinatário `pending` com zero tentativas, e
 * o cron respondia `ja_reservado` a cada minuto. Um erro disfarçado de
 * concorrência é a pior espécie: ele descreve um sistema saudável.
 */
export async function reservarDestinatario(
  admin: SupabaseClient,
  destinatarioId: string,
  agora: Date,
  tentativa = 1,
): Promise<{ reservado: boolean; erro?: string }> {
  const { data, error } = await admin
    .from("campaign_recipients")
    .update({
      status: "sending",
      sending_at: agora.toISOString(),
      last_attempt_at: agora.toISOString(),
      attempt_count: tentativa,
    })
    .eq("id", destinatarioId)
    .eq("status", "pending")
    .select("id");
  if (error) {
    logger.warn("[campanha] reserva do destinatário falhou", {
      destinatario: destinatarioId,
      motivo: error.message,
    });
    return { reservado: false, erro: error.message };
  }
  return { reservado: (data ?? []).length > 0 };
}

/**
 * Os números que esta campanha pode usar: o principal mais os vinculados.
 *
 * Falha ABERTA no principal: se a consulta dos vinculados quebrar, a campanha
 * segue falando pelo número principal em vez de parar. Rodízio é otimização;
 * parar de enviar por causa dela seria o remédio pior que a doença.
 */
async function numerosDaCampanha(admin: SupabaseClient, campanha: CampanhaRow): Promise<string[]> {
  const { data, error } = await admin
    .from("campaign_channel_sessions")
    .select("channel_session_id")
    .eq("organization_id", campanha.organization_id)
    .eq("campaign_id", campanha.id);
  if (error) {
    logger.warn("[campanha] pool de números falhou; seguindo pelo principal", {
      campanha: campanha.id,
      motivo: error.message,
    });
    return [campanha.channel_session_id];
  }
  return poolDaCampanha(
    campanha.channel_session_id,
    (data ?? []).map((l) => (l as { channel_session_id: string }).channel_session_id),
  );
}

/**
 * O número em que esta pessoa JÁ conversa, se houver.
 *
 * A conversa mais recente ganha: se ela falou com dois números da empresa, o
 * último é o que ela tem na cabeça.
 */
async function numeroDoHistorico(
  admin: SupabaseClient,
  campanha: CampanhaRow,
  contactId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("conversations")
    .select("channel_session_id, last_message_at")
    .eq("organization_id", campanha.organization_id)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1);
  const linha = (data ?? [])[0] as { channel_session_id: string } | undefined;
  return linha?.channel_session_id ?? null;
}

/** Quantas saíram hoje e na última hora, mais o último envio — o estado do ritmo. */
export async function estadoDeEnvio(
  admin: SupabaseClient,
  campanhaId: string,
  agora: Date,
  fuso: string,
): Promise<{ ultimoEnvio: Date | null; enviadasHoje: number; enviadasNaUltimaHora: number }> {
  // O dia do teto diário é o dia DO CLIENTE, como o resto do ritmo. Ver a nota
  // no chamador: `setUTCHours` fazia o dia virar 21h em `America/Sao_Paulo`.
  const inicioDoDia = dayStartInTz(agora, fuso);
  // `count` e não o tamanho da lista: a API devolve no máximo 1.000 linhas, e um
  // teto acima disso nunca seria alcançado.
  const { data, count } = await admin
    .from("campaign_recipients")
    .select("sent_at", { count: "exact" })
    .eq("campaign_id", campanhaId)
    .not("sent_at", "is", null)
    .gte("sent_at", inicioDoDia.toISOString())
    .order("sent_at", { ascending: false });

  const enviados = (data ?? []).map((r) => new Date((r as { sent_at: string }).sent_at));
  const umaHoraAtras = agora.getTime() - 3_600_000;
  return {
    ultimoEnvio: enviados[0] ?? null,
    enviadasHoje: count ?? enviados.length,
    enviadasNaUltimaHora: enviados.filter((d) => d.getTime() >= umaHoraAtras).length,
  };
}

/** Exportado só para a tela e o teste lerem a mesma frase do motivo. */
export { TEXTO_DA_EXCLUSAO };
