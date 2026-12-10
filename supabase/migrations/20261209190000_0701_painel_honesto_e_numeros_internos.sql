-- manifest: Painel honesto — valor do ganho fica na aplicação; números internos (lista e marca no contato, sem telefone semeado) saem do painel, do funil, do e-mail diário e da cadência; o funil conta a passagem real de cada etapa, não a maior posição já alcançada.
-- 0701: o funil deixa de usar GREATEST/pos_max. Comparecimento e agendamento
-- contam quem passou por aquela etapa (histórico stage_changed ou a etapa
-- atual), dentro da safra do período. contacts.is_internal e
-- organizations.settings.numeros_internos identificam a própria clínica.

alter table public.contacts
  add column if not exists is_internal boolean not null default false;

comment on column public.contacts.is_internal is
  'Número da própria clínica. O admin marca na ficha ou cadastra o telefone em Configurações. A migration não grava telefone nenhum.';

create or replace function public.fn_contato_e_interno(p_org uuid, p_contact uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $fn$
  select coalesce((
    select c.is_internal
        or exists (
          select 1
            from public.organizations o,
                 jsonb_array_elements_text(coalesce(o.settings->'numeros_internos', '[]'::jsonb)) n(num)
           where o.id = c.organization_id
             and public.fn_telefone_variantes(c.phone_number)
                 && public.fn_telefone_variantes(n.num)
        )
      from public.contacts c
     where c.id = p_contact
       and c.organization_id = p_org
       and p_contact is not null
  ), false);
$fn$;

comment on function public.fn_contato_e_interno(uuid, uuid) is
  'Verdadeiro se o contato está marcado como interno ou se o telefone casa com organizations.settings.numeros_internos. Contato nulo é falso.';

revoke all on function public.fn_contato_e_interno(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_contato_e_interno(uuid, uuid) to service_role;

create or replace function public.fn_painel_comercial_v2(
  p_org uuid,
  p_inicio timestamptz,
  p_fim timestamptz,
  p_pipeline uuid default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_pipeline uuid;
  v_pipeline_nome text;
  v_pos_agend numeric;
  v_pos_comp numeric;
  v_out jsonb;
begin
  -- Mesma guarda da fn_painel_rastreio (0692): definer para não pagar a RLS
  -- linha a linha num agregado (medido: 52 s sob RLS num banco Micro), mas só
  -- para manager+ da própria organização (ou admin de plataforma) com MFA provado.
  -- service_role (cron do resumo diário, sem sessão) passa; o p_org vem do
  -- servidor, nunca do cliente. Sessão comum continua exigindo MFA e manager+.
  if p_org is null
     or not (
       coalesce(auth.role(), '') = 'service_role'
       or (public.fn_session_mfa_proven() and (
         public.fn_is_platform_admin()
         or (p_org in (select public.fn_user_org_ids()) and public.fn_role_at_least(p_org, 'manager'))
       ))
     )
  then
    return jsonb_build_object('erro', 'sem_permissao');
  end if;

  if p_org is null or p_inicio is null or p_fim is null or p_inicio >= p_fim
     or (p_fim - p_inicio) > interval '370 days' then
    return jsonb_build_object('erro', 'janela_invalida');
  end if;

  select p.id, p.name into v_pipeline, v_pipeline_nome
    from public.crm_pipelines p
   where p.organization_id = p_org
     and coalesce(p.is_archived, false) = false
     and (p.id = p_pipeline or (p_pipeline is null and p.is_default))
   order by p.is_default desc
   limit 1;
  if v_pipeline is null then
    return jsonb_build_object('erro', 'funil_inexistente');
  end if;

  select min(s.position) filter (where lower(s.name) like '%agend%'),
         coalesce(min(s.position) filter (where lower(s.name) like '%compareceu%'),
                  min(s.position) filter (where lower(s.name) like '%realizad%' and lower(s.name) not like '%agend%'))
    into v_pos_agend, v_pos_comp
    from public.crm_stages s
   where s.pipeline_id = v_pipeline and coalesce(s.is_archived, false) = false
     and not s.is_lost;

  with etapas as (
    select s.id, s.name, s.position, s.is_won, s.is_lost, s.win_probability, s.color,
           (s.is_lost
            or lower(s.name) ~ '^(follow-up|follow up|sem resposta|reativa|desqualific)') as lateral_
      from public.crm_stages s
     where s.pipeline_id = v_pipeline and coalesce(s.is_archived, false) = false
  ),
  escada as (
    select e.*, row_number() over (order by e.position) as degrau
      from etapas e where not e.lateral_
  ),
  leads as (
    select l.id, l.title, l.status, l.value_cents, l.currency, l.created_at, l.closed_at,
           l.last_activity_at, l.owner_user_id, l.stage_id, l.lost_reason, l.contact_id,
           l.source, l.source_metadata, l.tags, l.expected_close_date
      from public.crm_leads l
     where l.organization_id = p_org and l.pipeline_id = v_pipeline
       and not public.fn_contato_e_interno(p_org, l.contact_id)
  ),
  passagens as (
    -- Passagem real: a etapa em que o negócio está agora, mais cada etapa
    -- que o histórico registra (para onde foi e de onde saiu). Não se infere
    -- etapa anterior a partir de uma posterior, nem ganho = topo do funil.
    select l.id as lead_id, es.id as stage_id
      from leads l
      join escada es on es.id = l.stage_id
     where l.created_at >= p_inicio and l.created_at < p_fim
    union
    select l.id, es.id
      from leads l
      join public.crm_lead_activities a
        on a.lead_id = l.id
       and a.organization_id = p_org
       and a.type = 'stage_changed'
      join escada es on es.id = case
        when coalesce(a.payload->>'to_stage_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (a.payload->>'to_stage_id')::uuid end
     where l.created_at >= p_inicio and l.created_at < p_fim
    union
    select l.id, es.id
      from leads l
      join public.crm_lead_activities a
        on a.lead_id = l.id
       and a.organization_id = p_org
       and a.type = 'stage_changed'
      join escada es on es.id = case
        when coalesce(a.payload->>'from_stage_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (a.payload->>'from_stage_id')::uuid end
     where l.created_at >= p_inicio and l.created_at < p_fim
  ),
  safra as (
    select l.*,
           exists (
             select 1 from passagens p
             join escada e on e.id = p.stage_id and e.position = v_pos_agend
            where p.lead_id = l.id
           ) as passou_agend,
           exists (
             select 1 from passagens p
             join escada e on e.id = p.stage_id and e.position = v_pos_comp
            where p.lead_id = l.id
           ) as passou_comp,
           public.fn_painel_rotulo_canal(l.source, l.source_metadata, l.tags, v_pipeline_nome) as canal,
           public.fn_painel_rotulo_anuncio(l.source_metadata) as anuncio
      from leads l
     where l.created_at >= p_inicio and l.created_at < p_fim
  ),
  ganhos_periodo as (
    select * from leads where status = 'won' and closed_at >= p_inicio and closed_at < p_fim
  ),
  abertos as (
    select l.*, e.win_probability, e.name as etapa_nome
      from leads l left join etapas e on e.id = l.stage_id
     where l.status = 'open'
  )
  select jsonb_build_object(
    'pipeline', jsonb_build_object('id', v_pipeline, 'nome', v_pipeline_nome),
    'pipelines', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.name, 'padrao', p.is_default) order by p.is_default desc, p.position, p.name), '[]'::jsonb)
                    from public.crm_pipelines p where p.organization_id = p_org and coalesce(p.is_archived, false) = false),
    'kpis', jsonb_build_object(
      'leads', (select count(*) from safra),
      'agendamentos', case when v_pos_agend is null then null else (select count(*) from safra where passou_agend) end,
      'comparecimentos', case when v_pos_comp is null then null else (select count(*) from safra where passou_comp) end,
      'vendas', (select count(*) from ganhos_periodo),
      'faturamento_cents', (select coalesce(sum(value_cents), 0) from ganhos_periodo),
      'vendas_com_valor', (select count(*) from ganhos_periodo where coalesce(value_cents, 0) > 0),
      'vendas_da_safra', (select count(*) from safra where status = 'won'),
      'pipeline_aberto_cents', (select coalesce(sum(value_cents), 0) from abertos),
      'abertos', (select count(*) from abertos),
      'abertos_com_valor', (select count(*) from abertos where coalesce(value_cents, 0) > 0),
      'previsao_cents', (select coalesce(sum(round(value_cents * win_probability / 100.0)), 0) from abertos where win_probability is not null and coalesce(value_cents, 0) > 0),
      'abertos_sem_responsavel', (select count(*) from abertos where owner_user_id is null),
      'perdidos', (select count(*) from leads where status = 'lost' and closed_at >= p_inicio and closed_at < p_fim)
    ),
    'funil', (select coalesce(jsonb_agg(jsonb_build_object(
                'etapa_id', es.id, 'nome', es.name, 'degrau', es.degrau, 'ganho', es.is_won,
                'probabilidade', es.win_probability,
                'chegaram', (select count(distinct p.lead_id) from passagens p where p.stage_id = es.id),
                'agora', (select count(*) from leads l where l.stage_id = es.id and l.status <> 'lost')
              ) order by es.position), '[]'::jsonb) from escada es),
    'laterais', (select coalesce(jsonb_agg(jsonb_build_object(
                   'etapa_id', e.id, 'nome', e.name, 'perda', e.is_lost,
                   'agora', (select count(*) from leads l where l.stage_id = e.id)
                 ) order by e.position), '[]'::jsonb) from etapas e where e.lateral_),
    'canais', (select coalesce(jsonb_agg(c order by (c->>'leads')::int desc), '[]'::jsonb) from (
                 select jsonb_build_object(
                   'canal', canal,
                   'leads', count(*),
                   'agendamentos', case when v_pos_agend is null then null else count(*) filter (where passou_agend) end,
                   'vendas', count(*) filter (where status = 'won'),
                   'valor_cents', coalesce(sum(value_cents) filter (where status = 'won'), 0)
                 ) as c
                 from safra group by canal) x),
    'anuncios', (select coalesce(jsonb_agg(c order by (c->>'leads')::int desc), '[]'::jsonb) from (
                 select jsonb_build_object(
                   'anuncio', anuncio, 'canal', min(canal),
                   'leads', count(*),
                   'agendamentos', case when v_pos_agend is null then null else count(*) filter (where passou_agend) end,
                   'vendas', count(*) filter (where status = 'won'),
                   'valor_cents', coalesce(sum(value_cents) filter (where status = 'won'), 0)
                 ) as c
                 from safra where anuncio is not null group by anuncio order by count(*) desc limit 20) x),
    -- Por ID de anúncio da Meta (source_metadata.ad_id, gravado no clique para o
    -- WhatsApp): a rota do dashboard junta isto ao gasto por anúncio lido da
    -- Meta e agrupa por campanha para o ROI.
    'por_anuncio_id', (select coalesce(jsonb_agg(c), '[]'::jsonb) from (
                 select jsonb_build_object(
                   'ad_id', source_metadata->>'ad_id',
                   'anuncio', min(anuncio),
                   'leads', count(*),
                   'agendamentos', case when v_pos_agend is null then null else count(*) filter (where passou_agend) end,
                   'vendas', count(*) filter (where status = 'won'),
                   'valor_cents', coalesce(sum(value_cents) filter (where status = 'won'), 0)
                 ) as c
                 from safra where coalesce(source_metadata->>'ad_id', '') ~ '^[0-9]{5,30}$'
                 group by source_metadata->>'ad_id') x),
    'sem_anuncio', (select count(*) from safra where anuncio is null),
    'diario', (with dias as (
                   select g.dia::date as dia
                     from generate_series((p_inicio at time zone 'America/Sao_Paulo')::date,
                                          ((p_fim - interval '1 second') at time zone 'America/Sao_Paulo')::date,
                                          interval '1 day') g(dia)),
                 dl as (select (created_at at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
                          from leads where created_at >= p_inicio and created_at < p_fim group by 1),
                 dv as (select (closed_at at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
                          from leads where status = 'won' and closed_at >= p_inicio and closed_at < p_fim group by 1),
                 da as (select (a.created_at at time zone 'America/Sao_Paulo')::date as dia, count(distinct a.lead_id) as n
                          from public.crm_lead_activities a
                          join etapas e on e.id = case when coalesce(a.payload->>'to_stage_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (a.payload->>'to_stage_id')::uuid end
                         where a.organization_id = p_org and a.type = 'stage_changed'
                           and a.created_at >= p_inicio and a.created_at < p_fim
                           and v_pos_agend is not null and e.position = v_pos_agend
                           and a.lead_id in (select id from leads)
                         group by 1)
               select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia, 'leads', coalesce(dl.n, 0),
                        'agendamentos', coalesce(da.n, 0), 'vendas', coalesce(dv.n, 0)) order by d.dia), '[]'::jsonb)
                 from dias d left join dl on dl.dia = d.dia left join dv on dv.dia = d.dia left join da on da.dia = d.dia),
    'prioridades', (select coalesce(jsonb_agg(x order by (x->>'ordem')::numeric desc nulls last, x->>'ultimo_contato' asc nulls first), '[]'::jsonb) from (
                 select jsonb_build_object(
                   'lead_id', a.id,
                   'titulo', a.title,
                   'contato', coalesce(nullif(c.display_name, ''), nullif(c.name, ''), a.title),
                   'contato_id', c.id,
                   'tem_foto', (c.avatar_storage_path is not null and not coalesce(c.is_anonymized, false)),
                   'etapa', a.etapa_nome,
                   'probabilidade', a.win_probability,
                   'valor_cents', a.value_cents,
                   'ad_id', a.source_metadata->>'ad_id',
                   'ad_titulo', a.source_metadata->>'ad_title',
                   'responsavel_id', a.owner_user_id,
                   'ultimo_contato', a.last_activity_at,
                   'ultima_entrada', (select max(cv.last_inbound_at) from public.conversations cv
                                        where cv.organization_id = p_org and cv.contact_id = a.contact_id),
                   'ultima_saida', (select max(cv.last_outbound_at) from public.conversations cv
                                      where cv.organization_id = p_org and cv.contact_id = a.contact_id),
                   'dias_sem_contato', case when a.last_activity_at is null then null else floor(extract(epoch from (now() - a.last_activity_at)) / 86400) end,
                   'proxima_tarefa', (select jsonb_build_object('titulo', t.title, 'quando', t.due_date) from public.crm_tasks t
                                        where t.lead_id = a.id and coalesce(t.status, '') not in ('done', 'completed', 'cancelled', 'concluida')
                                        order by t.due_date asc nulls last limit 1),
                   'ordem', coalesce(a.value_cents, 0) * coalesce(a.win_probability, 0) / 100.0
                          + coalesce(a.win_probability, 0)
                 ) as x
                 from abertos a left join public.contacts c on c.id = a.contact_id
                 order by coalesce(a.value_cents, 0) * coalesce(a.win_probability, 0) desc, coalesce(a.win_probability, 0) desc, a.last_activity_at desc nulls last
                 limit 12) y),
    'perdas', (select coalesce(jsonb_agg(jsonb_build_object('motivo', motivo, 'total', n) order by n desc), '[]'::jsonb) from (
                 select coalesce(nullif(btrim(lost_reason), ''), 'Sem motivo informado') as motivo, count(*) as n
                   from leads where status = 'lost' and closed_at >= p_inicio and closed_at < p_fim
                  group by 1) p)
  ) into v_out;

  return v_out;
end;
$fn$;


revoke all on function public.fn_painel_comercial_v2(uuid, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.fn_painel_comercial_v2(uuid, timestamptz, timestamptz, uuid) to authenticated, service_role;

create or replace function public.fn_conversas_aguardando(p_org uuid)
returns table (
  conversation_id uuid,
  contact_id uuid,
  nome text,
  nome_exibicao text,
  last_inbound_at timestamptz,
  despedida boolean,
  ultima_tipo text,
  ultima_previa text
)
language sql
stable
set search_path = ''
as $fn$
  select cv.id, cv.contact_id, c.name, c.display_name, cv.last_inbound_at,
         coalesce(public.fn_mensagem_e_despedida(m.type, m.body), false),
         m.type,
         left(regexp_replace(coalesce(m.body, ''), '\s+', ' ', 'g'), 90)
    from public.conversations cv
    left join public.contacts c on c.id = cv.contact_id
    left join lateral (
      select mm.type, mm.body from public.messages mm
       where mm.conversation_id = cv.id and mm.direction = 'inbound'
       order by mm.created_at desc limit 1) m on true
   where cv.organization_id = p_org
     and cv.status in ('open', 'claimed')
     and not coalesce(cv.is_group, false)
     and cv.last_inbound_at > coalesce(cv.last_outbound_at, '-infinity'::timestamptz)
     and not public.fn_contato_e_interno(p_org, cv.contact_id)
$fn$;


revoke all on function public.fn_conversas_aguardando(uuid) from public, anon, authenticated;
grant execute on function public.fn_conversas_aguardando(uuid) to service_role;

create or replace function public.fn_dashboard_comercial(
  p_org uuid,
  p_inicio timestamptz,
  p_fim timestamptz,
  p_pipeline uuid default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_atual jsonb;
  v_anterior jsonb;
  v_pipeline uuid;
  v_dur interval;
  v_mes_ini timestamptz;
  v_extra jsonb;
begin
  -- service_role (cron do resumo diário, sem sessão) passa; o p_org vem do
  -- servidor, nunca do cliente. Sessão comum continua exigindo MFA e manager+.
  if p_org is null
     or not (
       coalesce(auth.role(), '') = 'service_role'
       or (public.fn_session_mfa_proven() and (
         public.fn_is_platform_admin()
         or (p_org in (select public.fn_user_org_ids()) and public.fn_role_at_least(p_org, 'manager'))
       ))
     )
  then
    return jsonb_build_object('erro', 'sem_permissao');
  end if;

  v_atual := public.fn_painel_comercial_v2(p_org, p_inicio, p_fim, p_pipeline);
  if v_atual ? 'erro' then
    return v_atual;
  end if;
  v_pipeline := (v_atual->'pipeline'->>'id')::uuid;
  v_dur := p_fim - p_inicio;
  v_anterior := public.fn_painel_comercial_v2(p_org, p_inicio - v_dur, p_inicio, v_pipeline);
  v_mes_ini := (date_trunc('month', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo';

  select jsonb_build_object(
    'ciclo_medio_dias', (
      select round(avg(extract(epoch from (l.closed_at - l.created_at)) / 86400.0)::numeric, 1)
        from public.crm_leads l
       where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id) and l.pipeline_id = v_pipeline
         and l.status = 'won' and l.closed_at >= p_inicio and l.closed_at < p_fim
         and l.closed_at >= l.created_at),
    'meta_mensal_cents', (select m.valor_cents_mes from public.painel_metas m where m.organization_id = p_org),
    -- "Fazer agora": pendências de hoje, independentes do período escolhido.
    'pendencias', jsonb_build_object(
      'sem_responsavel', (select count(*) from public.crm_leads l
         where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id) and l.pipeline_id = v_pipeline and l.status = 'open' and l.owner_user_id is null),
      'vendas_sem_valor', (select count(*) from public.crm_leads l
         where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id) and l.pipeline_id = v_pipeline and l.status = 'won'
           and l.closed_at >= p_inicio and l.closed_at < p_fim and coalesce(l.value_cents, 0) = 0),
      -- 0697: conversa cuja última mensagem do cliente é só despedida
      -- (obrigada, ok, combinado, figurinha) não conta como esperando resposta.
      'sem_resposta', (select count(*) from public.fn_conversas_aguardando(p_org) a where not a.despedida),
      'sem_resposta_24h', (select count(*) from public.fn_conversas_aguardando(p_org) a
         where not a.despedida and a.last_inbound_at < now() - interval '24 hours'),
      'sem_resposta_despedida', (select count(*) from public.fn_conversas_aguardando(p_org) a where a.despedida),
      'tarefas_vencidas', (select count(*) from public.crm_tasks t
         where t.organization_id = p_org and coalesce(t.status, '') in ('pending', 'open', 'todo', 'in_progress')
           and t.due_date < now()),
      'tarefas_hoje', (select count(*) from public.crm_tasks t
         where t.organization_id = p_org and coalesce(t.status, '') in ('pending', 'open', 'todo', 'in_progress')
           and t.due_date >= now()
           and t.due_date < (date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '1 day') at time zone 'America/Sao_Paulo')),
    'vendas_mes', (
      select jsonb_build_object('quantidade', count(*), 'valor_cents', coalesce(sum(l.value_cents), 0))
        from public.crm_leads l
       where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id) and l.pipeline_id = v_pipeline
         and l.status = 'won' and l.closed_at >= v_mes_ini and l.closed_at <= now()),
    -- 0697: a lista do "Fazer agora", para fechar direto do dashboard. As
    -- que precisam de resposta primeiro; dentro de cada grupo, a mais recente.
    'aguardando', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'conversation_id', a.conversation_id,
               'contact_id', a.contact_id,
               'nome', a.nome, 'nome_exibicao', a.nome_exibicao,
               'last_inbound_at', a.last_inbound_at,
               'despedida', a.despedida,
               'tipo', a.ultima_tipo,
               'previa', a.ultima_previa) order by a.despedida, a.last_inbound_at desc), '[]'::jsonb)
        from (select * from public.fn_conversas_aguardando(p_org) x order by x.despedida, x.last_inbound_at desc limit 60) a),
    -- 0697: tempo da criação do lead até a PRIMEIRA chegada em cada etapa
    -- (histórico lead.stage_changed do event_log, gravado desde 20/10/2026),
    -- para os leads que entraram no período (mesma safra do funil). Lead que
    -- pulou a etapa ou nasceu nela não entra na conta daquela etapa.
    'tempos_etapas', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'stage_id', s.id, 'nome', s.name, 'leads', x.n,
               'media_dias', x.media, 'mediana_dias', x.mediana) order by s.position), '[]'::jsonb)
        from public.crm_stages s
        cross join lateral (
          select count(*) as n,
                 round(avg(a.d)::numeric, 1) as media,
                 round((percentile_cont(0.5) within group (order by a.d))::numeric, 1) as mediana
            from (
              select greatest(0, extract(epoch from (min(e.created_at) - l.created_at)) / 86400.0) as d
                from public.crm_leads l
                join public.event_log e
                  on e.entity_id = l.id and e.organization_id = p_org
                 and e.event_type = 'lead.stage_changed'
                 and e.payload->>'to_stage_id' = s.id::text
               where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id) and l.pipeline_id = v_pipeline
                 and l.created_at >= p_inicio and l.created_at < p_fim
               group by l.id, l.created_at) a
        ) x
       where s.pipeline_id = v_pipeline
         and s.position > (select min(s0.position) from public.crm_stages s0 where s0.pipeline_id = v_pipeline)),
    'interesses', (
      select coalesce(jsonb_object_agg(l.id::text, i.interesse), '{}'::jsonb)
        from public.crm_leads l
        cross join lateral (
          select coalesce(
            nullif(btrim(l.custom_fields->>'interesse'), ''),
            (select initcap(t) from unnest(coalesce(l.tags, '{}'::text[])) t
              where lower(t) in ('silver', 'ouro', 'tricologia', 'spa', 'lipedema', 'consulta', 'soroterapia', 'emagrecimento')
              limit 1)
          ) as interesse
        ) i
       where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
         and l.id in (select (e->>'lead_id')::uuid from jsonb_array_elements(v_atual->'prioridades') e)
         and i.interesse is not null)
  ) into v_extra;

  return v_atual
    || jsonb_build_object(
         'anterior', jsonb_build_object(
           'inicio', p_inicio - v_dur,
           'fim', p_inicio,
           'kpis', v_anterior->'kpis',
           'funil_topo', v_anterior->'funil'->0->'chegaram',
           'funil_fim', v_anterior->'funil'->-1->'chegaram',
           -- 0697: base do custo por lead do período anterior.
           'leads_de_anuncio', (select coalesce(sum((e->>'leads')::int), 0)
                                  from jsonb_array_elements(coalesce(v_anterior->'por_anuncio_id', '[]'::jsonb)) e)),
         'extra', v_extra);
