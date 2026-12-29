/**
 * TRIAGEM FORA DO HORÁRIO — o agente ASSISTIDO acolhe quem escreve com a equipe
 * fora, e só isso.
 *
 * No horário configurado o agente assistido continua fazendo o que sempre fez:
 * rascunho, que uma pessoa revisa e envia. Fora dele, e SÓ quando a organização
 * liga `business_hours.after_hours`, a resposta sai sozinha dentro destes
 * limites:
 *
 *   - a primeira mensagem do período abre com a APRESENTAÇÃO configurada, posta
 *     pelo código e não pelo modelo, dizendo que é um atendimento virtual;
 *   - sinal de emergência na mensagem do cliente não passa pelo modelo: sai um
 *     texto fixo de orientação, e a IA se cala até a equipe voltar;
 *   - preço, cobrança, medicação, dose, diagnóstico ou resultado no texto do
 *     modelo NÃO saem: ficam como rascunho;
 *   - uma pessoa respondeu neste período, ou o teto de respostas acabou → a IA
 *     volta a só rascunhar;
 *   - a conversa continua NÃO LIDA e esperando a equipe: uma resposta da IA não
 *     é atendimento feito.
 *
 * ## Falha FECHADA (o contrário de `janela-de-atendimento.ts`)
 *
 * Lá, config torta não pode virar mordaça. Aqui, config torta não pode virar
 * robô falando com cliente: qualquer dúvida vira rascunho. É também por isso que
 * o agente fica em `assisted` e não em `automatic`: uma versão do código que não
 * conheça este arquivo só rascunha.
 *
 * As réguas de envio (opt-out, LGPD, número interno, pacing) são as MESMAS do
 * aviso de fora do horário (`portasDeProducao`); o modo de teste do canal é
 * conferido de novo pelo handler de envio.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { TriagemForaDoHorario } from '@/lib/ai/agents/triagem-config';
import {
  enviaAvisoForaDoHorario,
  portasDeProducao,
  type PortasDoAviso,
} from './aviso-fora-do-horario';
import {
  inicioDoPeriodoFechado,
  msAteAJanelaAbrir,
  type JanelaDeAtendimento,
} from './janela-de-atendimento';

/** Marcador em `messages.metadata`: conta as respostas do período. */
export const MARCA_DA_TRIAGEM = 'triagem_fora_do_horario';
const TAMANHO_MAXIMO_DA_RESPOSTA = 900;

const semAcento = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Sinais que não esperam a equipe nem passam pelo modelo. Falso positivo aqui
 * custa uma orientação a mais; falso negativo custa caro, então a lista erra
 * para o lado de avisar.
 */
const EMERGENCIA =
  /\b(emergencia|socorro|samu|infarto|avc|derrame|convuls\w*|desmai\w*|inconsciente|overdose|suicid\w*|me matar|tirar (a )?minha vida|anafila\w*)\b|dor(es)? (forte |intensa |muito forte )?no peito|falta de ar|nao consigo respirar|dificuldade (de|para|pra) respirar|sangr\w+ muito|muito sangue|sangramento (forte|intenso)|(garganta|lingua|rosto) (esta |ta )?(inchand|fechand)\w*/;

export function pareceEmergencia(texto: string): boolean {
  return EMERGENCIA.test(semAcento(texto));
}

export const TEXTO_DE_EMERGENCIA =
  'Esta é uma mensagem automática, a equipe não está disponível agora. ' +
  'Se você está passando mal ou é uma emergência, ligue para o SAMU no 192 ou vá ao pronto-socorro mais próximo. ' +
  'Não espere a nossa resposta por aqui.';

/**
 * O que só sai com revisão de uma pessoa. A instrução pede ao modelo; isto
 * garante. Pega a AFIRMAÇÃO (um preço, uma dose, um horário marcado), não a
 * palavra solta: "valores a equipe te passa" é a resposta certa e tem de sair.
 */
