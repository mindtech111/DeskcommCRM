import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * O relatório de campanhas (migration 0706), medido no Postgres:
 *  - uma venda conta para a ÚLTIMA campanha recebida nos 7 dias antes de fechar,
 *    e só para ela — senão o total somaria a mesma venda duas vezes;
 *  - venda fora do prazo, ou de quem não recebeu, não conta;
 *  - quem respondeu continua contado como lido e entregue;
 *  - a escrita no histórico importado não existe para o usuário logado.
 */
if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${Number(process.env.TEST_DB_PORT ?? 54329)}/postgres`,
  max: 2,
});

const ORG = "07060000-0000-4000-8000-000000000706";
const SESSAO = randomUUID();
const FUNIL = randomUUID();
const ETAPA = randomUUID();
const ANTIGA = randomUUID();
const NOVA = randomUUID();

async function contato(): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into contacts (id, organization_id, display_name) values ($1, $2, 'Rel 706')", [id, ORG]);
  return id;
}
async function recebeu(campanha: string, pessoa: string, enviada: string, extra: { lida?: string; respondeu?: string; status?: string } = {}) {
  await pool.query(
    `insert into campaign_recipients
       (organization_id, campaign_id, contact_id, status, eligibility_status, sent_at, delivered_at, read_at, replied_at)
     values ($1, $2, $3, $4, 'eligible', $5, $5, $6, $7)`,
    [ORG, campanha, pessoa, extra.status ?? "delivered", enviada, extra.lida ?? null, extra.respondeu ?? null],
  );
}
async function vendeu(pessoa: string, quando: string, centavos: number) {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title, status, value_cents)
     values ($1, $2, $3, $4, 'Venda 706', 'open', $5) returning id`,
    [ORG, FUNIL, ETAPA, pessoa, centavos],
  );
  await pool.query("update crm_leads set status = 'won', closed_at = $2 where id = $1", [rows[0]!.id, quando]);
  await pool.query("update crm_leads set closed_at = $2 where id = $1", [rows[0]!.id, quando]);
}

beforeAll(async () => {
  await pool.query(
    "insert into organizations (id, slug, legal_name, display_name) values ($1, 'org-rel-706', 'Rel 706 LTDA', 'Rel 706')",
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
     values ($1, $2, 'rel-706', '\\x00'::bytea)`,
    [SESSAO, ORG],
  );
  await pool.query("insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Rel 706', 'rel-706')", [FUNIL, ORG]);
  await pool.query(
    "insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values ($1, $2, $3, 'Aberto', 'aberto-706', 1)",
    [ETAPA, ORG, FUNIL],
  );
  for (const [id, nome] of [[ANTIGA, "Antiga"], [NOVA, "Nova"]]) {
    await pool.query(
      `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, status)
       values ($1, $2, $3, $4, 'consent', 'completed')`,
      [id, ORG, nome, SESSAO],
    );
  }
  const nasDuas = await contato();
  await recebeu(ANTIGA, nasDuas, "2026-12-01T12:00:00Z", { lida: "2026-12-01T13:00:00Z" });
  await recebeu(NOVA, nasDuas, "2026-12-04T12:00:00Z", {
    lida: "2026-12-04T13:00:00Z",
    respondeu: "2026-12-05T02:30:00Z",
    status: "replied",
  });
  await vendeu(nasDuas, "2026-12-06T12:00:00Z", 50_000);

  const tarde = await contato();
  await recebeu(NOVA, tarde, "2026-12-04T12:00:00Z");
  await vendeu(tarde, "2026-12-11T12:00:00Z", 90_000); // sete dias cravados: fora

  await vendeu(await contato(), "2026-12-05T12:00:00Z", 70_000); // não recebeu
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("relatório de campanhas", () => {
  it("a venda conta uma vez, para a última campanha, dentro de 7 dias", async () => {
    const { rows } = await pool.query("select * from fn_campaigns_report($1)", [ORG]);
    const de = (id: string) => rows.find((r) => r.campaign_id === id);
    expect(de(ANTIGA)).toMatchObject({ sent_count: "1", read_count: "1", order_count: "0", revenue_cents: "0" });
    expect(de(NOVA)).toMatchObject({
      recipients_count: "2",
      sent_count: "2",
      delivered_count: "2",
      read_count: "1",
      reply_count: "1",
      order_count: "1",
      revenue_cents: "50000",
      read_revenue_cents: "50000",
      reply_revenue_cents: "50000",
    });
  });

  it("quem recebeu e pediu para parar continua no total de disparos", async () => {
    const pessoa = await contato();
    await recebeu(ANTIGA, pessoa, "2026-12-01T12:00:00Z");
    await pool.query(
      `update campaign_recipients set status = 'opted_out', eligibility_status = 'excluded', opted_out_at = now()
        where campaign_id = $1 and contact_id = $2`,
      [ANTIGA, pessoa],
    );
    const { rows } = await pool.query("select * from fn_campaigns_report($1) where campaign_id = $2", [ORG, ANTIGA]);
    expect(rows[0]).toMatchObject({ recipients_count: "2", sent_count: "2", opt_out_count: "1", excluded_count: "0" });
  });

  it("a evolução agrupa pelo dia de Brasília", async () => {
    const { rows } = await pool.query(
      "select momento::text, lidas, respostas, receita_cents from fn_campaign_engagement($1, $2, false, 'America/Sao_Paulo')",
      [ORG, NOVA],
    );
    // A resposta foi às 02h30 UTC do dia 5, que ainda é dia 4 em Brasília.
    expect(rows).toEqual([
      { momento: "2026-12-04 00:00:00", lidas: "1", respostas: "1", receita_cents: "0" },
      { momento: "2026-12-06 00:00:00", lidas: "0", respostas: "0", receita_cents: "50000" },
    ]);
  });

  it("usuário logado não grava no histórico importado", async () => {
    const { rows } = await pool.query(
      `select has_table_privilege('authenticated', 'public.imported_campaigns', 'select') as le,
              has_table_privilege('authenticated', 'public.imported_campaigns', 'insert') as grava,
              has_table_privilege('anon', 'public.imported_campaigns', 'select') as anon`,
    );
    expect(rows[0]).toEqual({ le: true, grava: false, anon: false });
  });
});
