/**
 * As portas de produção da triagem contra o Postgres real: contagem do período,
 * a reserva do rascunho e a conversa que continua esperando a equipe.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { seedGov, GOV_AGENT_A, GOV_AGENT_B, GOV_VIEWER } from "./gov-helpers";
import { criarOrigemDeFollowup } from "./followup-service-origin";
import { portasDaTriagem } from "@/lib/agent-engine/agent/triagem-fora-do-horario";

const enviar = vi.hoisted(() => vi.fn());
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: enviar }));

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 6,
});
beforeAll(() => seedGov());
beforeEach(() => enviar.mockReset());
afterAll(() => pool.end());
async function fixture() {
  const org = randomUUID(),
    contact = randomUUID(),
    agent = randomUUID(),
    version = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Replies','Replies')",
    [org],
  );
  for (const [user, role] of [
    [GOV_AGENT_A, "agent"],
    [GOV_AGENT_B, "agent"],
    [GOV_VIEWER, "viewer"],
  ])
    await pool.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,$3,now())",
      [org, user, role],
    );
  await pool.query("insert into contacts(id,organization_id,name) values($1,$2,'Contato')", [
    contact,
    org,
  ]);
  const boundary = await criarOrigemDeFollowup(pool, org, contact),
    conversation = boundary.conversation_id;
  await pool.query(
    "update conversations set assigned_to_user_id=$1 where organization_id=$2 and id=$3",
    [GOV_AGENT_A, org, conversation],
  );
  const channel = (
    await pool.query(
      "select channel_session_id from conversations where organization_id=$1 and id=$2",
      [org, conversation],
    )
  ).rows[0].channel_session_id;
  await pool.query(
    "insert into ai_agents(id,organization_id,name,system_prompt,operation_mode) values($1,$2,'Assistente','Ajude com informações confirmadas.','assisted')",
    [agent, org],
  );
  await pool.query(
    "insert into ai_agent_versions(id,organization_id,agent_id,version_number,system_prompt,provider,model,channel_session_id,status) values($1,$2,$3,1,'Ajude com informações confirmadas.','anthropic','test-model',$4,'published')",
    [version, org, agent, channel],
  );
  await pool.query(
    "update ai_agents set published_version_id=$1 where organization_id=$2 and id=$3",
    [version, org, agent],
  );
  return { org, contact, agent, version, conversation, channel, boundary };
}
type F = Awaited<ReturnType<typeof fixture>>;

/** Janela de um minuto num dia que não é hoje: agora está sempre fechada. */
const janela = {
  timezone: "UTC",
  start: "00:00",
  end: "00:01",
  weekdays: [(new Date().getUTCDay() + 3) % 7],
};
const PERIODO = new Date(Date.now() - 3 * 3600_000);

const portas = (f: F, erro: string | null = null, outroToken = false) =>
  portasDaTriagem(pool, {}, {
    organizationId: f.org,
    conversationId: f.conversation,
    contactId: f.contact,
    channelSessionId: f.channel,
    janela,
    aviso: null,
    agora: new Date(),
    geraRascunho: async (_instrucao, token) => {
      const d = (
        await pool.query("select * from fn_reply_begin($1,$2,$3,$4,$5)", [
          f.org, f.conversation, f.agent, f.version, outroToken ? randomUUID() : token,
        ])
      ).rows[0];
      return (
        await pool.query(
          "update ai_reply_drafts set status='pending',original_body='Olá',error_code=$2 where id=$1 returning *",
          [d.id, erro],
        )
      ).rows[0];
    },
    log: { warn: vi.fn() },
  });

async function mensagem(
  f: F,
  direction: "inbound" | "outbound",
  body: string,
  extra: { via?: string; metadata?: object; status?: string; minutos?: number } = {},
) {
  return (
    await pool.query(
      `insert into messages(organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,body,sent_via,metadata,created_at)
       values($1,$2,$3,$4,'text',$5,$6,$7,$8,$9,now()-$10*interval '1 minute') returning id`,
      [f.org, f.conversation, f.channel, f.contact, direction,
        extra.status ?? (direction === "inbound" ? "delivered" : "sent"), body,
        extra.via ?? (direction === "inbound" ? "external_device" : "user"),
        extra.metadata ?? {}, extra.minutos ?? 0],
    )
  ).rows[0].id as string;
}
const estado = async (f: F, id: string) =>
  (await pool.query("select status,edited_body,message_id,error_code from ai_reply_drafts where organization_id=$1 and id=$2", [f.org, id])).rows[0];

