/**
 * A CONVERSA VIRA LEAD — o elo que faltava (spec 17 §3).
 *
 * ═══ O PROBLEMA, MEDIDO ═══
 *
 * Na produção deste projeto, em 2026-08-06: **32 conversas para 15 leads**, e
 * **13 dos 15 leads sem contato vinculado**. Varredura no repo: nenhum código
 * inseria em `crm_leads` a partir de conversa. Quem escrevia no WhatsApp virava
 * contato e parava ali.
 *
 * O `crm_leads.contact_id` sempre existiu, e a UI já o usa (`LeadDossier` abre a
 * timeline por contato). O vínculo não estava quebrado — estava **vazio**.
 *
 * ═══ POR QUE ISTO É O ANTI-MORTE, E NÃO CONVENIÊNCIA ═══
 *
 * O invariante 4 do sistema vivo diz que nenhuma demanda fica sem próximo passo.
 * Hoje **conversa fora do funil não é cobrada por ninguém**: nem pelo Radar de
 * Risco, nem pelo motor de follow-up — os dois trabalham sobre `crm_leads`.
 *
 * Alguém que escreveu, não foi respondido e não estava no funil desaparecia sem
 * deixar rastro em lugar nenhum que alguém olhe. O lead nascendo é o que coloca
 * essa pessoa no radar.
 *
 * ═══ O SISTEMA CRIA, NÃO O MODELO ═══
 *
 * Determinístico, no ingest. É a mesma razão da spec 16 impor o checkpoint em
 * vez de confiar numa tool: entrada de funil que depende de o modelo lembrar é
 * entrada que falha justamente no turno atípico.
 *
 * ═══ NADA É FIXO ═══
 *
 * O funil de entrada é `crm_pipelines.is_default` — que já existe, já tem tela e
 * já tem regra de exclusividade (`lib/pipelines/pipeline-editing.ts`). A etapa é
 * a de menor `position` entre as não-arquivadas. Criar `is_entry_pipeline` ou uma
 * flag de primeira etapa seria um segundo lugar para uma verdade que já existe, e
 * é daí que a divergência nasce.
 *
 * ⚠️ ESTE CABEÇALHO DIZIA "nenhum campo novo", E DEIXOU DE SER VERDADE na
 * migration 0262, que criou `crm_pipelines.is_client_pipeline` — o funil de quem
 * JÁ é cliente. A regra acima não foi afrouxada, foi aplicada: `is_entry_pipeline`
 * foi recusado porque `is_default` já era a MESMA verdade com outro nome; "onde
 * entra quem já é cliente" não tem verdade equivalente no schema, e a alternativa
 * (deduzir pelo nome do funil, ou por uma chave em `settings` sem constraint
 * possível) é pior nos dois eixos. O que continua valendo sem exceção é a frase
 * seguinte.
 *
 * Isto vale para o produto inteiro, não para uma organização: uma clínica, uma
 * imobiliária e um infoprodutor montam funis diferentes, e nenhum nome de funil
 * aparece neste arquivo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { marcaDaOrigem, origemDeCampanhaDaConversa } from "@/lib/campanhas/origem-do-lead";

import { logger } from "@/lib/logger";
import { ORIGEM_DO_WHATSAPP } from "@/lib/channels/origem-do-negocio";

import { lerClientePelaAgenda } from "@/lib/contacts/cliente-pela-agenda";
import {
  ehIdentificadorTecnico,
  rotuloDoContato,
  SEM_NOME,
} from "@/lib/contacts/rotulo-do-contato";

import { emitLeadActivity } from "./activity-emitter";
import { TIPO_CLIENTE_VOLTOU_APOS_VENDA } from "./activity-vocabulary";
import {
  HORAS_ENTRE_AVISOS_DE_VOLTA,
  inicioDaJanela,
  janelaPosVendaDias,
  RAZAO_VOLTA_APOS_VENDA,
} from "./janela-pos-venda";

/**
 * O rótulo que aparece no card do funil quando o lead nasceu de um clique em
 * anúncio — pedido explícito do produto: "Meta_ads"/"Google_ads" visível,
 * não escondido atrás de hover. `crm_leads.tags` já é o mecanismo que o
 * Kanban usa para isso (`canonicalTag` em `lib/kanban/card-state.ts`, ponto
 * ao lado do título quando a tag está em `crm_pipelines.settings.canonical_tags`) —
 * reaproveitado aqui, não reinventado.
 */
