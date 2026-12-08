-- manifest: Resumo diário do CEO — destinatários opt-in em painel_metas.resumo_ceo_emails e a função fn_resumo_ceo (só service_role, só agregados) para o cron das 6h.
-- 0699: resumo diário do CEO
--
-- Lista vazia (o padrão) = nenhum e-mail sai. Mora em painel_metas porque é a
-- mesma linha de configuração comercial da organização, com a mesma RLS
-- (membro lê; só o service_role grava). Não mexe em resumo_diario_emails.
--
-- fn_resumo_ceo devolve SÓ agregados. Não seleciona nome, telefone, título de
-- lead nem corpo de mensagem. Reusa fn_dashboard_comercial para pendências,
-- meta e venda do mês, e não repassa o jsonb inteiro (ele traz nome de contato).

alter table public.painel_metas
  add column if not exists resumo_ceo_emails text[] not null default '{}';

comment on column public.painel_metas.resumo_ceo_emails is
  'E-mails que recebem o resumo diário do CEO (cron resumo-ceo). Vazio = não envia. Cada destinatário recebe a própria mensagem, com o link de descadastro dele.';

create or replace function public.fn_resumo_ceo(
  p_org uuid,
  p_inicio timestamptz,
  p_fim timestamptz
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_dash jsonb;
  v_pipeline uuid;
  v_nome text;
  v_dur interval;
  v_ant_ini timestamptz;
  v_7_ini timestamptz;
  v_desde timestamptz;
  v_30_ini timestamptz;
  v_30_ant timestamptz;
  v_consulta uuid;
  v_consulta_nome text;
  v_pos numeric;
  v_leads bigint;
  v_leads_ant bigint;
  v_leads_7d bigint;
  v_rec_periodo numeric;
  v_rec_ant numeric;
  v_rec_7d numeric;
  v_vendas_periodo bigint;
  v_vendas_periodo_sem bigint;
  v_vendas_30d bigint;
  v_vendas_30d_sem bigint;
  v_entrou bigint;
  v_entrou_ant bigint;
  v_entrou_7d bigint;
  v_consulta_agora bigint;
  v_c30_leads bigint;
  v_c30_consultas bigint;
  v_c30_vendas bigint;
  v_c30_leads_ant bigint;
  v_c30_consultas_ant bigint;
  v_c30_vendas_ant bigint;
  v_conv bigint;
  v_conv_ant bigint;
  v_conv_7d bigint;
  v_recebidas bigint;
  v_crm bigint;
  v_celular bigint;
  v_respondidas bigint;
  v_sem_resposta bigint;
  v_mediana numeric;
  v_funil jsonb;
  v_gargalo jsonb;
  v_canais jsonb;
  v_sessoes jsonb;
begin
  -- Só o cron, com a service key. Sessão de usuário não lê isto: o retorno
  -- atravessa a organização inteira e a guarda da dashboard (manager+) não
  -- basta para um e-mail de direção.
  if p_org is null or coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('erro', 'sem_permissao');
  end if;
  if p_inicio is null or p_fim is null or p_inicio >= p_fim
     or (p_fim - p_inicio) > interval '14 days' then
    return jsonb_build_object('erro', 'janela_invalida');
  end if;

  v_dash := public.fn_dashboard_comercial(p_org, p_inicio, p_fim, null);
  if v_dash ? 'erro' then
    return v_dash;
  end if;

  v_pipeline := (v_dash->'pipeline'->>'id')::uuid;
  v_nome := v_dash->'pipeline'->>'nome';
  v_dur := p_fim - p_inicio;
  v_ant_ini := p_inicio - v_dur;
  v_7_ini := p_inicio - interval '7 days';
  v_desde := least(v_ant_ini, v_7_ini);
  v_30_ini := p_fim - interval '30 days';
  v_30_ant := p_fim - interval '60 days';

  select count(*) filter (where l.created_at >= p_inicio and l.created_at < p_fim),
         count(*) filter (where l.created_at >= v_ant_ini and l.created_at < p_inicio),
         count(*) filter (where l.created_at >= v_7_ini and l.created_at < p_inicio)
    into v_leads, v_leads_ant, v_leads_7d
    from public.crm_leads l
   where l.organization_id = p_org
     and l.pipeline_id = v_pipeline
     and l.source <> 'importacao_planilha'
     and l.created_at >= v_desde
     and l.created_at < p_fim;

  select coalesce(sum(l.value_cents) filter (where l.closed_at >= p_inicio and l.closed_at < p_fim), 0),
         coalesce(sum(l.value_cents) filter (where l.closed_at >= v_ant_ini and l.closed_at < p_inicio), 0),
         coalesce(sum(l.value_cents) filter (where l.closed_at >= v_7_ini and l.closed_at < p_inicio), 0),
         count(*) filter (where l.closed_at >= p_inicio and l.closed_at < p_fim),
         count(*) filter (where l.closed_at >= p_inicio and l.closed_at < p_fim and coalesce(l.value_cents, 0) = 0),
         count(*) filter (where l.closed_at >= v_30_ini and l.closed_at < p_fim),
         count(*) filter (where l.closed_at >= v_30_ini and l.closed_at < p_fim and coalesce(l.value_cents, 0) = 0)
    into v_rec_periodo, v_rec_ant, v_rec_7d, v_vendas_periodo, v_vendas_periodo_sem, v_vendas_30d, v_vendas_30d_sem
    from public.crm_leads l
   where l.organization_id = p_org
     and l.pipeline_id = v_pipeline
     and l.status = 'won'
     and l.closed_at >= least(v_desde, v_30_ini)
     and l.closed_at < p_fim;

  select s.id, s.name, s.position
    into v_consulta, v_consulta_nome, v_pos
    from public.crm_stages s
   where s.organization_id = p_org
     and s.pipeline_id = v_pipeline
     and coalesce(s.is_archived, false) = false
     and lower(btrim(s.name)) = 'consulta agendada'
   order by s.position
   limit 1;

  if v_consulta is null then
    v_entrou := 0;
    v_entrou_ant := 0;
    v_entrou_7d := 0;
    v_consulta_agora := 0;
  else
    select count(distinct a.lead_id) filter (where a.created_at >= p_inicio and a.created_at < p_fim),
           count(distinct a.lead_id) filter (where a.created_at >= v_ant_ini and a.created_at < p_inicio),
           count(distinct a.lead_id) filter (where a.created_at >= v_7_ini and a.created_at < p_inicio)
      into v_entrou, v_entrou_ant, v_entrou_7d
      from public.crm_lead_activities a
     where a.organization_id = p_org
       and a.type = 'stage_changed'
       and a.payload->>'to_stage_id' = v_consulta::text
       and a.created_at >= v_desde
       and a.created_at < p_fim;

    select count(*)
      into v_consulta_agora
      from public.crm_leads l
     where l.organization_id = p_org
       and l.pipeline_id = v_pipeline
       and l.stage_id = v_consulta
       and l.status = 'open';
  end if;

  select count(*) filter (where l.created_at >= v_30_ini),
         count(*) filter (where l.created_at < v_30_ini)
    into v_c30_leads, v_c30_leads_ant
    from public.crm_leads l
   where l.organization_id = p_org
     and l.pipeline_id = v_pipeline
     and l.source <> 'importacao_planilha'
     and l.created_at >= v_30_ant
     and l.created_at < p_fim;

  if v_consulta is null then
    v_c30_consultas := 0;
    v_c30_consultas_ant := 0;
    v_c30_vendas := 0;
    v_c30_vendas_ant := 0;
  else
    with coorte as (
      select l.id, l.status, l.stage_id, l.created_at
        from public.crm_leads l
       where l.organization_id = p_org
         and l.pipeline_id = v_pipeline
         and l.source <> 'importacao_planilha'
         and l.created_at >= v_30_ant
         and l.created_at < p_fim
    ),
    alcance as (
      select c.created_at, c.status,
             (
               c.stage_id = v_consulta
               or exists (
                 select 1 from public.crm_stages s
                  where s.id = c.stage_id
                    and s.pipeline_id = v_pipeline
                    and not s.is_lost
                    and s.position >= v_pos
               )
               or exists (
                 select 1 from public.crm_lead_activities a
                  where a.organization_id = p_org
                    and a.lead_id = c.id
                    and a.type = 'stage_changed'
                    and a.payload->>'to_stage_id' = v_consulta::text
               )
             ) as chegou
        from coorte c
    )
    select count(*) filter (where created_at >= v_30_ini and chegou),
           count(*) filter (where created_at >= v_30_ini and status = 'won'),
           count(*) filter (where created_at < v_30_ini and chegou),
           count(*) filter (where created_at < v_30_ini and status = 'won')
      into v_c30_consultas, v_c30_vendas, v_c30_consultas_ant, v_c30_vendas_ant
      from alcance;
  end if;

  select count(distinct m.conversation_id) filter (
           where m.direction = 'inbound' and m.created_at >= p_inicio and m.created_at < p_fim),
         count(distinct m.conversation_id) filter (
           where m.direction = 'inbound' and m.created_at >= v_ant_ini and m.created_at < p_inicio),
         count(distinct m.conversation_id) filter (
           where m.direction = 'inbound' and m.created_at >= v_7_ini and m.created_at < p_inicio),
         count(*) filter (
           where m.direction = 'inbound' and m.created_at >= p_inicio and m.created_at < p_fim),
         count(*) filter (
           where m.direction = 'outbound' and m.sent_via = 'external_device'
             and m.created_at >= p_inicio and m.created_at < p_fim),
         count(*) filter (
           where m.direction = 'outbound' and m.sent_via <> 'external_device'
             and m.created_at >= p_inicio and m.created_at < p_fim)
    into v_conv, v_conv_ant, v_conv_7d, v_recebidas, v_celular, v_crm
    from public.messages m
    join public.conversations c
      on c.id = m.conversation_id
     and c.organization_id = m.organization_id
   where m.organization_id = p_org
     and coalesce(c.is_group, false) = false
     and m.created_at >= v_desde
     and m.created_at < p_fim;

  with primeiro as (
    select m.conversation_id, min(m.created_at) as t_in
      from public.messages m
      join public.conversations c
        on c.id = m.conversation_id
       and c.organization_id = m.organization_id
     where m.organization_id = p_org
       and m.direction = 'inbound'
       and coalesce(c.is_group, false) = false
       and m.created_at >= p_inicio
       and m.created_at < p_fim
     group by m.conversation_id
  ),
  resposta as (
    select p.t_in,
           (select min(o.created_at)
              from public.messages o
             where o.organization_id = p_org
               and o.conversation_id = p.conversation_id
               and o.direction = 'outbound'
               and o.created_at > p.t_in) as t_out
      from primeiro p
  )
  select count(*) filter (where t_out is not null),
         count(*) filter (where t_out is null),
         (select round((percentile_cont(0.5) within group (
                  order by extract(epoch from (r.t_out - r.t_in)) / 60))::numeric, 1)
            from resposta r
           where r.t_out is not null)
    into v_respondidas, v_sem_resposta, v_mediana
    from resposta;

  select coalesce(jsonb_agg(x.obj order by x.position), '[]'::jsonb)
    into v_funil
    from (
      select s.position,
             jsonb_build_object(
               'nome', left(s.name, 80),
               'ganho', s.is_won,
               'agora', count(l.id) filter (
                 where l.status = 'open' or (s.is_won and l.status = 'won')),
               'parados_7d', count(l.id) filter (
                 where l.status = 'open' and not s.is_won
                   and coalesce(l.stage_changed_at, l.created_at) < now() - interval '7 days'),
               'parados_30d', count(l.id) filter (
                 where l.status = 'open' and not s.is_won
                   and coalesce(l.stage_changed_at, l.created_at) < now() - interval '30 days')
             ) as obj
        from public.crm_stages s
        left join public.crm_leads l
          on l.stage_id = s.id
         and l.organization_id = p_org
         and l.pipeline_id = v_pipeline
       where s.organization_id = p_org
         and s.pipeline_id = v_pipeline
         and coalesce(s.is_archived, false) = false
         and not s.is_lost
       group by s.id, s.name, s.position, s.is_won
    ) x;

  select jsonb_build_object(
           'nome', left(s.name, 80),
           'agora', count(l.id) filter (where l.status = 'open'),
           'parados_7d', count(l.id) filter (
             where l.status = 'open'
               and coalesce(l.stage_changed_at, l.created_at) < now() - interval '7 days')
         )
    into v_gargalo
    from public.crm_stages s
    left join public.crm_leads l
      on l.stage_id = s.id
     and l.organization_id = p_org
     and l.pipeline_id = v_pipeline
     and l.status = 'open'
   where s.organization_id = p_org
     and s.pipeline_id = v_pipeline
     and coalesce(s.is_archived, false) = false
     and not s.is_won
     and not s.is_lost
   group by s.id, s.name
   order by count(l.id) filter (
              where coalesce(l.stage_changed_at, l.created_at) < now() - interval '7 days') desc,
            count(l.id) desc,
            s.name
   limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('canal', q.canal, 'leads', q.leads) order by q.leads desc), '[]'::jsonb)
    into v_canais
    from (
      select public.fn_painel_rotulo_canal(
               l.source,
               coalesce(l.source_metadata, '{}'::jsonb),
               coalesce(l.tags, '{}'::text[]),
               v_nome
             ) as canal,
             count(*) as leads
        from public.crm_leads l
       where l.organization_id = p_org
         and l.pipeline_id = v_pipeline
         and l.source <> 'importacao_planilha'
         and l.created_at >= p_inicio
         and l.created_at < p_fim
       group by 1
       order by 2 desc
       limit 12
    ) q;

  select coalesce(jsonb_agg(jsonb_build_object('status', q.status, 'n', q.n) order by q.n desc), '[]'::jsonb)
    into v_sessoes
    from (
      select s.status, count(*) as n
        from public.channel_sessions s
       where s.organization_id = p_org
         and s.archived_at is null
         and s.provider in ('waha', 'meta_cloud', 'zernio', 'wacalls', 'datafy')
       group by s.status
    ) q;

  return jsonb_build_object(
    'leads', jsonb_build_object(
      'periodo', v_leads,
      'anterior', v_leads_ant,
      'soma_7d', v_leads_7d
    ),
    'receita', jsonb_build_object(
      'periodo_cents', v_rec_periodo,
      'anterior_cents', v_rec_ant,
      'soma_7d_cents', v_rec_7d,
      'vendas_periodo', v_vendas_periodo,
      'vendas_periodo_sem_valor', v_vendas_periodo_sem,
      'vendas_30d', v_vendas_30d,
      'vendas_30d_sem_valor', v_vendas_30d_sem,
      'mes_cents', coalesce(v_dash->'extra'->'vendas_mes'->'valor_cents', '0'::jsonb),
      'vendas_mes', coalesce(v_dash->'extra'->'vendas_mes'->'quantidade', '0'::jsonb),
      'meta_cents', v_dash->'extra'->'meta_mensal_cents'
    ),
    'consultas', jsonb_build_object(
      'entraram', v_entrou,
      'anterior', v_entrou_ant,
      'soma_7d', v_entrou_7d,
      'agora', v_consulta_agora,
      'etapa', v_consulta_nome
    ),
    'conversao_30d', jsonb_build_object(
      'leads', v_c30_leads,
      'consultas', v_c30_consultas,
      'vendas', v_c30_vendas,
      'leads_anterior', v_c30_leads_ant,
      'consultas_anterior', v_c30_consultas_ant,
      'vendas_anterior', v_c30_vendas_ant
    ),
    'whatsapp', jsonb_build_object(
      'conversas', v_conv,
      'conversas_anterior', v_conv_ant,
      'conversas_soma_7d', v_conv_7d,
      'respondidas', v_respondidas,
      'sem_resposta', v_sem_resposta,
      'mediana_min', v_mediana,
      'recebidas', v_recebidas,
      'enviadas_crm', v_crm,
      'enviadas_celular', v_celular,
      'aguardando_agora', coalesce((v_dash->'extra'->'pendencias'->>'sem_resposta')::bigint, 0),
      'aguardando_24h', coalesce((v_dash->'extra'->'pendencias'->>'sem_resposta_24h')::bigint, 0)
    ),
    'funil', v_funil,
    'gargalo', v_gargalo,
    'pipeline_aberto', jsonb_build_object(
      'valor_cents', coalesce(v_dash->'kpis'->'pipeline_aberto_cents', '0'::jsonb),
      'com_valor', coalesce(v_dash->'kpis'->'abertos_com_valor', '0'::jsonb)
    ),
    'canais', v_canais,
    'alertas', jsonb_build_object(
      'tarefas_vencidas', coalesce((v_dash->'extra'->'pendencias'->>'tarefas_vencidas')::bigint, 0),
      'sem_responsavel', coalesce((v_dash->'extra'->'pendencias'->>'sem_responsavel')::bigint, 0),
      'sessoes', v_sessoes
    )
  );
end;
$fn$;

comment on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) is
  'Agregados do resumo diário do CEO. Só service_role. Não devolve nome, telefone, título nem texto de mensagem.';

revoke all on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