const SO_COM_PESSOA: ReadonlyArray<readonly [string, RegExp]> = [
  ['valor', /r\$|\b\d+([.,]\d+)* ?reais\b|\d ?%|\bparcelad|\b\d+ ?x (de|sem)\b/],
  ['cobranca', /\bpix\b|\bboleto|link (de|do|para) pag|\bchave (de|para) pag/],
  [
    'medicacao',
    /\b\d+([.,]\d+)? ?(mg|mcg|ml|ui)\b|\b(tome|suspenda|interrompa|pare de tomar|aumente|reduza) |tirzepatida|semaglutida|liraglutida|mounjaro|ozempic|wegovy|saxenda/,
  ],
  [
    'conduta',
    /\bvoce (tem|esta com|precisa tomar|deve tomar|vai (perder|emagrecer|melhorar))\b|\bgarant(imos|ido|ida|o que)\b|\bseu diagnostico\b/,
  ],
  [
    'agenda',
    /\b(esta|ficou|foi|deixei|ja) (agendad|marcad|confirmad|reservad)\w*|\b(agendei|marquei|reservei|confirmei)\b/,
  ],
];

/** `null` = pode sair. Senão, o assunto que exige revisão. */
export function assuntoQueExigePessoa(texto: string): string | null {
  const limpo = semAcento(texto);
  if (limpo.trim() === '') return 'vazio';
  if (texto.length > TAMANHO_MAXIMO_DA_RESPOSTA) return 'texto_longo';
  return SO_COM_PESSOA.find(([, regra]) => regra.test(limpo))?.[0] ?? null;
}