const ROTULO_DE_ANUNCIO: Record<string, string> = {
  meta_ads: "Meta_ads",
  google_ads: "Google_ads",
  // #924: a origem de site/landing page. Sem esta linha o contato fica com
  // `source = "site"` e o CARD nasce sem rótulo nenhum — o dado sobrevive no
  // contato, que é justamente onde ninguém olha.
  site: "Site",
};

/**
 * De onde a conversa veio, para os dois pontos que precisam de um rotulo
 * legivel: o titulo de fallback do card (quando nao ha nome cadastrado) e o
 * `source` gravado em `crm_leads` (quando nao ha atribuicao de anuncio).
 *
 * Default preserva o comportamento de sempre (WhatsApp, unico canal ate a
 * chamada de voz existir) -- os chamadores atuais nao precisam informar isto.
 */
export interface OrigemDoNascimento {
  /** Nome do canal para o fallback do titulo ("Novo contato pelo X"). */
  rotulo: string;
  /** Valor de `crm_leads.source` quando nao ha atribuicao de anuncio. */
  source: string;
  /** Texto curto do "porque" na atividade da timeline. */
  motivo: string;
}

// Um texto só para a origem padrão: o mesmo objeto que a ingestão usa quando
// a conversa é de WhatsApp (`lib/channels/origem-do-negocio.ts`).
const ORIGEM_PADRAO: OrigemDoNascimento = ORIGEM_DO_WHATSAPP;

/**
 * Por que um lead NÃO nasceu. Cada motivo é registrado — silêncio não distingue
 * "não devia nascer" de "falhou ao nascer", e a segunda é a que custa caro.
 */
export type MotivoSemLead =
  | "ja_existe" // o contato já tem lead aberto: um por demanda, não um por mensagem
  | "venda_recente" // ganho neste funil dentro da janela pós-venda: não abre card novo
  | "contato_bloqueado" // pediu para sair; criar oportunidade seria desrespeito registrado
  | "contato_pessoal" // marcado como pessoal (spec 21): não é oportunidade, nunca nasce
  | "sem_funil_de_entrada" // a organização não tem funil padrão — falha de configuração, visível
  | "sem_etapa" // o funil existe e não tem etapa utilizável
  | "erro"; // qualquer falha de escrita

export type NascimentoDoLead =
  | { criado: true; leadId: string; pipelineId: string; stageId: string }
  | { criado: false; motivo: Exclude<MotivoSemLead, "venda_recente">; detalhe?: string }
  | { criado: false; motivo: "venda_recente"; leadId: string; detalhe?: string };

export interface DadosDoNascimento {
  organizationId: string;
  contactId: string;
  /** conversa que originou — vai ao vínculo e ao registro. */
  conversationId: string;
  /** nome do contato, para o título do card. */
  nomeDoContato: string | null;
  /** Rotulo/source/motivo do canal de origem -- default preserva o WhatsApp. */
  origem?: OrigemDoNascimento;
}

/**
 * A PRIMEIRA etapa de um funil — a de menor `position`, que é o que a ordem do
 * funil já diz. Etapas de ganho/perda ficam de fora: um lead não nasce fechado,
 * e um funil mal ordenado não pode fazer alguém entrar como "Perdido".
 *
 * Extraída porque os DOIS destinos possíveis (entrada e clientes) precisam da
 * mesma regra. Duplicá-la faria o funil de clientes divergir no primeiro
 * conserto — e divergir em silêncio, porque o card apareceria, só que no lugar
 * errado.
 */
