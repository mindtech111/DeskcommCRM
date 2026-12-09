/**
 * fn_contatos_feitos (0700): ontem, por pessoa no CRM e por número conectado.
 * Agregado. Sem nome de contato. IA, automação, campanha, grupo e falha ficam
 * de fora. A organização vizinha não entra na conta.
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
const vizinha = randomUUID();
const ana = randomUUID();
const bia = randomUUID();
const contatoA = randomUUID();
const contatoB = randomUUID();
const contatoC = randomUUID();
const sessao = randomUUID();
const sessao2 = randomUUID();
const conversaA = randomUUID();
const conversaB = randomUUID();
const conversaC = randomUUID();
const grupo = randomUUID();
const inicio = "2026-12-08T03:00:00.000Z"; // 00:00 em São Paulo
const fim = "2026-12-09T03:00:00.000Z";
const dentro = "2026-12-08T15:00:00.000Z";
const fora = "2026-12-09T15:00:00.000Z";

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
    `insert into auth.users (id, email, raw_user_meta_data) values
      ($1, $2, '{"full_name":"Ana"}'::jsonb),
      ($3, $4, '{"full_name":"Bia"}'::jsonb)`,
    [ana, `ana-${ana}@invariant.test`, bia, `bia-${bia}@invariant.test`],
  );
  await sql(
    `insert into organizations (id, slug, legal_name, display_name) values
      ($1, $2, 'Contatos Feitos', 'Contatos Feitos'),
      ($3, $4, 'Vizinha', 'Vizinha')`,
    [org, `cf-${org.slice(0, 8)}`, vizinha, `vz-${vizinha.slice(0, 8)}`],
  );
  await sql(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, phone_number, display_name)
     values ($1,$2,$3,'\\x00'::bytea,'+5511999990000','Recepção'),
            ($4,$2,$5,'\\x00'::bytea,'+5511888880000','Financeiro')`,
    [sessao, org, sessao, sessao2, sessao2],
  );
  const contatoInterno = randomUUID();
  const conversaInterna = randomUUID();
  await sql(
    `insert into contacts (id, organization_id, name, phone_number, is_internal) values
      ($1,$2,'Paciente Silva','+5511900000001', false),
      ($3,$2,'Paciente Souza','+5511900000002', false),
      ($4,$2,'Paciente Costa','+5511900000003', false),
      ($5,$2,'Recepção da clínica','+5511900000099', true)`,
    [contatoA, org, contatoB, contatoC, contatoInterno],
  );
  await sql(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group) values
      ($1,$2,$3,$4,'open',false),
      ($5,$2,$6,$4,'open',false),
      ($7,$2,$8,$9,'open',false),
      ($10,$2,$3,$4,'open',true)`,
    [conversaA, org, contatoA, sessao, conversaB, contatoB, conversaC, contatoC, sessao2, grupo],
  );

  const msg = async (
    conversa: string,
    contato: string,
    sess: string,
    via: string,
    usuario: string | null,
    quando: string,
    extra: { status?: string; metadata?: string; type?: string } = {},
  ) => {
    await sql(
      `insert into messages (
         organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_by_user_id, sent_at, metadata
       ) values ($1,$2,$3,$4,$5,'outbound',$6,'oi',$7,$8,$9,$10::jsonb)`,
      [
        org,
        conversa,
        sess,
        contato,
        extra.type ?? "text",
        extra.status ?? "sent",
        via,
        usuario,
        quando,
        extra.metadata ?? "{}",
      ],
    );
  };

  await msg(conversaA, contatoA, sessao, "user", ana, dentro);
  await msg(conversaA, contatoA, sessao, "user", ana, dentro); // mesmo contato
  await msg(conversaB, contatoB, sessao, "user", ana, dentro);
  await msg(conversaC, contatoC, sessao2, "user", bia, dentro);
  await msg(conversaA, contatoA, sessao, "external_device", null, dentro);
  await msg(conversaB, contatoB, sessao, "external_device", null, dentro);
  await msg(conversaC, contatoC, sessao2, "external_device", null, dentro);
  await msg(conversaA, contatoA, sessao, "ai", null, dentro);
  await msg(conversaA, contatoA, sessao, "automation", null, dentro);
  await msg(conversaA, contatoA, sessao, "system", null, dentro);
  await msg(conversaA, contatoA, sessao, "user", ana, dentro, {
    metadata: '{"source":"campaign"}',
  });
  await msg(conversaA, contatoA, sessao, "user", ana, dentro, { status: "failed" });
  await msg(conversaA, contatoA, sessao, "user", ana, fora);
  await msg(grupo, contatoA, sessao, "user", ana, dentro);
  await msg(conversaA, contatoA, sessao, "user", ana, dentro, { type: "reaction" });
  await sql(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'open',false)`,
    [conversaInterna, org, contatoInterno, sessao],
  );
  await msg(conversaInterna, contatoInterno, sessao, "user", ana, dentro);

  await sql(
    `insert into messages (
       organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_by_user_id, sent_at
     ) values ($1,$2,$3,$4,'text','outbound','sent','oi da vizinha','user',$5,$6)`,
    [vizinha, conversaA, sessao, contatoA, ana, dentro],
  );
});

afterAll(async () => {
  await pool.end();
});

async function contar() {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
    const { rows } = await client.query(`select public.fn_contatos_feitos($1,$2,$3) as j`, [
      org,
      inicio,
      fim,
    ]);
    await client.query("commit");
    return rows[0].j as {
      erro?: string;
      total: { mensagens: number; contatos: number };
      por_usuario: Array<{ nome: string; mensagens: number; contatos: number }>;
      por_numero: Array<{ nome: string; numero: string; mensagens: number; contatos: number }>;
    };
  } finally {
    client.release();
  }
}

it("por usuário conta só o que a pessoa mandou pelo CRM, com contatos distintos", async () => {
  const j = await contar();
  expect(j.erro).toBeUndefined();
  const anaLinha = j.por_usuario.find((l) => l.nome === "Ana");
  const biaLinha = j.por_usuario.find((l) => l.nome === "Bia");
  // Ana: duas no contato A + uma no B. Campanha, falha, fora da janela, grupo e reação não entram.
  expect(anaLinha).toMatchObject({ mensagens: 3, contatos: 2 });
  expect(biaLinha).toMatchObject({ mensagens: 1, contatos: 1 });
  expect(JSON.stringify(j)).not.toContain("Paciente");
  // 4 mensagens do CRM + 3 do celular. Os três contatos, cada um uma vez,
  // mesmo quem recebeu pelos dois caminhos.
  expect(j.total).toEqual({ mensagens: 7, contatos: 3 });
});

it("por número soma CRM e celular na mesma sessão", async () => {
  const j = await contar();
  const recepcao = j.por_numero.find((l) => l.numero === "+5511999990000");
  const financeiro = j.por_numero.find((l) => l.numero === "+5511888880000");
  expect(recepcao).toMatchObject({ nome: "Recepção", mensagens: 5, contatos: 2 });
  expect(financeiro).toMatchObject({ nome: "Financeiro", mensagens: 2, contatos: 1 });
});

it("sem o papel service_role a função não devolve a conta", async () => {
  const { rows } = await pool.query(`select public.fn_contatos_feitos($1,$2,$3) as j`, [
    org,
    inicio,
    fim,
  ]);
  expect(rows[0].j.erro).toBe("sem_permissao");
});

it("authenticated não executa a função", async () => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await expect(
      client.query(`select public.fn_contatos_feitos($1,$2,$3)`, [org, inicio, fim]),
    ).rejects.toThrow(/permission denied/i);
    await client.query("rollback");
  } finally {
    client.release();
  }
});
