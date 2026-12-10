/**
 * O funil conta quem passou pela etapa, não a etapa mais alta (0701).
 *
 * Quatro negócios da safra: um passou por agendada e realizada, um pulou as
 * duas e foi para a venda, um está parado em agendada, um é número interno.
 * Agendada tem de ser 2 e realizada 1. O GREATEST antigo contaria o pulo e o
 * interno junto e empurraria as duas etapas para o mesmo número.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

if (!process.env.TEST_DB_CONTAINER) throw new Error("rode via pnpm test:db");

const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 2,
});

const org = randomUUID();
const funil = randomUUID();
const novo = randomUUID();
const agendada = randomUUID();
const realizada = randomUUID();
const venda = randomUUID();
const paciente = randomUUID();
const interno = randomUUID();
const passou = randomUUID();
const pulou = randomUUID();
const parado = randomUUID();
const daClinica = randomUUID();
const inicio = "2026-12-01T03:00:00.000Z";
const fim = "2026-12-09T03:00:00.000Z";
const quando = "2026-12-03T15:00:00.000Z";

async function sql(text: string, params: unknown[] = []) {
  return pool.query(text, params);
}

beforeAll(async () => {
  await sql(`
    do $$
    begin
      if not exists (
        select 1 from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'auth' and p.proname = 'role'
      ) then
        create function auth.role() returns text
        language sql stable
        as $fn$
          select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '')
        $fn$;
      end if;
    end $$;
  `);
  await sql(
    `insert into organizations (id, slug, legal_name, display_name, settings) values
      ($1, $2, 'Painel', 'Painel', $3::jsonb)`,
    [org, `ph-${org.slice(0, 8)}`, JSON.stringify({ numeros_internos: ["+5511987654321"] })],
  );
  await sql(
    `insert into crm_pipelines (id, organization_id, name, slug, is_default) values ($1,$2,'Comercial',$3,false)`,
    [funil, org, `com-${funil.slice(0, 8)}`],
  );
  const etapa = async (id: string, nome: string, slug: string, pos: number, ganho = false) => {
    await sql(
      `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position, is_won, is_lost)
       values ($1,$2,$3,$4,$5,$6,$7,false)`,
      [id, org, funil, nome, slug, pos, ganho],
    );
  };
  await etapa(novo, "Novo contato", "novo", 1);
  await etapa(agendada, "Consulta agendada", "agendada", 2);
  await etapa(realizada, "Consulta realizada", "realizada", 3);
  await etapa(venda, "Venda feita", "venda", 4, true);
  await sql(
    `insert into contacts (id, organization_id, name, phone_number, is_internal) values
      ($1,$2,'Paciente','+5511911112222',false),
      ($3,$2,'Recepção','+5511900000000',false)`,
    [paciente, org, interno],
  );
  const lead = async (id: string, stage: string, contact: string) => {
    await sql(
      `insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id, status, value_cents, created_at)
       values ($1,$2,$3,$4,'Negócio',$5,'open',15000,$6)`,
      [id, org, funil, stage, contact, quando],
    );
  };
  await lead(passou, realizada, paciente);
  await lead(pulou, venda, paciente);
  await lead(parado, agendada, paciente);
  await lead(daClinica, venda, interno);
  await sql(
    `update organizations set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{numeros_internos}', '["+5511900000000"]'::jsonb) where id = $1`,
    [org],
  );
  const mov = async (leadId: string, from: string, to: string) => {
    await sql(
      `insert into crm_lead_activities (organization_id, lead_id, type, source_module, payload, created_at)
       values ($1,$2,'stage_changed','crm',$3::jsonb,$4)`,
      [org, leadId, JSON.stringify({ from_stage_id: from, to_stage_id: to }), quando],
    );
  };
  await mov(passou, novo, agendada);
  await mov(passou, agendada, realizada);
  await mov(pulou, novo, venda);
  await mov(daClinica, novo, agendada);
  await mov(daClinica, agendada, realizada);
  await mov(daClinica, realizada, venda);
});

afterAll(async () => {
  await pool.end();
});

async function painel() {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
    const { rows } = await client.query(
      `select public.fn_painel_comercial_v2($1,$2,$3,$4) as j`,
      [org, inicio, fim, funil],
    );
    await client.query("commit");
    return rows[0].j as {
      erro?: string;
      kpis: { leads: number; agendamentos: number | null; comparecimentos: number | null };
      funil: Array<{ nome: string; chegaram: number }>;
    };
  } finally {
    client.release();
  }
}

it("agendada e realizada contam a passagem, e o número interno fica de fora", async () => {
  const j = await painel();
  expect(j.erro).toBeUndefined();
  const porNome = Object.fromEntries(j.funil.map((e) => [e.nome, e.chegaram]));
  expect(j.kpis.leads).toBe(3);
  expect(porNome["Consulta agendada"]).toBe(2);
  expect(porNome["Consulta realizada"]).toBe(1);
  expect(j.kpis.agendamentos).toBe(2);
  expect(j.kpis.comparecimentos).toBe(1);
  expect(porNome["Venda feita"]).toBe(1);
});