async function primeiraEtapa(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
): Promise<string | null> {
  const { data: etapa } = await db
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

  return (etapa?.id as string | undefined) ?? null;
}

/**
 * O funil de entrada da organização e a etapa onde o lead nasce.
 *
 * Exportada porque a decisão "onde entra" precisa ser inspecionável por quem
 * configura (spec 17 §7, invariante 6): uma tela que queira dizer "novos
 * contatos entram em X, etapa Y" pergunta aqui, em vez de reimplementar a regra
 * e divergir dela.
 */
export async function funilDeEntrada(
  db: SupabaseClient,
  organizationId: string,
  /**
   * Quem JÁ é cliente não entra pelo funil de captação.
   *
   * O destino é declarado por `crm_pipelines.is_client_pipeline`, irmão
   * exclusivo de `is_default` — nenhum NOME de funil aparece aqui, que é a
   * mesma regra do cabeçalho deste arquivo. E só vale com
   * `settings.crm.cliente_pela_agenda` ligado: quem decide isso é o chamador,
   * que só passa `true` com a regra ligada.
   *
   * ⚠️ TODA FALHA CAI NO FUNIL DE ENTRADA, e isso é o desenho, não descuido.
   * Sem funil de clientes marcado (o estado de toda instalação nova), ou com um
   * marcado que não tem etapa utilizável, o lead nasce onde nascia antes. A
   * classificação pode errar o funil; ela não pode impedir o lead de nascer —
   * errar o funil é visível e corrigível, não nascer é a pessoa sumir, que é a
   * doença que este arquivo inteiro existe para curar.
   */
  ehCliente = false,
): Promise<
  { pipelineId: string; stageId: string } | { erro: Exclude<MotivoSemLead, "venda_recente"> }
> {
  if (ehCliente) {
    const { data: funilDeClientes } = await db
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("is_client_pipeline", true)
      .eq("is_archived", false)
      .maybeSingle();

    if (funilDeClientes) {
      const stageId = await primeiraEtapa(db, organizationId, funilDeClientes.id as string);
      if (stageId) return { pipelineId: funilDeClientes.id as string, stageId };
    }
  }

  const { data: funil } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();

  if (!funil) return { erro: "sem_funil_de_entrada" };

  const stageId = await primeiraEtapa(db, organizationId, funil.id as string);
  if (!stageId) return { erro: "sem_etapa" };
  return { pipelineId: funil.id as string, stageId };
}

/**
 * O destino quando a CAMPANHA declara o funil.
 *
 * Etapa declarada vale como está. Sem etapa, cai na primeira do funil — a mesma
 * régua de `funilDeEntrada`, e pelo mesmo motivo: um card não nasce fechado.
 *
 * O funil da campanha pode ter sido arquivado depois de ela ser criada; nesse
 * caso não há etapa viável e o card não nasce ali. Devolver `sem_etapa` é
 * melhor que cair calado no funil do número, porque a campanha DISSE onde
 * queria — e o silêncio faria os cards dela aparecerem noutro lugar.
 */
async function destinoDaCampanha(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  stageId: string | null,
): Promise<
  { pipelineId: string; stageId: string } | { erro: Exclude<MotivoSemLead, "venda_recente"> }
> {
  if (stageId) return { pipelineId, stageId };
  const { data: etapa } = await db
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
  if (!etapa) return { erro: "sem_etapa" };
  return { pipelineId, stageId: (etapa as { id: string }).id };
}

/**
 * GANHO recente no funil de destino, se a janela deste funil estiver ligada.
 *
 * Falha de leitura devolve "segue" — não nascer é a pessoa sumir, e uma
 * consulta que falhou não é prova de venda recente. O padrão desligado
 * também devolve "segue", sem a consulta do ganho.
 */
