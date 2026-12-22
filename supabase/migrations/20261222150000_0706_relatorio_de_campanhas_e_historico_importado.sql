-- manifest: Histórico de campanhas feitas em outra ferramenta (só totais, sem pessoa) e o relatório por campanha somado no banco, com receita atribuída em 7 dias.
-- 0706: relatório de campanhas e histórico importado
--
-- ═══ Por que uma tabela à parte, e não linhas em `campaigns` ═══
--
-- `campaigns` alimenta o motor de disparo: toda linha dela pode ser duplicada,
-- retomada ou enviada, e exige número e base legal. O que veio de outra
-- ferramenta é só leitura e só TOTAL. Fora daquela tabela, nenhuma importação
-- tem como virar envio.
--
-- Não guarda pessoa: nem nome, nem telefone, nem lista de quem recebeu.

create table if not exists public.imported_campaigns (
  id uuid primary key default uuid_generate_v4(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source text not null,
  external_id text not null,
  name text not null,
  template_name text,
  message_body text,
  sent_at timestamptz not null,
  recipients_count integer not null default 0,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  read_count integer not null default 0,
  click_count integer,
  reply_count integer not null default 0,
  error_count integer not null default 0,
  opt_out_count integer not null default 0,
  order_count integer not null default 0,
  revenue_cents bigint not null default 0,
  cost_cents bigint not null default 0,
  -- [{ "filtro": "...", "valor": "..." }] — como a ferramenta de origem mostrava.
  segmentation jsonb not null default '[]'::jsonb,
  -- O mesmo recorte no formato de lib/campanhas/audiencia.ts, para reaproveitar.
  audience_filter jsonb not null default '{}'::jsonb,
  -- [{ "dia": "AAAA-MM-DD", "lidas": n, "cliques": n, "respostas": n, "receita_cents": n }]
  daily_series jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint imported_campaigns_source_check check (source ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint imported_campaigns_name_check check (btrim(name) <> ''),
  constraint imported_campaigns_counts_check check (
    least(recipients_count, sent_count, delivered_count, read_count, coalesce(click_count, 0),
          reply_count, error_count, opt_out_count, order_count) >= 0
    and revenue_cents >= 0 and cost_cents >= 0
  ),
  constraint imported_campaigns_json_check check (
    jsonb_typeof(segmentation) = 'array'
    and jsonb_typeof(audience_filter) = 'object'
    and jsonb_typeof(daily_series) = 'array'
  ),
  constraint imported_campaigns_unico unique (organization_id, source, external_id)
);

comment on table public.imported_campaigns is
  'Histórico de campanhas feitas em outra ferramenta. Só totais, sem pessoa. Somente leitura para a tela; o motor de disparo não lê esta tabela.';

create index if not exists idx_imported_campaigns_org_sent
  on public.imported_campaigns (organization_id, sent_at desc);

alter table public.imported_campaigns enable row level security;

drop policy if exists imported_campaigns_select on public.imported_campaigns;
create policy imported_campaigns_select on public.imported_campaigns
  for select
  using (
    (organization_id in (select public.fn_user_org_ids())) or (select public.fn_is_platform_admin())
  );

-- Sem policy de escrita: quem grava é só o service_role.
revoke all on public.imported_campaigns from anon, authenticated;
grant select on public.imported_campaigns to authenticated;
grant all on public.imported_campaigns to service_role;

-- Uma venda conta para a ÚLTIMA campanha que a pessoa recebeu nos 7 dias antes
-- de fechar. Sem o "última", a mesma venda somaria em duas campanhas.
create or replace function public.fn_campaigns_report(p_org uuid)
returns table (
  campaign_id uuid,
  recipients_count bigint,
  sent_count bigint,
  delivered_count bigint,
  read_count bigint,
  reply_count bigint,
  error_count bigint,
  opt_out_count bigint,
  excluded_count bigint,
  order_count bigint,
  revenue_cents bigint,
  read_order_count bigint,
  read_revenue_cents bigint,
  reply_order_count bigint,
  reply_revenue_cents bigint
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with vendas as (
    select distinct on (l.id)
           r.campaign_id, coalesce(l.value_cents, 0)::bigint as valor,
           r.read_at, r.replied_at
      from public.crm_leads l
      join public.campaign_recipients r
        on r.organization_id = l.organization_id
       and r.contact_id = l.contact_id
       and r.sent_at is not null
       and l.closed_at >= r.sent_at
       and l.closed_at < r.sent_at + interval '7 days'
     where l.organization_id = p_org
       and l.status = 'won'
     order by l.id, r.sent_at desc, r.id
  ),
  por_venda as (
    select v.campaign_id,
           count(*) as pedidos,
           sum(v.valor)::bigint as receita,
           count(*) filter (where v.read_at is not null or v.replied_at is not null) as pedidos_lidos,
           coalesce(sum(v.valor) filter (where v.read_at is not null or v.replied_at is not null), 0)::bigint as receita_lidos,
           count(*) filter (where v.replied_at is not null) as pedidos_resp,
           coalesce(sum(v.valor) filter (where v.replied_at is not null), 0)::bigint as receita_resp
      from vendas v
     group by v.campaign_id
  ),
  por_campanha as (
    select r.campaign_id,
           count(*) filter (where r.eligibility_status = 'eligible') as destinatarios,
           count(r.sent_at) as enviadas,
           count(r.delivered_at) as entregues,
           count(r.read_at) as lidas,
           count(r.replied_at) as respostas,
           count(*) filter (where r.status = 'failed') as erros,
           count(r.opted_out_at) as opt_out,
           count(*) filter (where r.eligibility_status = 'excluded') as excluidos
      from public.campaign_recipients r
     where r.organization_id = p_org
     group by r.campaign_id
  )
  select c.id,
         coalesce(p.destinatarios, 0), coalesce(p.enviadas, 0), coalesce(p.entregues, 0),
         coalesce(p.lidas, 0), coalesce(p.respostas, 0), coalesce(p.erros, 0),
         coalesce(p.opt_out, 0), coalesce(p.excluidos, 0),
         coalesce(v.pedidos, 0), coalesce(v.receita, 0),
         coalesce(v.pedidos_lidos, 0), coalesce(v.receita_lidos, 0),
         coalesce(v.pedidos_resp, 0), coalesce(v.receita_resp, 0)
    from public.campaigns c
    left join por_campanha p on p.campaign_id = c.id
    left join por_venda v on v.campaign_id = c.id
   where c.organization_id = p_org
$$;

revoke execute on function public.fn_campaigns_report(uuid) from public, anon;
grant execute on function public.fn_campaigns_report(uuid) to authenticated, service_role;

-- A evolução de leituras, respostas e vendas de UMA campanha, por hora ou dia.
create or replace function public.fn_campaign_engagement(
  p_org uuid, p_campaign uuid, p_por_hora boolean, p_tz text
)
returns table (momento timestamp, lidas bigint, respostas bigint, receita_cents bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with eventos as (
    select r.read_at as quando, 1 as lida, 0 as resposta, 0::bigint as valor
      from public.campaign_recipients r
     where r.organization_id = p_org and r.campaign_id = p_campaign and r.read_at is not null
    union all
    select r.replied_at, 0, 1, 0::bigint
      from public.campaign_recipients r
     where r.organization_id = p_org and r.campaign_id = p_campaign and r.replied_at is not null
    union all
    select v.closed_at, 0, 0, v.valor
      from (
        select distinct on (l.id) l.closed_at, r.campaign_id, coalesce(l.value_cents, 0)::bigint as valor
          from public.crm_leads l
          join public.campaign_recipients r
            on r.organization_id = l.organization_id
           and r.contact_id = l.contact_id
           and r.sent_at is not null
           and l.closed_at >= r.sent_at
           and l.closed_at < r.sent_at + interval '7 days'
         where l.organization_id = p_org and l.status = 'won'
         order by l.id, r.sent_at desc, r.id
      ) v
     where v.campaign_id = p_campaign
  )
  select date_trunc(case when p_por_hora then 'hour' else 'day' end, e.quando at time zone p_tz) as m,
         sum(e.lida)::bigint, sum(e.resposta)::bigint, sum(e.valor)::bigint
    from eventos e
   group by 1
   order by 1
   limit 500
$$;

revoke execute on function public.fn_campaign_engagement(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.fn_campaign_engagement(uuid, uuid, boolean, text) to authenticated, service_role;