end;
$fn$;


revoke all on function public.fn_dashboard_comercial(uuid, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.fn_dashboard_comercial(uuid, timestamptz, timestamptz, uuid) to authenticated, service_role;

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
    -- O portão de MFA continua na definição. Sessão de usuário não lê isto,
    -- mesmo quando a prova existe. Só o cron (service_role) passa.
    perform public.fn_session_mfa_proven();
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
   where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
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
   where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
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
       and not exists (
         select 1 from public.crm_leads li
          where li.id = a.lead_id
            and li.organization_id = p_org
            and public.fn_contato_e_interno(p_org, li.contact_id)
       )
       and a.created_at >= v_desde
       and a.created_at < p_fim;

    select count(*)
      into v_consulta_agora
      from public.crm_leads l
     where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
       and l.pipeline_id = v_pipeline
       and l.stage_id = v_consulta
       and l.status = 'open';
  end if;

  select count(*) filter (where l.created_at >= v_30_ini),
         count(*) filter (where l.created_at < v_30_ini)
    into v_c30_leads, v_c30_leads_ant
    from public.crm_leads l
   where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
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
       where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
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
                 select 1 from public.crm_lead_activities a
                  where a.organization_id = p_org
                    and a.lead_id = c.id
                    and a.type = 'stage_changed'
                    and (
                      a.payload->>'to_stage_id' = v_consulta::text
                      or a.payload->>'from_stage_id' = v_consulta::text
                    )
                    and not public.fn_contato_e_interno(p_org, (
                      select li.contact_id from public.crm_leads li
                       where li.id = c.id and li.organization_id = p_org
                    ))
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
       where l.organization_id = p_org and not public.fn_contato_e_interno(p_org, l.contact_id)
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
  'Resumo do CEO: agregados do período, sem nome nem telefone. Números internos ficam de fora. Consulta agendada conta a passagem real, não a etapa mais alta.';
revoke all on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) to service_role;