async function vendaRecenteNoFunil(
  db: SupabaseClient,
  organizationId: string,
  contactId: string,
  pipelineId: string,
): Promise<{ id: string } | "segue"> {
  const { data: funil, error: erroFunil } = await db
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (erroFunil) {
    logger.warn("nascimento-do-lead: janela pós-venda não lida", {
      organization_id: organizationId,
      pipeline_id: pipelineId,
      error: erroFunil.message.slice(0, 120),
    });
    return "segue";
  }

  const dias = janelaPosVendaDias((funil as { settings?: unknown } | null)?.settings);
  if (dias <= 0) return "segue";

  const { data: ganho, error } = await db
    .from("crm_leads")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("pipeline_id", pipelineId)
    .eq("status", "won")
    .gt("closed_at", inicioDaJanela(dias))
    .order("closed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("nascimento-do-lead: ganho recente não lido", {
      organization_id: organizationId,
      pipeline_id: pipelineId,
      error: error.message.slice(0, 120),
    });
    return "segue";
  }
  const id = (ganho as { id?: string } | null)?.id;
  return id ? { id } : "segue";
}

/**
 * Uma linha no ganho, no máximo a cada algumas horas. A segunda mensagem
 * da mesma volta não reabre card e também não empilha a timeline.
 *
 * Falha aqui não cria o card: a pessoa já tem o ganho, e o aviso é o que
 * a tela lê. Sem a linha, o marcador não aparece até a próxima mensagem
 * fora da deduplicação.
 */
async function registrarVoltaAposVenda(
  db: SupabaseClient,
  dados: DadosDoNascimento,
  leadGanhoId: string,
): Promise<void> {
  const desde = new Date(Date.now() - HORAS_ENTRE_AVISOS_DE_VOLTA * 60 * 60 * 1000).toISOString();
  const { data: recente, error } = await db
    .from("crm_lead_activities")
    .select("id")
    .eq("organization_id", dados.organizationId)
    .eq("lead_id", leadGanhoId)
    .eq("type", TIPO_CLIENTE_VOLTOU_APOS_VENDA)
    .gte("performed_at", desde)
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("nascimento-do-lead: dedup da volta pós-venda falhou", {
      organization_id: dados.organizationId,
      lead_id: leadGanhoId,
      error: error.message.slice(0, 120),
    });
    return;
  }
  if (recente) return;

  const registro = await emitLeadActivity(db, {
    organizationId: dados.organizationId,
    leadId: leadGanhoId,
    contactId: dados.contactId,
    type: TIPO_CLIENTE_VOLTOU_APOS_VENDA,
    sourceModule: "canal.ingest",
    sourceId: dados.conversationId,
    actor: { type: "webhook_source", id: "canal-inbound" },
    reason: RAZAO_VOLTA_APOS_VENDA,
    payload: { conversation_id: dados.conversationId },
  });
  if (!registro.ok) {
    logger.warn("nascimento-do-lead: volta pós-venda não registrada", {
      organization_id: dados.organizationId,
      lead_id: leadGanhoId,
      error: registro.error?.slice(0, 120),
    });
  }
}

/**
 * Garante que a conversa tenha um lead. Idempotente por contato: chamar de novo
 * não cria um segundo card.
 *
 * **Um lead por DEMANDA, não por mensagem.** Enquanto houver lead aberto para o
 * contato, novas mensagens alimentam o que já existe. Quando ele fecha e a
 * pessoa volta a escrever, nasce outro — demanda nova.
 *
 * A exceção é opt-in por funil (`settings.janela_pos_venda_dias`). Ausente ou
 * 0 não muda nada. Ligada, um GANHO no mesmo funil de destino, fechado há
 * menos de N dias, não abre card: a volta fica registrada naquele ganho
 * (`venda_recente`). Perdido continua abrindo card. Formulário, landing e o
 * WhatsApp enviado pelo celular não passam por esta exceção — o celular já
 * recusa qualquer contato que já teve lead, antes de chegar aqui.
 */