it("situação do período: conta só a triagem que saiu, e só o que o cliente ainda espera", async () => {
  const f = await fixture();
  await mensagem(f, "outbound", "ontem", { minutos: 600 });
  await mensagem(f, "inbound", "já respondida", { minutos: 60 });
  await mensagem(f, "outbound", "ia", { via: "ai", metadata: { triagem_fora_do_horario: "resposta" }, minutos: 50 });
  await mensagem(f, "outbound", "ia falhou", { via: "ai", status: "failed", metadata: { triagem_fora_do_horario: "resposta" }, minutos: 40 });
  await mensagem(f, "inbound", "pendente", { minutos: 30 });
  expect(await portas(f).situacao(PERIODO)).toEqual({
    pessoaRespondeu: false, respostas: 1, emergenciaEnviada: false, pendentes: ["pendente"],
  });
  await mensagem(f, "outbound", "Fernanda pelo celular", { via: "external_device" });
  await mensagem(f, "outbound", "192", { via: "automation", metadata: { triagem_fora_do_horario: "emergencia" } });
  expect(await portas(f).situacao(PERIODO)).toMatchObject({ pessoaRespondeu: true, emergenciaEnviada: true });
});

it("só usa o rascunho que ela pediu e que passou sem veto", async () => {
  expect((await portas(await fixture()).gera("i")).texto).toBe("Olá");
  expect((await portas(await fixture(), null, true).gera("i")).texto).toBeNull();
  expect((await portas(await fixture(), "promessa").gera("i")).texto).toBeNull();
});

it("reserva uma vez só, e conclui", async () => {
  const f = await fixture(), p = portas(f), d = await p.gera("i");
  const duas = await Promise.all([p.reserva(d.id, "final", PERIODO), p.reserva(d.id, "final", PERIODO)]);
  expect(duas.filter(Boolean)).toHaveLength(1);
  const m = await mensagem(f, "outbound", "final", { via: "ai" });
  await p.conclui(d.id, "sent", m);
  expect(await estado(f, d.id)).toEqual({ status: "sent", edited_body: "final", message_id: m, error_code: null });
});

it.each<[string, (f: F) => Promise<unknown>]>([
  ["mensagem nova do cliente", (f) => mensagem(f, "inbound", "mais uma coisa")],
  ["pessoa respondeu", (f) => mensagem(f, "outbound", "oi")],
  ["conversa trocou de dono", (f) => pool.query("update conversations set assigned_to_user_id=$2 where id=$1", [f.conversation, GOV_AGENT_B])],
  ["agente pausado", (f) => pool.query("update ai_agents set paused_at=now() where id=$1", [f.agent])],
  ["contato bloqueado", (f) => pool.query("update contacts set is_blocked=true where id=$1", [f.contact])],
  ["contato só com pessoa", (f) => pool.query("update contacts set force_human=true where id=$1", [f.contact])],
  ["canal caiu", (f) => pool.query("update channel_sessions set status='STOPPED' where id=$1", [f.channel])],
])("não reserva: %s", async (_nome, muda) => {
  const f = await fixture(), p = portas(f), d = await p.gera("i");
  await muda(f);
  expect(await p.reserva(d.id, "final", PERIODO)).toBe(false);
});

it("a resposta da IA não tira a conversa da frente da equipe", async () => {
  const f = await fixture();
  const espera = new Date(Date.now() - 20 * 60_000);
  await pool.query(
    "update conversations set unread_count_for_assignee=2,last_inbound_at=now(),awaiting_since=$2 where id=$1",
    [f.conversation, espera],
  );
  enviar.mockImplementation(async () => {
    await pool.query(
      "update conversations set unread_count_for_assignee=0,awaiting_since=last_inbound_at where id=$1",
      [f.conversation],
    );
    return { id: randomUUID(), status: "sent" };
  });
  expect((await portas(f).envia({ chave: "k", body: "Olá", emergencia: false })).saiu).toBe(true);
  const c = (await pool.query("select unread_count_for_assignee n,awaiting_since a from conversations where id=$1", [f.conversation])).rows[0];
  expect(c.n).toBe(2);
  expect(c.a.getTime()).toBe(espera.getTime());
  expect(enviar.mock.calls[0]![1].actor).toEqual({ type: "webhook_source", id: "agent-engine", textoEscritoPelaIA: true });
  expect(enviar.mock.calls[0]![2].metadata).toEqual({ idempotency_key: "k", triagem_fora_do_horario: "resposta" });
});
