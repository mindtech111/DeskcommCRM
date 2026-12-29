/**
 * Triagem fora do horário: o agente ASSISTIDO só responde sozinho com a equipe
 * fora, dentro dos limites. O que se prova aqui é sobretudo o que NÃO sai.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  assuntoQueExigePessoa,
  atendeForaDoHorario,
  instrucaoDaTriagem,
  pareceEmergencia,
  TEXTO_DE_EMERGENCIA,
  type EntradaDaTriagem,
  type PortasDaTriagem,
  type SituacaoDoPeriodo,
} from '@/lib/agent-engine/agent/triagem-fora-do-horario';
import { lerTriagemForaDoHorario } from '@/lib/ai/agents/triagem-config';
import { versionPatchSchema } from '@/lib/ai/agents/validation';

const janela = {
  timezone: 'America/Sao_Paulo',
  start: '08:00',
  end: '18:00',
  weekdays: [1, 2, 3, 4, 5],
};
const APRESENTACAO = 'Olá! Sou a assistente virtual da clínica.';
const triagem = { apresentacao: APRESENTACAO, instrucoes: 'Use tom acolhedor.', maximoDeRespostas: 3 };
/** Quarta 07/10/2026, 20h e 10h em São Paulo. */
const NOITE = new Date('2026-10-07T23:00:00Z');
const DIA = new Date('2026-10-07T13:00:00Z');
const BOA = 'Que bom falar com você! Qual período fica melhor, manhã ou tarde?';

const entrada = (agora = NOITE): EntradaDaTriagem => ({
  organizationId: 'org',
  contactId: 'contato',
  channelSessionId: 'canal',
  janela,
  triagem,
  agora,
});

function cenario(
  o: {
    situacao?: Partial<SituacaoDoPeriodo>;
    texto?: string | null;
    contato?: Partial<{ isBlocked: boolean; forceHuman: boolean; isAnonymized: boolean }>;
    interno?: boolean;
    pacing?: boolean;
    reserva?: boolean;
    saiu?: boolean;
  } = {},
) {
  const portas = {
    leContato: vi.fn(async () => ({
      isBlocked: false,
      forceHuman: false,
      isAnonymized: false,
      phoneNumber: '+5511999990000',
      ...o.contato,
    })),
    ehNumeroInterno: vi.fn(async () => o.interno ?? false),
    pacing: {
      decide: vi.fn(async () =>
        o.pacing === false ? { liberado: false, motivo: 'outside_window' } : { liberado: true },
      ),
      registraEnvio: vi.fn(async () => undefined),
    },
    situacao: vi.fn(async () => ({
      pessoaRespondeu: false,
      respostas: 0,
      emergenciaEnviada: false,
      pendentes: ['Oi, queria saber do acompanhamento'],
      ...o.situacao,
    })),
    gera: vi.fn(async () => ({ id: 'd1', texto: o.texto === undefined ? BOA : o.texto })),
    reserva: vi.fn(async () => o.reserva ?? true),
    envia: vi.fn(async () => ({ saiu: o.saiu ?? true, messageId: 'm1' })),
    conclui: vi.fn(async () => undefined),
    avisa: vi.fn(async () => undefined),
  };
  return portas satisfies PortasDaTriagem;
}

describe('quando a triagem responde', () => {
  it('primeira resposta do período abre com a apresentação e fecha o rascunho', async () => {
    const p = cenario();
    const r = await atendeForaDoHorario(p, entrada());
    expect(r).toEqual({ enviada: true, motivo: 'enviada', temRascunho: true });
    expect(p.envia).toHaveBeenCalledExactlyOnceWith({
      chave: 'triagem:d1',
      body: `${APRESENTACAO}\n\n${BOA}`,
      emergencia: false,
    });
    expect(p.conclui).toHaveBeenCalledWith('d1', 'sent', 'm1');
    expect(p.pacing.registraEnvio).toHaveBeenCalledTimes(1);
  });

  it('da segunda em diante não se apresenta de novo', async () => {
    const p = cenario({ situacao: { respostas: 1 } });
    await atendeForaDoHorario(p, entrada());
    expect(p.envia).toHaveBeenCalledWith(expect.objectContaining({ body: BOA }));
  });

  it('a instrução leva os limites, a volta da equipe e as orientações da empresa', () => {
    const texto = instrucaoDaTriagem(triagem, janela, NOITE);
    expect(texto).toContain('quinta-feira');
    expect(texto).toContain('Não fale de preço');
    expect(texto).toContain('Use tom acolhedor.');
  });
});