export async function garantirLeadDaConversa(
  db: SupabaseClient,
  dados: DadosDoNascimento,
): Promise<NascimentoDoLead> {
  const { organizationId, contactId, conversationId } = dados;
  const origem = dados.origem ?? ORIGEM_PADRAO;

  // 1 · quem pediu para sair não vira oportunidade. O gate de envio já respeita
  // o opt-out; abrir um card para essa pessoa seria a mesma desatenção num
  // lugar onde ninguém olharia. Pessoal (spec 21) recusa igual: não é
  // oportunidade, e a recusa aqui é a segunda defesa — cobre o voice-agent,
  // que chama direto (`workers/voice-agent/index.ts`), e qualquer chamador
  // futuro que não passe pela pós-entrada.
  const { data: contato } = await db
    .from("contacts")
    // `first_service_at` viaja no select que JÁ existe: decidir o funil não custa
    // uma consulta a mais no caminho quente da ingestão. É por isso que o fato
    // mora numa coluna de `contacts`, e não é derivado da agenda a cada inbound.
    .select(
      "is_blocked,is_personal,display_name,name,phone_number,source,source_metadata,first_service_at",
    )
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (contato?.is_blocked === true) return { criado: false, motivo: "contato_bloqueado" };
  if ((contato as { is_personal?: boolean } | null)?.is_personal === true)
    return { criado: false, motivo: "contato_pessoal" };

  // 2 · já existe demanda aberta?
  const { data: existente } = await db
    .from("crm_leads")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();

  if (existente) return { criado: false, motivo: "ja_existe" };

  // 3 · onde entra
  //
  // Cliente que volta a escrever não é captação: ele tem histórico, e o funil de
  // entrada existe para medir quem é novo. Quem decide é `first_service_at` (a
  // COLUNA, carimbada pelo agendamento), nunca a tag `cliente` — a tag é
  // removível à mão e pelo PATCH de contatos, e âncora removível faria alguém
  // voltar a ser lead por descuido de quem editou etiquetas.
  //
  // ⚠️ E SÓ COM A REGRA LIGADA NA ORGANIZAÇÃO (migration 0262). Desligada, a
  // coluna fica congelada no que era quando a regra estava ligada, e rotear por
  // ela seria decidir o funil com um fato vencido. A leitura do interruptor só
  // acontece quando o contato TEM a data — o caso comum (contato sem data) não
  // paga consulta a mais — e falha de leitura cai no funil de entrada, que é a
  // regra que o cabeçalho deste arquivo já declara.
  const ehCliente =
    contato?.first_service_at != null && (await lerClientePelaAgenda(db, organizationId));
  // A CAMPANHA ganha do padrão quando declara funil (migration 0378): é a
  // escolha mais específica, e quem montou a campanha sabe onde quer medir o
  // resultado dela. Campanha sem funil declarado, ou conversa que não nasceu de
  // campanha, seguem a regra da 0262 sem diferença nenhuma.
  const origemDaCampanha = await origemDeCampanhaDaConversa(db, organizationId, conversationId);
  const destino = origemDaCampanha?.pipelineId
    ? await destinoDaCampanha(
        db,
        organizationId,
        origemDaCampanha.pipelineId,
        origemDaCampanha.stageId,
      )
    : await funilDeEntrada(db, organizationId, ehCliente);
  if ("erro" in destino) return { criado: false, motivo: destino.erro };

  // 3b · ganho recente NESTE funil, só com a janela ligada.
  //
  // Depois do destino de propósito: a janela é do funil para onde o card
  // iria nascer, não de qualquer ganho do contato. Ganho em outro funil,
  // perdido, e funil com a chave ausente ou 0 seguem para o passo 4.
  const ganhoRecente = await vendaRecenteNoFunil(db, organizationId, contactId, destino.pipelineId);
  if (ganhoRecente !== "segue") {
    await registrarVoltaAposVenda(db, dados, ganhoRecente.id);
    return { criado: false, motivo: "venda_recente", leadId: ganhoRecente.id };
  }

  // 4 · o card.
  //
  // O nome vem do CADASTRO, não do payload — e a correção é do próprio passo 1.
  // A versão anterior usava `notifyNameOf(p)` cru, então um contato conhecido
  // que mandasse uma mensagem sem nome no pacote (acontece em 2 de cada
  // 271 inbounds, e em TODO ack) abria um card chamado "Novo contato pelo
  // WhatsApp" — para alguém que o CRM conhece pelo nome.
  //
  // ⚠️ E o comentário que estava aqui MENTIA: dizia que "o chamador garante" que
  // o nome não é identificador técnico. O chamador (a ingestão do canal) passava
  // o payload cru, sem guarda nenhuma. Typecheck e testes passavam com a
  // afirmação falsa gravada no código. Quem garante agora é `rotuloDoContato` —
  // a MESMA função que as telas usam, para que o título do card e o nome no
  // inbox não possam divergir.
  //
  // O payload entra só como reforço: o upsert do contato roda ANTES deste ponto,
  // então o cadastro já incorporou o `pushName` desta mensagem.
  const doCadastro = rotuloDoContato(contato);
  const doPayload = (dados.nomeDoContato ?? "").trim();
  const titulo =
    doCadastro !== SEM_NOME
      ? doCadastro
      : doPayload !== "" && !ehIdentificadorTecnico(doPayload)
        ? doPayload
        : // "Sem nome" serve para uma linha de lista; um card de kanban precisa
          // dizer de onde veio, senão o quadro vira uma coluna de anônimos iguais.
          `Novo contato pelo ${origem.rotulo}`;

  // De onde veio: o contato já carrega a atribuição de anúncio (gravada no
  // primeiro toque, por `fn_estampar_atribuicao_de_anuncio` — ver
  // `lib/leads/atribuicao-de-anuncio.ts`). O lead COPIA em vez de referenciar
  // (DIRC-D): a origem que importa é a de QUANDO O NEGÓCIO NASCEU, e o
  // contato pode ganhar conversas/leads futuros por outros canais sem que
  // isso reescreva a origem deste.
  const rotuloDeAnuncio = contato?.source ? ROTULO_DE_ANUNCIO[contato.source] : undefined;

  // A origem da CAMPANHA vence a do anúncio: esta conversa nasceu porque NÓS
  // falamos com a pessoa. O anúncio que a trouxe meses atrás continua no
  // contato; o lead copia o que é verdade sobre o próprio nascimento.
  const marca = origemDaCampanha ? marcaDaOrigem(origemDaCampanha) : null;

  // ⚠️ PELA RPC, E NÃO POR INSERT DIRETO — a checagem do passo 2 não basta.
  //
  // Entre aquele `select` e este insert não havia nada, e duas mensagens que
  // chegam juntas passam as duas pela checagem antes de qualquer insert
  // concluir. Medido em produção: um contato mandou três mensagens seguidas
  // ("oi", "tudo bem?", "queria marcar") e nasceram TRÊS cards, os três às
  // 17:07, no mesmo funil e na mesma etapa.
  //
  // `fn_nascer_lead_da_conversa` serializa por (organização, contato) com
  // advisory lock e devolve NULL quando já existe um aberto. O passo 2 fica
  // onde está: ele evita a ida ao banco no caso comum, que é a mensagem número
  // dez de uma conversa que já tem card.
  const { data: novoId, error } = await db.rpc("fn_nascer_lead_da_conversa", {
    p_org: organizationId,
    p_contact: contactId,
    p_pipeline: destino.pipelineId,
    p_stage: destino.stageId,
    p_title: titulo,
    // A campanha ganha: quem montou a lista sabe de onde o card veio. Sem ela,
    // vale a regra do upstream — anúncio mantém a origem do contato, e o resto
    // usa `origem.source`.
    p_source: marca ? marca.source : rotuloDeAnuncio ? contato!.source : origem.source,
    p_source_metadata: marca
      ? marca.source_metadata
      : rotuloDeAnuncio
        ? (contato!.source_metadata ?? {})
        : {},
    // O ponto ao lado do título só acende se a organização cadastrar este
    // rótulo em `crm_pipelines.settings.canonical_tags` (Configurações do
    // funil) — a tag sempre entra; o destaque visual é opt-in do operador.
    p_tags: rotuloDeAnuncio ? [rotuloDeAnuncio] : [],
  });

  if (error) {
    return { criado: false, motivo: "erro", detalhe: error.message.slice(0, 120) };
  }
  // NULL não é falha: é a segunda mensagem encontrando o card que a primeira
  // criou. Mesmo desfecho do passo 2, e o mesmo motivo.
  if (!novoId) {
    return { criado: false, motivo: "ja_existe" };
  }
  const lead = { id: novoId as string };

  // 5 · o registro, pelo EMISSOR CANÔNICO — não por insert cru.
  //
  // `emitLeadActivity` existe porque há vários escritores da timeline e o tipo
  // solto foi como a tela e o banco divergiram antes. Ele também é
  // fire-and-forget por desenho: a timeline não derruba a operação que descreve.
  //
  // Sem esta linha o card aparece no kanban sem que ninguém saiba de onde veio —
  // e "apareceu sozinho" é como se perde a confiança num automatismo
  // (invariante 3 do sistema vivo).
  const registro = await emitLeadActivity(db, {
    organizationId,
    leadId: lead.id as string,
    contactId,
    type: "lead_created",
    // `canal.ingest`, e não o nome da tecnologia: a doutrina de restrição de
    // canal (invariante 1) proíbe feature nomear provider — quem sabe qual é o
    // provider é `lib/channels/`. Aqui o que importa é o QUE originou (a
    // ingestão de uma mensagem de canal), não POR ONDE ela entrou.
    sourceModule: "canal.ingest",
    sourceId: conversationId,
    // `webhook_source` e não um "system" inventado: `actorParaAtividade` já
    // traduz esta variante para `kind: "system"` na timeline, e ela descreve o
    // que de fato aconteceu — a mensagem chegou por webhook, o produto agiu.
    actor: { type: "webhook_source", id: "canal-inbound" },
    // A timeline é o ÚNICO lugar onde quem abre o card descobre por que ele
    // nasceu naquele funil. Sem esta distinção, o cliente antigo aparece num
    // quadro diferente do resto sem explicação nenhuma, e quem vê conclui que
    // alguém arrastou.
    reason: ehCliente ? "cliente conhecido voltou a escrever" : origem.motivo,
    payload: { conversation_id: conversationId, cliente: ehCliente },
  });
  if (!registro.ok) {
    // O lead existe e é o que importa; a linha da timeline falhou. Devolver erro
    // aqui faria o chamador achar que o card não nasceu — e ele nasceu.
    logger.warn("nascimento-do-lead: atividade não registrada", {
      organization_id: organizationId,
      lead_id: lead.id as string,
      error: registro.error?.slice(0, 120),
    });
  }

  // O mesmo fato que o cadastro manual já emitia (`createLeadHandler`). Sem
  // esta linha, o card nasce no funil e o gatilho "Lead criado" nunca vê a
  // conversa — o follow-up só existiria para formulário e API. `emit_event`
  // carimba a origem do atendimento quando o payload não traz uma; falha aqui
  // não desfaz o card.
  const { error: erroEvento } = await db.rpc("emit_event", {
    p_event_type: "lead.created",
    p_entity_kind: "crm_lead",
    p_entity_id: lead.id,
    p_payload: {
      pipeline_id: destino.pipelineId,
      stage_id: destino.stageId,
      conversation_id: conversationId,
    },
    p_metadata: { source: "nascimento-da-conversa" },
    p_organization_id: organizationId,
  });
  if (erroEvento) {
    logger.warn("nascimento-do-lead: evento lead.created não emitido", {
      organization_id: organizationId,
      lead_id: lead.id as string,
      error: erroEvento.message.slice(0, 120),
    });
  }

  return {
    criado: true,
    leadId: lead.id as string,
    pipelineId: destino.pipelineId,
    stageId: destino.stageId,
  };
}
