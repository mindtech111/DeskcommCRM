/**
 * A rodada inteira, com o envio dublado: o que segura uma campanha no número
 * oficial, e o que não pode segurar.
 *
 * O caso que originou o arquivo: número oficial recém-ativado ficava preso no
 * limite de aquecimento (20 no primeiro dia), que existe para proteger número
 * não oficial de banimento.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { bancoEmMemoria, type Linha } from "@/tests/helpers/banco-em-memoria";

const envio = vi.hoisted(() => ({ paraQuem: [] as string[], enviadosHoje: 0, ativadoEm: null as Date | null }));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/channels/limite-oficial", () => ({ folgaDaContaOficial: async () => ({ liberaEm: null }) }));
vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: async (_: unknown, __: string, contato: string) => ({ conversation_id: `conversa-${contato}` }),
}));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({
    knobs: { ...PACING_DEFAULTS, timezone: "America/Sao_Paulo" },
    numberActivatedAt: envio.ativadoEm,
  }),
  loadPacingState: async () => ({
    lastSentAt: null,
    sentToday: envio.enviadosHoje,
    numberActivatedAt: envio.ativadoEm,
  }),
  recordSend: async () => undefined,
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: async (_: unknown, ctx: { internalMessageId: string; proactiveContext: { contactId: string } }) => {
    envio.paraQuem.push(ctx.proactiveContext.contactId);
    return { id: ctx.internalMessageId, status: "sent" };
  },
}));

import { rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";

// Segunda-feira, 12h em São Paulo: dentro da janela padrão.
const AGORA = new Date("2026-12-28T15:00:00.000Z");
const HOJE_CEDO = "2026-12-28T12:00:00.000Z";

let tabelas: Record<string, Linha[]>;

const campanha = (id: string, extra: Linha = {}): Linha => ({
  id,
  organization_id: "o1",
  organizations: { status: "active" },
  channel_session_id: "n1",
  status: "running",
  started_at: `2026-12-28T1${id.at(-1)}:00:00.000Z`,
  message_body: "Olá",
  meta_template_name: "modelo_a",
  meta_template_language: "pt_BR",
  meta_template_values: {},
  daily_limit: 250,
  audience_filter: {},
  ...extra,
});

const pessoa = (id: string, campaignId: string, extra: Linha = {}): Linha => ({
  id: `r-${id}`,
  organization_id: "o1",
  campaign_id: campaignId,
  contact_id: id,
  recipient_address: `+55439999000${id.at(-1)}0`,
  status: "pending",
  created_at: HOJE_CEDO,
  contacts: { id, name: "Pessoa", phone_number: `+55439999000${id.at(-1)}0` },
  ...extra,
});

const rodar = () => rodarUmaRodadaDeCampanha(bancoEmMemoria(tabelas), AGORA);

beforeEach(() => {
  envio.paraQuem = [];
  envio.enviadosHoje = 0;
  envio.ativadoEm = new Date("2026-12-28T10:00:00.000Z");
  tabelas = {
    campaigns: [campanha("c1")],
    campaign_recipients: [pessoa("p1", "c1")],
    channel_sessions: [
      { id: "n1", organization_id: "o1", provider: "meta_cloud", status: "WORKING", daily_message_limit: 20 },
    ],
  };
});

describe("aquecimento e teto do número", () => {
  it("no número oficial não seguram a campanha", async () => {
    envio.enviadosHoje = 60;
    expect(await rodar()).toMatchObject({ enviadas: 1 });
    expect(envio.paraQuem).toEqual(["p1"]);
  });

  it("no número não oficial continuam segurando", async () => {
    tabelas.channel_sessions![0]!.provider = "waha";
    envio.enviadosHoje = 60;
    expect(await rodar()).toMatchObject({ enviadas: 0, detalhe: "c1:canal:sem_numero_livre" });
    expect(envio.paraQuem).toEqual([]);
  });

  it("canal de tipo desconhecido é tratado como não oficial", async () => {
    tabelas.channel_sessions![0]!.provider = "canal_novo";
    envio.enviadosHoje = 60;
    expect((await rodar()).enviadas).toBe(0);
  });
});

describe("limite por dia da campanha", () => {
  beforeEach(() => {
    tabelas.campaigns = [campanha("c1", { daily_limit: 2 })];
    tabelas.campaign_recipients = [
      pessoa("p1", "c1", { status: "sent", sent_at: HOJE_CEDO }),
      pessoa("p2", "c1", { status: "sent", sent_at: HOJE_CEDO }),
      pessoa("p3", "c1"),
    ];
  });

  it("para ao bater, sem adiar ninguém, e volta se o limite subir no mesmo dia", async () => {
    expect(await rodar()).toMatchObject({ enviadas: 0, detalhe: "c1:ritmo:limite_diario" });
    expect(tabelas.campaign_recipients![2]!.next_attempt_at).toBeUndefined();
    tabelas.campaigns![0]!.daily_limit = 3;
    expect((await rodar()).enviadas).toBe(1);
    expect(envio.paraQuem).toEqual(["p3"]);
  });

  it("sem limite escolhido, vale o padrão de 250", async () => {
    tabelas.campaigns![0]!.daily_limit = null;
    tabelas.campaign_recipients = [
      ...Array.from({ length: 250 }, (_, i) => pessoa(`x${i}`, "c1", { status: "sent", sent_at: HOJE_CEDO })),
      pessoa("p3", "c1"),
    ];
    expect((await rodar()).detalhe).toBe("c1:ritmo:limite_diario");
  });

  it("não prende a outra campanha do mesmo número", async () => {
    tabelas.campaigns!.push(campanha("c2"));
    tabelas.campaign_recipients!.push(pessoa("p4", "c2"));
    expect((await rodar()).enviadas).toBe(1);
    expect(envio.paraQuem).toEqual(["p4"]);
  });
});

describe("espera pedida pela Meta e agendamento", () => {
  it("com uma pessoa em espera pedida pela Meta, ninguém da campanha recebe", async () => {
    tabelas.campaign_recipients!.unshift(
      pessoa("p2", "c1", { last_error_code: "130429", next_attempt_at: "2026-12-28T15:05:00.000Z" }),
    );
    expect(await rodar()).toMatchObject({ enviadas: 0, detalhe: "c1:ritmo:pedido_da_plataforma" });
  });

  it("a agendada começa na hora marcada; a reagendada mantém o primeiro início", async () => {
    const antigo = "2026-12-24T14:14:00.000Z";
    tabelas.campaigns = [
      campanha("c1", { status: "scheduled", scheduled_at: "2026-12-28T14:59:00.000Z", started_at: null }),
      campanha("c2", { status: "scheduled", scheduled_at: "2026-12-28T14:59:00.000Z", started_at: antigo }),
      campanha("c3", { status: "scheduled", scheduled_at: "2026-12-29T12:00:00.000Z", started_at: null }),
    ];
    tabelas.campaign_recipients!.push(pessoa("p2", "c2"), pessoa("p3", "c3"));
    await rodar();
    expect(tabelas.campaigns.map((c) => [c.status, c.started_at])).toEqual([
      ["running", AGORA.toISOString()],
      ["running", antigo],
      ["scheduled", null],
    ]);
  });
});