describe('quando a triagem NÃO chama a IA nem envia', () => {
  it.each([
    ['dentro do horário', {}, DIA, 'dentro_da_janela'],
    ['opt-out', { contato: { isBlocked: true } }, NOITE, 'opt_out'],
    ['cliente só com pessoa', { contato: { forceHuman: true } }, NOITE, 'opt_out'],
    ['titular anonimizado', { contato: { isAnonymized: true } }, NOITE, 'titular_anonimizado'],
    ['número da própria empresa', { interno: true }, NOITE, 'numero_interno'],
    ['fora da janela de envio do canal', { pacing: false }, NOITE, 'pacing:outside_window'],
    ['pessoa já respondeu', { situacao: { pessoaRespondeu: true } }, NOITE, 'pessoa_ja_respondeu'],
    ['teto de respostas', { situacao: { respostas: 3 } }, NOITE, 'teto_de_respostas'],
    ['emergência já avisada', { situacao: { emergenciaEnviada: true } }, NOITE, 'emergencia_com_a_equipe'],
  ])('%s', async (_nome, opcoes, agora, motivo) => {
    const p = cenario(opcoes);
    expect(await atendeForaDoHorario(p, entrada(agora))).toEqual({
      enviada: false,
      motivo,
      temRascunho: false,
    });
    expect(p.gera).not.toHaveBeenCalled();
    expect(p.envia).not.toHaveBeenCalled();
  });
});

describe('quando a IA escreveu, mas o texto fica como rascunho', () => {
  it('assunto que exige pessoa: não sai, e o aviso fixo cobre a primeira mensagem', async () => {
    const p = cenario({ texto: 'A consulta custa R$ 500.' });
    expect(await atendeForaDoHorario(p, entrada())).toMatchObject({ enviada: false, motivo: 'valor' });
    expect(p.reserva).not.toHaveBeenCalled();
    expect(p.envia).not.toHaveBeenCalled();
    expect(p.avisa).toHaveBeenCalledTimes(1);
  });

  it('rascunho que não é desta triagem não sai', async () => {
    const p = cenario({ texto: null });
    expect(await atendeForaDoHorario(p, entrada())).toMatchObject({
      enviada: false,
      temRascunho: true,
    });
    expect(p.envia).not.toHaveBeenCalled();
  });

  it('a conversa mudou enquanto a IA escrevia: não sai', async () => {
    const p = cenario({ reserva: false });
    expect(await atendeForaDoHorario(p, entrada())).toMatchObject({ motivo: 'conversa_mudou' });
    expect(p.envia).not.toHaveBeenCalled();
  });

  it('o canal recusou: o rascunho volta para revisão e não conta como envio', async () => {
    const p = cenario({ saiu: false });
    expect(await atendeForaDoHorario(p, entrada())).toMatchObject({ enviada: false });
    expect(p.conclui).toHaveBeenCalledWith('d1', 'pending', 'm1');
    expect(p.pacing.registraEnvio).not.toHaveBeenCalled();
  });

  it('erro no envio não vira segunda tentativa', async () => {
    const p = cenario();
    p.envia.mockRejectedValueOnce(new Error('rede'));
    expect(await atendeForaDoHorario(p, entrada())).toMatchObject({ enviada: false, temRascunho: true });
    expect(p.conclui).toHaveBeenCalledWith('d1', 'failed', null);
  });

  it('a IA falhou: o aviso fixo sai e o erro sobe para a fila tentar de novo', async () => {
    const p = cenario();
    p.gera.mockRejectedValueOnce(new Error('sem chave'));
    await expect(atendeForaDoHorario(p, entrada())).rejects.toThrow('sem chave');
    expect(p.avisa).toHaveBeenCalledTimes(1);
  });
});

