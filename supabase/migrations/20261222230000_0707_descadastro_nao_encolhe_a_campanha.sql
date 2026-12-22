-- manifest: `fn_campaigns_report` conta como destinatário quem recebeu e depois pediu para parar. O descadastro marca a linha como `excluded`, e o relatório contava só `eligible`: cada pedido de saída tirava um disparo já feito do total e encolhia o denominador do bounce. Mesma assinatura e mesmos grants. Gate: `tests/invariants/relatorio-de-campanhas.test.ts`.
-- 0707: o descadastro não encolhe a campanha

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
           -- Quem recebeu e depois pediu para parar vira 'excluded', mas foi destinatário.
           count(*) filter (where r.eligibility_status = 'eligible' or r.sent_at is not null) as destinatarios,
           count(r.sent_at) as enviadas,
           count(r.delivered_at) as entregues,
           count(r.read_at) as lidas,
           count(r.replied_at) as respostas,
           count(*) filter (where r.status = 'failed') as erros,
           count(r.opted_out_at) as opt_out,
           count(*) filter (where r.eligibility_status = 'excluded' and r.sent_at is null) as excluidos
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
