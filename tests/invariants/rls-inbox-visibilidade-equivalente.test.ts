/**
 * 0709 — conversations, messages e crm_lead_activities veem exatamente o
 * mesmo conjunto que fn_can_view_conversation / fn_can_view_lead.
 *
 * A policy nova resolve papel e modo uma vez por consulta. Sem o teste de
 * equivalência, um ramo a menos (own vs own_and_unassigned, suporte,
 * platform admin) passaria despercebido: a lista abriria mais rápido e
 * mostraria linha a mais ou a menos.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG_ALL = "e709e709-0709-4000-8000-000000000010";
const ORG_OWN = "e709e709-0709-4000-8000-000000000011";
const ORG_FILA = "e709e709-0709-4000-8000-000000000012";
const VIEWER = "e709e709-0709-4000-8000-000000000001";
const AGENT = "e709e709-0709-4000-8000-000000000002";
const OTHER = "e709e709-0709-4000-8000-000000000003";
const MANAGER = "e709e709-0709-4000-8000-000000000004";
const ADMIN = "e709e709-0709-4000-8000-000000000005";
const PLAT = "e709e709-0709-4000-8000-000000000006";
const SUPPORT = "e709e709-0709-4000-8000-000000000007";
const SESSION_SUPPORT = "e709e709-0709-4000-8000-0000000000s1".replace("s", "a");
const SUPPORT_ROW = "e709e709-0709-4000-8000-0000000000s2".replace("s", "b");

function uid(n: number): string {
  return `e709e709-0709-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function asUser(userId: string, extraClaims = ""): string {
  const claims = extraClaims
    ? `{"sub":"${userId}",${extraClaims}}`
    : `{"sub":"${userId}"}`;
  return `
    set role authenticated;
    select set_config('request.jwt.claims', '${claims}', false);
  `;
}

function claimsSql(userId: string, extraClaims = ""): string {
  const claims = extraClaims
    ? `{"sub":"${userId}",${extraClaims}}`
    : `{"sub":"${userId}"}`;
  return `select set_config('request.jwt.claims', '${claims}', false);`;
}

function ids(script: string): string {
  return sql(script)
    .split("\n")
    .filter((l) => /^[0-9a-f-]{36}$/.test(l))
    .join(",");
}

function divergenciaConversas(userId: string, extraClaims = ""): string {
  const esperado = ids(`
    reset role;
    ${claimsSql(userId, extraClaims)}
    select c.id from public.conversations c
     where public.fn_can_view_conversation(c.organization_id, c.assigned_to_user_id)
     order by 1;
  `);
  const visto = ids(`
    ${asUser(userId, extraClaims)}
    select c.id from public.conversations c order by 1;
  `);
  return esperado === visto ? "0|0" : `esperado=${esperado} visto=${visto}`;
}

function divergenciaAtividades(userId: string, extraClaims = ""): string {
  const esperado = ids(`
    reset role;
    ${claimsSql(userId, extraClaims)}
    select a.id from public.crm_lead_activities a
      join public.crm_leads l on l.id = a.lead_id
     where public.fn_can_view_lead(l.organization_id, l.owner_user_id)
     order by 1;
  `);
  const visto = ids(`
    ${asUser(userId, extraClaims)}
    select a.id from public.crm_lead_activities a order by 1;
  `);
  return esperado === visto ? "0|0" : `esperado=${esperado} visto=${visto}`;
}

function divergenciaMensagens(userId: string, extraClaims = ""): string {
  const esperado = ids(`
    reset role;
    ${claimsSql(userId, extraClaims)}
    select m.id from public.messages m
      join public.conversations c on c.id = m.conversation_id
     where public.fn_can_view_conversation(c.organization_id, c.assigned_to_user_id)
        or public.fn_is_platform_admin()
     order by 1;
  `);
  const visto = ids(`
    ${asUser(userId, extraClaims)}
    select m.id from public.messages m order by 1;
  `);
  return esperado === visto ? "0|0" : `esperado=${esperado} visto=${visto}`;
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${VIEWER}', 'rls-0709-viewer@invariant.test'),
      ('${AGENT}', 'rls-0709-agent@invariant.test'),
      ('${OTHER}', 'rls-0709-other@invariant.test'),
      ('${MANAGER}', 'rls-0709-mgr@invariant.test'),
      ('${ADMIN}', 'rls-0709-admin@invariant.test'),
      ('${PLAT}', 'rls-0709-plat@invariant.test'),
      ('${SUPPORT}', 'rls-0709-support@invariant.test')
    on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG_ALL}', 'rls-0709-all', 'RLS 0709 all', 'RLS 0709 all', '{"visibility_mode":"all"}'),
      ('${ORG_OWN}', 'rls-0709-own', 'RLS 0709 own', 'RLS 0709 own', '{"visibility_mode":"own"}'),
      ('${ORG_FILA}', 'rls-0709-fila', 'RLS 0709 fila', 'RLS 0709 fila', '{}')
    on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${VIEWER}', '${ORG_FILA}', 'viewer', now()),
      ('${AGENT}', '${ORG_FILA}', 'agent', now()),
      ('${AGENT}', '${ORG_OWN}', 'agent', now()),
      ('${AGENT}', '${ORG_ALL}', 'agent', now()),
      ('${OTHER}', '${ORG_FILA}', 'agent', now()),
      ('${OTHER}', '${ORG_OWN}', 'agent', now()),
      ('${OTHER}', '${ORG_ALL}', 'agent', now()),
      ('${MANAGER}', '${ORG_FILA}', 'manager', now()),
      ('${ADMIN}', '${ORG_FILA}', 'admin', now())
    on conflict (user_id, organization_id) do nothing;
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
      values ('${PLAT}', '${PLAT}', 'full', false, 'sonda 0709'),
             ('${SUPPORT}', '${SUPPORT}', 'full', false, 'sonda 0709 suporte')
    on conflict (user_id) do update set revoked_at = null, scope = 'full';
    insert into auth.sessions (id, user_id, aal)
      values ('${SESSION_SUPPORT}', '${SUPPORT}', 'aal1')
    on conflict do nothing;
    insert into public.platform_support_sessions
      (id, organization_id, actor_user_id, auth_session_id, access_mode, expires_at)
      values ('${SUPPORT_ROW}', '${ORG_FILA}', '${SUPPORT}', '${SESSION_SUPPORT}', 'full', now() + interval '30 minutes')
    on conflict do nothing;
  `);

  for (const [org, tag] of [
    [ORG_ALL, "all"],
    [ORG_OWN, "own"],
    [ORG_FILA, "fila"],
  ] as const) {
    const session = uid(org === ORG_ALL ? 0x201 : org === ORG_OWN ? 0x202 : 0x203);
    const pipe = uid(org === ORG_ALL ? 0x301 : org === ORG_OWN ? 0x302 : 0x303);
    const stage = uid(org === ORG_ALL ? 0x401 : org === ORG_OWN ? 0x402 : 0x403);
    sql(`
      do $s$ begin
        insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
          values ('${session}', '${org}', 'rls-0709-${tag}', '\\x00'::bytea);
      exception when unique_violation then null; end $s$;
      insert into public.crm_pipelines (id, organization_id, name, slug)
        values ('${pipe}', '${org}', 'Funil ${tag}', 'funil-0709-${tag}')
      on conflict (id) do nothing;
      insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
        values ('${stage}', '${org}', '${pipe}', 'Novo', 'novo', 1000)
      on conflict (id) do nothing;
    `);
    const donos: Array<string | null> = [AGENT, OTHER, null];
    donos.forEach((dono, i) => {
      const contact = uid(0x500 + (org === ORG_ALL ? 0 : org === ORG_OWN ? 10 : 20) + i);
      const conv = uid(0x600 + (org === ORG_ALL ? 0 : org === ORG_OWN ? 10 : 20) + i);
      const lead = uid(0x700 + (org === ORG_ALL ? 0 : org === ORG_OWN ? 10 : 20) + i);
      const act = uid(0x800 + (org === ORG_ALL ? 0 : org === ORG_OWN ? 10 : 20) + i);
      const msg = uid(0x900 + (org === ORG_ALL ? 0 : org === ORG_OWN ? 10 : 20) + i);
      sql(`
        insert into public.contacts (id, organization_id, display_name)
          values ('${contact}', '${org}', 'c-${tag}-${i}') on conflict (id) do nothing;
        insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at)
          values ('${conv}', '${org}', '${contact}', '${session}', 'open', ${dono ? `'${dono}'` : "null"}, ${dono ? "now()" : "null"})
        on conflict (id) do nothing;
        insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, owner_user_id, position_in_stage)
          values ('${lead}', '${org}', '${pipe}', '${stage}', '${contact}', 'lead-${tag}-${i}', ${dono ? `'${dono}'` : "null"}, ${i + 1})
        on conflict (id) do nothing;
        insert into public.crm_lead_activities (id, organization_id, lead_id, contact_id, source_module, type, payload)
          values ('${act}', '${org}', '${lead}', '${contact}', 'invariant', 'note', '{}'::jsonb)
        on conflict (id) do nothing;
        insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body)
          values ('${msg}', '${org}', '${conv}', '${session}', '${contact}', 'text', 'inbound', 'oi')
        on conflict (id) do nothing;
      `);
    });
  }
});

describe("0709 — a leitura nova vê o mesmo que a função antiga", () => {
  const casos: Array<[string, string, string]> = [
    ["viewer", VIEWER, ""],
    ["agent", AGENT, ""],
    ["manager", MANAGER, ""],
    ["admin", ADMIN, ""],
    ["platform admin", PLAT, ""],
    ["suporte", SUPPORT, `"session_id":"${SESSION_SUPPORT}"`],
  ];

  for (const [nome, user, claims] of casos) {
    it(`${nome}: conversas, mensagens e atividades coincidem com a função`, () => {
      expect(divergenciaConversas(user, claims), `${nome} conversas`).toBe("0|0");
      expect(divergenciaMensagens(user, claims), `${nome} mensagens`).toBe("0|0");
      expect(divergenciaAtividades(user, claims), `${nome} atividades`).toBe("0|0");
    });
  }

  it("o plano da lista de conversas não chama fn_can_view_conversation por linha", () => {
    const plano = sql(`
      reset role;
      analyze public.conversations;
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${MANAGER}"}', false);
      explain (costs off)
      select id from public.conversations
       where organization_id = '${ORG_FILA}'
       order by id;
    `);
    expect(plano).toContain("InitPlan");
    expect(plano).not.toContain("fn_can_view_conversation");
  });

  it("o plano da timeline não chama fn_can_view_lead por linha", () => {
    const plano = sql(`
      reset role;
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${MANAGER}"}', false);
      explain (costs off)
      select id from public.crm_lead_activities
       where organization_id = '${ORG_FILA}'
       order by performed_at desc
       limit 12;
    `);
    expect(plano).not.toContain("fn_can_view_lead");
  });
});