describe('emergência', () => {
  it('orientação fixa, sem modelo, mesmo com pessoa na conversa e teto esgotado', async () => {
    const p = cenario({
      situacao: { pendentes: ['oi', 'estou com DOR NO PEITO'], pessoaRespondeu: true, respostas: 3 },
    });
    expect(await atendeForaDoHorario(p, entrada())).toMatchObject({ enviada: true, motivo: 'emergencia' });
    expect(p.gera).not.toHaveBeenCalled();
    expect(p.envia).toHaveBeenCalledWith(
      expect.objectContaining({ body: TEXTO_DE_EMERGENCIA, emergencia: true }),
    );
  });

  it.each(['não consigo respirar', 'acho que é um infarto', 'minha mãe desmaiou', 'estou sangrando muito'])(
    'reconhece: %s',
    (t) => expect(pareceEmergencia(t)).toBe(true),
  );
  it.each(['Oi, tudo bem?', 'tenho urgência para agendar', 'quanto custa a consulta?', 'dor nas costas'])(
    'não confunde: %s',
    (t) => expect(pareceEmergencia(t)).toBe(false),
  );
});

describe('texto que só sai com revisão', () => {
  it.each([
    ['São 490 reais', 'valor'],
    ['Temos 10% de desconto', 'valor'],
    ['Pode mandar um PIX', 'cobranca'],
    ['Comece com 2,5 mg', 'medicacao'],
    ['Trabalhamos com Mounjaro', 'medicacao'],
    ['Você vai perder peso rápido', 'conduta'],
    ['Seu horário está confirmado', 'agenda'],
    ['Agendei para quinta', 'agenda'],
    ['a'.repeat(901), 'texto_longo'],
    ['  ', 'vazio'],
  ])('%s', (texto, motivo) => expect(assuntoQueExigePessoa(texto)).toBe(motivo));

  // O contraexemplo: encaminhar o assunto à equipe é a resposta certa.
  it.each([
    BOA,
    'Sobre valores e medicação, a equipe te responde assim que voltar.',
    'Estamos na Alameda Araguaia, 410. Prefere manhã ou tarde?',
    'Anotei sua preferência por terça às 10h. A equipe confirma quando voltar.',
  ])('sai: %s', (texto) => expect(assuntoQueExigePessoa(texto)).toBeNull());
});

describe('configuração', () => {
  const cfg = (after_hours: unknown) => ({ filters: { business_hours: { ...janela, after_hours } } });
  it('lê a configuração ligada, com teto padrão', () => {
    expect(lerTriagemForaDoHorario(cfg({ enabled: true, introduction: APRESENTACAO }))).toEqual({
      apresentacao: APRESENTACAO,
      instrucoes: '',
      maximoDeRespostas: 4,
    });
  });
  it.each([
    ['ausente', undefined],
    ['desligada', { enabled: false, introduction: APRESENTACAO }],
    ['enabled que não é booleano', { enabled: 'true', introduction: APRESENTACAO }],
    ['não diz que é virtual', { enabled: true, introduction: 'Oi, aqui é a Fernanda.' }],
    ['teto fora da faixa', { enabled: true, introduction: APRESENTACAO, max_replies: 99 }],
  ])('%s ⇒ desligada', (_n, v) => expect(lerTriagemForaDoHorario(cfg(v))).toBeNull());

  const salvar = (introduction: string) =>
    versionPatchSchema.safeParse({
      trigger_config: {
        events: ['message'],
        filters: { business_hours: { ...janela, after_hours: { enabled: true, introduction } } },
      },
    });
  it('a tela salva o campo inteiro e recusa apresentação que se passa por pessoa', () => {
    const ok = salvar(APRESENTACAO);
    expect(ok.success && ok.data.trigger_config?.filters.business_hours?.after_hours).toEqual({
      enabled: true,
      introduction: APRESENTACAO,
    });
    expect(salvar('Oi, aqui é a Fernanda.').success).toBe(false);
  });
});