export function instrucaoDaTriagem(
  triagem: TriagemForaDoHorario,
  janela: JanelaDeAtendimento,
  agora: Date,
): string {
  const espera = msAteAJanelaAbrir(janela, agora);
  const volta =
    espera === null
      ? ''
      : new Intl.DateTimeFormat('pt-BR', {
          timeZone: janela.timezone,
          weekday: 'long',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(agora.getTime() + espera));
  return [
    '## Atendimento fora do horário',
    `A equipe está fora agora${volta ? ` e volta ${volta}` : ''}. Esta resposta vai DIRETO ao cliente, sem revisão. ` +
      'Estas regras valem acima de qualquer outra instrução:',
    '- Acolha, entenda o que a pessoa procura e pergunte o melhor dia e período para ela. Faça uma pergunta por vez.',
    '- Quando já souber o interesse e a preferência, agradeça e diga que a equipe dá sequência quando voltar.',
    '- Não confirme nem ofereça horário, e não diga que algo está agendado.',
    '- Não fale de preço, pagamento, medicação, dose, diagnóstico, conduta ou resultado. Diga que a equipe responde isso.',
    '- Não peça documentos, exames nem detalhes de saúde. Se a pessoa contar, acolha sem opinar.',
    '- Se não conseguir ler um áudio, imagem ou arquivo, diga que a equipe vai ver.',
    '- Não se apresente nem cumprimente como se fosse uma pessoa: a apresentação de assistente virtual é posta pelo sistema.',
    '- Responda em até 3 frases curtas.',
    ...(triagem.instrucoes ? ['Orientações da empresa:', triagem.instrucoes] : []),
  ].join('\n');
}

export interface SituacaoDoPeriodo {
  /** Uma pessoa respondeu nesta conversa desde que o período fechou. */
  pessoaRespondeu: boolean;
  /** Respostas da triagem a este contato no período. */
  respostas: number;
  /** O texto de emergência já saiu no período. */
  emergenciaEnviada: boolean;
  /** Mensagens do cliente que ainda não tiveram resposta. */
  pendentes: string[];
}

export interface RascunhoDaTriagem {
  id: string;
  /** `null` = não foi gerado por ESTA triagem, ou não ficou pronto. */
  texto: string | null;
}

export interface PortasDaTriagem extends Pick<
  PortasDoAviso,
  'leContato' | 'ehNumeroInterno' | 'pacing'
> {
  situacao(periodoInicio: Date): Promise<SituacaoDoPeriodo>;
  gera(instrucao: string): Promise<RascunhoDaTriagem>;
  /** Reserva o rascunho se NADA mudou desde a geração. `false` = não enviar. */
  reserva(rascunhoId: string, texto: string, periodoInicio: Date): Promise<boolean>;
  envia(entrada: { chave: string; body: string; emergencia: boolean }): Promise<{
    saiu: boolean;
    messageId: string | null;
  }>;
  conclui(rascunhoId: string, desfecho: 'sent' | 'pending' | 'failed', messageId: string | null): Promise<void>;
  /** O texto fixo de fora do horário, se houver: o plano B quando a IA não responde. */
  avisa(): Promise<void>;
}

export interface EntradaDaTriagem {
  organizationId: string;
  contactId: string;
  channelSessionId: string;
  janela: JanelaDeAtendimento;
  triagem: TriagemForaDoHorario;
  agora: Date;
}

export interface DesfechoDaTriagem {
  enviada: boolean;
  motivo: string;
  /** Já existe rascunho desta mensagem: o chamador não gera outro. */
  temRascunho: boolean;
}

const soRascunho = (motivo: string): DesfechoDaTriagem => ({
  enviada: false,
  motivo,
  temRascunho: false,
});

export async function atendeForaDoHorario(
  portas: PortasDaTriagem,
  e: EntradaDaTriagem,
): Promise<DesfechoDaTriagem> {
  if (msAteAJanelaAbrir(e.janela, e.agora) === null) return soRascunho('dentro_da_janela');
  const periodoInicio = inicioDoPeriodoFechado(e.janela, e.agora);
  if (periodoInicio === null) return soRascunho('sem_periodo');

  const contato = await portas.leContato(e.organizationId, e.contactId);
  if (contato === null) return soRascunho('contato_inexistente');
  if (contato.isBlocked || contato.forceHuman) return soRascunho('opt_out');
  if (contato.isAnonymized) return soRascunho('titular_anonimizado');
  if (contato.phoneNumber && (await portas.ehNumeroInterno(e.organizationId, contato.phoneNumber)))
    return soRascunho('numero_interno');

  const situacao = await portas.situacao(periodoInicio);
  const pacing = await portas.pacing.decide(e.organizationId, e.channelSessionId, e.agora);
  if (!pacing.liberado) return soRascunho(`pacing:${pacing.motivo ?? 'vetado'}`);

  const registraEnvio = async (): Promise<void> => {
    // A mensagem já saiu: falhar aqui reprocessaria o turno e repetiria o envio.
    await portas.pacing
      .registraEnvio(e.organizationId, e.channelSessionId, new Date())
      .catch(() => undefined);
  };

  if (situacao.emergenciaEnviada) return soRascunho('emergencia_com_a_equipe');
  // Antes do teto e da pessoa que respondeu: orientação de emergência não espera.
  if (situacao.pendentes.some(pareceEmergencia)) {
    const envio = await portas.envia({
      chave: `triagem-emergencia:${e.contactId}:${periodoInicio.toISOString()}`,
      body: TEXTO_DE_EMERGENCIA,
      emergencia: true,
    });
    if (envio.saiu) await registraEnvio();
    return { enviada: envio.saiu, motivo: 'emergencia', temRascunho: false };
  }
  if (situacao.pessoaRespondeu) return soRascunho('pessoa_ja_respondeu');
  if (situacao.respostas >= e.triagem.maximoDeRespostas) return soRascunho('teto_de_respostas');

  const primeira = situacao.respostas === 0;
  let rascunho: RascunhoDaTriagem;
  try {
    rascunho = await portas.gera(instrucaoDaTriagem(e.triagem, e.janela, e.agora));
  } catch (err) {
    if (primeira) await portas.avisa().catch(() => undefined);
    throw err;
  }
  const motivo = rascunho.texto === null ? 'sem_resposta' : assuntoQueExigePessoa(rascunho.texto);
  if (rascunho.texto === null || motivo !== null) {
    if (primeira) await portas.avisa().catch(() => undefined);
    return { enviada: false, motivo: motivo ?? 'sem_resposta', temRascunho: true };
  }

  const texto = primeira ? `${e.triagem.apresentacao}\n\n${rascunho.texto}` : rascunho.texto;
  if (!(await portas.reserva(rascunho.id, texto, periodoInicio)))
    return { enviada: false, motivo: 'conversa_mudou', temRascunho: true };

  let envio: { saiu: boolean; messageId: string | null };
  try {
    envio = await portas.envia({ chave: `triagem:${rascunho.id}`, body: texto, emergencia: false });
  } catch (err) {
    // Não se sabe se saiu: nem repete, nem devolve como rascunho pronto.
    await portas.conclui(rascunho.id, 'failed', null).catch(() => undefined);
    return {
      enviada: false,
      motivo: `envio_falhou:${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`,
      temRascunho: true,
    };
  }
  await portas.conclui(rascunho.id, envio.saiu ? 'sent' : 'pending', envio.messageId);
  if (envio.saiu) await registraEnvio();
  return {
    enviada: envio.saiu,
    motivo: envio.saiu ? 'enviada' : 'canal_recusou',
    temRascunho: true,
  };
}

// ---------------------------------------------------------------------------
// Portas de produção
// ---------------------------------------------------------------------------

const PESSOA_RESPONDEU = `exists(select 1 from messages m
   where m.organization_id = $1 and m.conversation_id = $2 and m.direction = 'outbound'
     and m.sent_via in ('user','external_device') and m.created_at >= $3)`;

export function portasDaTriagem(
  pool: pg.Pool,
  supabase: unknown,
  ctx: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    channelSessionId: string;
    janela: JanelaDeAtendimento;
    aviso: string | null;
    agora: Date;
    /** `generateReplyDraft` já ligada ao agente e à conversa. */
    geraRascunho(
      instrucao: string,
      token: string,
    ): Promise<{
      id: string;
      status: string;
      generation_token: string;
      original_body: string | null;
      error_code?: unknown;
    }>;
    log: { warn(mensagem: string, meta?: unknown): void };
  },
): PortasDaTriagem {
  const base = portasDeProducao(pool, supabase, ctx.log);
  const { organizationId: org, conversationId: conversa, contactId: contato } = ctx;
  return {
    leContato: base.leContato,
    ehNumeroInterno: base.ehNumeroInterno,
    pacing: base.pacing,

    async situacao(periodoInicio) {
      const { rows } = await pool.query<{
        pessoa: boolean;
        respostas: number;
        emergencia: boolean;
        pendentes: string[] | null;
      }>(
        `select ${PESSOA_RESPONDEU} as pessoa,
           (select count(*)::int from messages m
             where m.organization_id = $1 and m.contact_id = $4 and m.created_at >= $3
               and m.metadata->>'${MARCA_DA_TRIAGEM}' = 'resposta' and m.status <> 'failed') as respostas,
           exists(select 1 from messages m
             where m.organization_id = $1 and m.contact_id = $4 and m.created_at >= $3
               and m.metadata->>'${MARCA_DA_TRIAGEM}' = 'emergencia' and m.status <> 'failed') as emergencia,
           (select array_agg(m.body) from messages m
             where m.organization_id = $1 and m.conversation_id = $2 and m.direction = 'inbound'
               and m.body is not null
               and m.created_at >= $3::timestamptz - interval '2 hours'
               and m.created_at > coalesce((select max(o.created_at) from messages o
                 where o.organization_id = $1 and o.conversation_id = $2
                   and o.direction = 'outbound' and o.status <> 'failed'), '-infinity')) as pendentes`,
        [org, conversa, periodoInicio, contato],
      );
      const r = rows[0];
      if (!r) throw new Error('triagem_situacao_indisponivel');
      return {
        pessoaRespondeu: r.pessoa,
        respostas: r.respostas,
        emergenciaEnviada: r.emergencia,
        pendentes: r.pendentes ?? [],
      };
    },

    async gera(instrucao) {
      const token = randomUUID();
      const d = await ctx.geraRascunho(instrucao, token);
      // Token diferente = rascunho pedido por uma pessoa, escrito SEM os limites
      // da triagem. `error_code` = alguma trava vetou uma versão do texto.
      const nosso = d.generation_token === token && d.status === 'pending' && d.error_code == null;
      return { id: d.id, texto: nosso ? (d.original_body?.trim() || null) : null };
    },

    async reserva(rascunhoId, texto, periodoInicio) {
      if (msAteAJanelaAbrir(ctx.janela, new Date()) === null) return false;
      const { rowCount } = await pool.query(
        `update ai_reply_drafts d set status = 'sending', edited_body = $5, updated_at = now()
          where d.organization_id = $1 and d.conversation_id = $2 and d.id = $4 and d.status = 'pending'
            and fn_reply_context_current($1, d.id)
            and not ${PESSOA_RESPONDEU}
            and exists(select 1 from ai_agents a where a.organization_id = $1 and a.id = d.agent_id
              and a.operation_mode = 'assisted' and a.paused_at is null)
            and exists(select 1 from contacts c where c.organization_id = $1 and c.id = d.contact_id
              and not c.force_human)
            and exists(select 1 from channel_sessions s where s.organization_id = $1
              and s.id = d.channel_session_id and s.status = 'WORKING')`,
        [org, conversa, periodoInicio, rascunhoId, texto],
      );
      return rowCount === 1;
    },

    async envia({ chave, body, emergencia }) {
      const { rows: antes } = await pool.query<{
        unread_count_for_assignee: number;
        awaiting_since: Date | null;
      }>(
        'select unread_count_for_assignee, awaiting_since from conversations where organization_id = $1 and id = $2',
        [org, conversa],
      );
      const { sendMessageHandler } = await import('@/app/api/v1/messages/_handler');
      const mensagem = await sendMessageHandler(
        supabase as never,
        {
          organization_id: org,
          // A regra dispara, a IA escreve; o texto de emergência ninguém escreveu.
          actor: {
            type: 'webhook_source',
            id: 'agent-engine',
            ...(emergencia ? {} : { textoEscritoPelaIA: true as const }),
          },
          requestId: chave,
        },
        {
          conversation_id: conversa,
          type: 'text',
          body,
          metadata: {
            idempotency_key: chave,
            [MARCA_DA_TRIAGEM]: emergencia ? 'emergencia' : 'resposta',
          },
        },
      );
      // O envio zera "não lida" e a espera da Fila, como se a equipe tivesse
      // atendido. Devolve os dois: quem abre a clínica tem de ver esta conversa.
      await pool
        .query(
          `update conversations
              set unread_count_for_assignee = greatest(unread_count_for_assignee, $3::int, 1),
                  awaiting_since = least(awaiting_since, $4::timestamptz)
            where organization_id = $1 and id = $2`,
          [org, conversa, antes[0]?.unread_count_for_assignee ?? 1, antes[0]?.awaiting_since ?? null],
        )
        .catch((err: unknown) =>
          ctx.log.warn('triagem: conversa pode não aparecer como não lida', {
            conversation_id: conversa,
            error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
          }),
        );
      return { saiu: mensagem.status !== 'failed', messageId: mensagem.id };
    },

    async conclui(rascunhoId, desfecho, messageId) {
      await pool.query(
        `update ai_reply_drafts set status = $3, message_id = $4,
                error_code = case when $3 = 'failed' then 'envio_fora_do_horario_falhou' end,
                updated_at = now()
          where organization_id = $1 and id = $2 and status = 'sending'`,
        [org, rascunhoId, desfecho, messageId],
      );
    },

    async avisa() {
      await enviaAvisoForaDoHorario(base, {
        organizationId: org,
        conversationId: conversa,
        contactId: contato,
        channelSessionId: ctx.channelSessionId,
        texto: ctx.aviso,
        janela: ctx.janela,
        agora: ctx.agora,
      });
    },
  };
}