create or replace function public.fn_contatos_feitos(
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
  v_out jsonb;
begin
  if p_org is null or coalesce(auth.role(), '') <> 'service_role' then
    -- O portão de MFA continua na definição. Sessão de usuário não lê isto,
    -- mesmo quando a prova existe. Só o cron (service_role) passa.
    perform public.fn_session_mfa_proven();
    return jsonb_build_object('erro', 'sem_permissao');
  end if;
  if p_inicio is null or p_fim is null or p_fim <= p_inicio then
    return jsonb_build_object('erro', 'janela_invalida');
  end if;

  with base as (
    select m.contact_id,
           m.channel_session_id,
           m.sent_via,
           m.sent_by_user_id
      from public.messages m
      join public.conversations c
        on c.id = m.conversation_id
       and c.organization_id = m.organization_id
     where m.organization_id = p_org
       and m.direction = 'outbound'
       and (
         (m.sent_via = 'user' and m.sent_by_user_id is not null)
         or m.sent_via = 'external_device'
       )
       and m.status in ('sent', 'delivered', 'read')
       and m.type not in ('reaction', 'system')
       and coalesce(c.is_group, false) = false
       and coalesce(m.metadata ->> 'source', '') <> 'campaign'
       and not public.fn_contato_e_interno(p_org, m.contact_id)
       and m.sent_at >= p_inicio
       and m.sent_at < p_fim
  )
  select jsonb_build_object(
    'total', (
      select jsonb_build_object(
        'mensagens', count(*)::int,
        'contatos', count(distinct b.contact_id)::int
      )
      from base b
    ),
    'por_usuario', coalesce((
      select jsonb_agg(jsonb_build_object(
               'usuario_id', q.usuario_id,
               'nome', q.nome,
               'mensagens', q.mensagens,
               'contatos', q.contatos
             ) order by q.mensagens desc, q.nome)
        from (
          select b.sent_by_user_id as usuario_id,
                 left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 'Sem nome'), 80) as nome,
                 count(*)::int as mensagens,
                 count(distinct b.contact_id)::int as contatos
            from base b
            left join auth.users u on u.id = b.sent_by_user_id
           where b.sent_via = 'user'
           group by b.sent_by_user_id, u.raw_user_meta_data
        ) q
    ), '[]'::jsonb),
    'por_numero', coalesce((
      select jsonb_agg(jsonb_build_object(
               'sessao_id', q.sessao_id,
               'nome', q.nome,
               'numero', q.numero,
               'mensagens', q.mensagens,
               'contatos', q.contatos
             ) order by q.mensagens desc, q.nome)
        from (
          select b.channel_session_id as sessao_id,
                 left(coalesce(
                   nullif(btrim(s.display_name), ''),
                   nullif(btrim(s.phone_number), ''),
                   'Número sem nome'
                 ), 80) as nome,
                 left(coalesce(s.phone_number, ''), 20) as numero,
                 count(*)::int as mensagens,
                 count(distinct b.contact_id)::int as contatos
            from base b
            left join public.channel_sessions s
              on s.id = b.channel_session_id
             and s.organization_id = p_org
           group by b.channel_session_id, s.display_name, s.phone_number
        ) q
    ), '[]'::jsonb)
  )
  into v_out;

  return v_out;
end;
$fn$;


comment on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) is
  'Contatos feitos na janela, sem nome de contato e sem número interno da clínica. Só service_role.';
revoke all on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
