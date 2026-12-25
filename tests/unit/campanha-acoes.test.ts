/** Duplicar, retomar, preparar e voltar a rascunho, contra um banco em memória. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { bancoEmMemoria, type Linha } from "@/tests/helpers/banco-em-memoria";

import {
  carregarCampanha,
  duplicarAcao,
  iniciarAcao,
  prepararAcao,
  voltarParaRascunhoAcao,
  type CampanhaCarregada,
} from "@/lib/campanhas/acoes";

const AGORA = new Date("2026-12-28T15:00:00.000Z");
let campanha: Linha;
let pessoa: Linha;
let tabelas: Record<string, Linha[]>;
let db: never;

const carregada = () => campanha as unknown as CampanhaCarregada;

beforeEach(() => {
  campanha = {
    id: "c1",
    organization_id: "o1",
    name: "Campanha de teste",
    status: "ready",
    channel_session_id: "n1",
    message_body: "Olá, {{nome}}",
    base_legal: "consent",
    lia_ref: null,
    audience_filter: { com_alguma_tag: ["vip"], funis: ["f1"] },
    audience_version: 1,
    content_version: 1,
    meta_template_name: "modelo_a",
    meta_template_language: "pt_BR",
    meta_template_values: { "1": "{{nome}}" },
    daily_limit: 250,
    pipeline_id: "f1",
    stage_id: "e1",
    agent_id: "a1",
    reply_assignment_mode: "round_robin",
    reply_assignee_user_id: null,
    reply_assignee_user_ids: ["u1", "u2"],
    started_at: null,
    scheduled_at: null,
  };
  pessoa = {
    id: "r1",
    organization_id: "o1",
    campaign_id: "c1",
    status: "pending",
    eligibility_status: "eligible",
    sent_at: null,
  };
  tabelas = {
    campaigns: [campanha],
    campaign_recipients: [pessoa],
    // Canal não oficial: a conferência do modelo tem teste próprio, abaixo.
    channel_sessions: [
      { id: "n1", organization_id: "o1", provider: "waha" },
      { id: "n2", organization_id: "o1", provider: "waha" },
    ],
    campaign_channel_sessions: [{ organization_id: "o1", campaign_id: "c1", channel_session_id: "n2" }],
  };
  db = bancoEmMemoria(tabelas);
});

describe("duplicar", () => {
  it("leva o destino da resposta e os números extras", async () => {
    const r = await duplicarAcao(db, carregada(), "u9");
    expect(r.ok).toBe(true);
    const copia = tabelas.campaigns!.find((c) => c.id !== "c1")!;
    expect(copia).toMatchObject({
      pipeline_id: "f1",
      stage_id: "e1",
      agent_id: "a1",
      reply_assignment_mode: "round_robin",
      reply_assignee_user_ids: ["u1", "u2"],
      daily_limit: 250,
    });
    expect(
      tabelas.campaign_channel_sessions!.filter((l) => l.campaign_id === copia.id).map((l) => l.channel_session_id),
    ).toEqual(["n2"]);
  });

  it("a leitura da campanha pede ao banco as colunas que a cópia usa", async () => {
    let pedido = "";
    const espiao = { from: () => ({ select: (c: string) => ((pedido = c), { eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) };
    await carregarCampanha(espiao as never, "o1", "c1").catch(() => undefined);
    for (const coluna of ["started_at", "pipeline_id", "stage_id", "agent_id", "reply_assignment_mode", "reply_assignee_user_id", "reply_assignee_user_ids"]) {
      expect(pedido).toContain(coluna);
    }
  });
});

describe("retomar", () => {
  it("mantém o início da primeira vez", async () => {
    Object.assign(campanha, { status: "paused", started_at: "2026-12-24T14:14:00.000Z" });
    expect((await iniciarAcao(db, carregada(), AGORA)).ok).toBe(true);
    expect(campanha).toMatchObject({ status: "running", started_at: "2026-12-24T14:14:00.000Z" });
  });

  it("na primeira vez, o início é agora", async () => {
    expect((await iniciarAcao(db, carregada(), AGORA)).ok).toBe(true);
    expect(campanha.started_at).toBe(AGORA.toISOString());
  });
});

describe("voltar para rascunho", () => {
  it.each(["ready", "scheduled", "paused"])("de %s, libera a edição e descarta a lista", async (status) => {
    Object.assign(campanha, { status, scheduled_at: AGORA.toISOString(), snapshot_eligible: 1 });
    expect((await voltarParaRascunhoAcao(db, carregada())).ok).toBe(true);
    expect(campanha).toMatchObject({ status: "draft", scheduled_at: null, snapshot_eligible: 0 });
    expect(tabelas.campaign_recipients).toHaveLength(0);
  });

  it.each(["queued", "sending", "sent", "delivered", "read", "replied", "failed"])(
    "com uma pessoa em %s, recusa e não apaga nada",
    async (status) => {
      Object.assign(campanha, { status: "paused" });
      pessoa.status = status;
      expect(await voltarParaRascunhoAcao(db, carregada())).toMatchObject({ ok: false, status: 409 });
      expect([campanha.status, tabelas.campaign_recipients!.length]).toEqual(["paused", 1]);
    },
  );

  it("em andamento, recusa", async () => {
    campanha.status = "running";
    expect((await voltarParaRascunhoAcao(db, carregada())).ok).toBe(false);
    expect(tabelas.campaign_recipients).toHaveLength(1);
  });
});

describe("preparar no número oficial", () => {
  it("sem modelo aprovado, avisa antes de montar a lista", async () => {
    campanha.status = "draft";
    tabelas.channel_sessions![0]!.provider = "meta_cloud";
    tabelas.whatsapp_templates = [];
    expect(await prepararAcao(db, carregada(), AGORA)).toMatchObject({ ok: false, status: 422 });
    expect([campanha.status, tabelas.campaign_recipients!.length]).toEqual(["draft", 1]);
  });
});
