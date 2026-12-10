-- manifest: O painel e o atrito deixam de varrer a tabela inteira — índices para o histórico de etapa, a lista de tarefas e a caixa de entrada, e a conta do funil passa a usar esses índices.
-- 0702: statement_timeout (57014) no painel. fn_painel_comercial era invoker
-- e relia activities/messages sob RLS. Agora é definidor com a guarda de
-- gerente, e o atrito recorta a conversa pela janela antes de agregar.
-- Índices novos cobrem o que a tela filtra e ordena e o que o funil junta.

create index if not exists idx_messages_org_direction_sent
  on public.messages (organization_id, direction, sent_at);

create index if not exists idx_lead_activities_lead_perf_id
  on public.crm_lead_activities (lead_id, performed_at desc, id desc)
  where lead_id is not null;

create index if not exists idx_lead_activities_contact_perf_id
  on public.crm_lead_activities (contact_id, performed_at desc, id desc)
  where contact_id is not null;

create index if not exists idx_lead_activities_stage_changed_lead
  on public.crm_lead_activities (organization_id, lead_id, performed_at)
  where type = 'stage_changed';

create index if not exists idx_crm_tasks_org_status_due
  on public.crm_tasks (organization_id, status, due_date);

create index if not exists idx_crm_tasks_org_lead
  on public.crm_tasks (organization_id, lead_id)
  where lead_id is not null;

create index if not exists idx_conversations_org_status_recent
  on public.conversations (organization_id, status, last_message_at desc nulls last);

create index if not exists idx_conversations_org_contact_recent
  on public.conversations (organization_id, contact_id, last_message_at desc nulls last)
  where contact_id is not null;

create or replace function public.fn_painel_comercial(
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
  v_funil jsonb;
  v_equipe jsonb;
begin
  -- Definidor para o plano usar o índice. Invoker pagava a RLS linha a linha
  -- (medido: dezenas de segundos) e estourava statement_timeout. A guarda é a
  -- da rota do painel: gerente da organização, admin de plataforma, ou o cron.
  if p_org is null
     or not (
       coalesce(auth.role(), '') = 'service_role'
       or public.fn_is_platform_admin()
       or (p_org in (select public.fn_user_org_ids()) and public.fn_role_at_least(p_org, 'manager'))
     )
  then
    return jsonb_build_object('erro', 'sem_permissao');
  end if;

  if p_org is null
     or p_inicio is null
     or p_fim is null
     or p_inicio >= p_fim
     or (p_fim - p_inicio) > interval '32 days'
  then
    return jsonb_build_object('erro', 'janela_invalida');
  end if;

  with entradas as (
    select lower(btrim(s.name)) as nome
    from public.crm_lead_activities a
    join public.crm_stages s
      on s.organization_id = a.organization_id
     and s.id = (
       case
         when coalesce(a.payload->>'to_stage_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         then (a.payload->>'to_stage_id')::uuid
         else null
       end
     )
    where a.organization_id = p_org
      and a.type = 'stage_changed'
      and a.performed_at >= p_inicio
      and a.performed_at < p_fim
      and not exists (
        select 1 from public.crm_leads lx
         where lx.id = a.lead_id
           and lx.organization_id = p_org
           and public.fn_contato_e_interno(p_org, lx.contact_id)
      )
  ),
  totais as (
    select
      (select count(*)::int from public.crm_leads l
        where l.organization_id = p_org
          and not public.fn_contato_e_interno(p_org, l.contact_id)
          and l.created_at >= p_inicio
          and l.created_at < p_fim) as lead_novo,
      (select count(*)::int from entradas where nome = 'em atendimento') as em_atendimento,
      (select count(*)::int from entradas where nome = 'consulta agendada') as consulta_agendada,
      (select count(*)::int from entradas where nome = 'consulta realizada') as consulta_realizada,
      (select count(*)::int from public.crm_leads l
        where l.organization_id = p_org
          and not public.fn_contato_e_interno(p_org, l.contact_id)
          and l.status = 'won'
          and l.closed_at >= p_inicio
          and l.closed_at < p_fim) as ganho
  )
  select jsonb_build_object(
    'etapas', jsonb_build_array(
      jsonb_build_object('id', 'lead_novo', 'total', lead_novo),
      jsonb_build_object('id', 'em_atendimento', 'total', em_atendimento),
      jsonb_build_object('id', 'consulta_agendada', 'total', consulta_agendada),
      jsonb_build_object('id', 'consulta_realizada', 'total', consulta_realizada),
      jsonb_build_object('id', 'ganho', 'total', ganho)
    ),
    'conversoes', jsonb_build_array(
      jsonb_build_object(
        'de', 'lead_novo',
        'para', 'em_atendimento',
        'taxa', case when lead_novo > 0 then round(em_atendimento::numeric / lead_novo, 4) else null end
      ),
      jsonb_build_object(
        'de', 'em_atendimento',
        'para', 'consulta_agendada',
        'taxa', case when em_atendimento > 0 then round(consulta_agendada::numeric / em_atendimento, 4) else null end
      ),
      jsonb_build_object(
        'de', 'consulta_agendada',
        'para', 'consulta_realizada',
        'taxa', case when consulta_agendada > 0 then round(consulta_realizada::numeric / consulta_agendada, 4) else null end
      ),
      jsonb_build_object(
        'de', 'consulta_realizada',
        'para', 'ganho',
        'taxa', case when consulta_realizada > 0 then round(ganho::numeric / consulta_realizada, 4) else null end
      )
    )
  ) into v_funil
  from totais;

  with dias as (
    select gs::date as dia
    from generate_series(
      (p_inicio at time zone 'America/Sao_Paulo')::date,
      ((p_fim - interval '1 microsecond') at time zone 'America/Sao_Paulo')::date,
      interval '1 day'
    ) as gs
  ),
  leads_novos as (
    select l.owner_user_id, (l.created_at at time zone 'America/Sao_Paulo')::date as dia
    from public.crm_leads l
    where l.organization_id = p_org
          and not public.fn_contato_e_interno(p_org, l.contact_id)
      and l.created_at >= p_inicio
      and l.created_at < p_fim
  ),
  entradas as (
    select lower(btrim(s.name)) as nome, l.owner_user_id
    from public.crm_lead_activities a
    join public.crm_leads l
      on l.organization_id = a.organization_id
     and l.id = a.lead_id
    join public.crm_stages s
      on s.organization_id = a.organization_id
     and s.id = (
       case
         when coalesce(a.payload->>'to_stage_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         then (a.payload->>'to_stage_id')::uuid
         else null
       end
     )
    where a.organization_id = p_org
      and a.type = 'stage_changed'
      and a.performed_at >= p_inicio
      and a.performed_at < p_fim
      and not exists (
        select 1 from public.crm_leads lx
         where lx.id = a.lead_id
           and lx.organization_id = p_org
           and public.fn_contato_e_interno(p_org, lx.contact_id)
      )
  ),
  ganhos as (
    select l.owner_user_id, l.currency as moeda, l.value_cents
    from public.crm_leads l
    where l.organization_id = p_org
          and not public.fn_contato_e_interno(p_org, l.contact_id)
      and l.status = 'won'
      and l.closed_at >= p_inicio
      and l.closed_at < p_fim
  ),
  msgs as (
    select m.sent_by_user_id as user_id
    from public.messages m
    where m.organization_id = p_org
      and m.direction = 'outbound'
      and m.sent_by_user_id is not null
      and m.status in ('sent', 'delivered', 'read')
      and m.sent_at >= p_inicio
      and m.sent_at < p_fim
  ),
  responsaveis_conversa as (
    select distinct c.assigned_to_user_id as user_id
    from public.messages m
    join public.conversations c
      on c.organization_id = m.organization_id
     and c.id = m.conversation_id
    where m.organization_id = p_org
      and m.direction = 'inbound'
      and m.sent_at >= p_inicio
      and m.sent_at < p_fim
      and c.assigned_to_user_id is not null
  ),
  inbounds as (
    select m.conversation_id, min(m.sent_at) as primeiro
    from public.messages m
    where m.organization_id = p_org
      and m.direction = 'inbound'
      and m.sent_at >= p_inicio
      and m.sent_at < p_fim
    group by m.conversation_id
  ),
  novas as (
    select i.conversation_id, i.primeiro
    from inbounds i
    where not exists (
      select 1
      from public.messages anterior
      where anterior.organization_id = p_org
        and anterior.conversation_id = i.conversation_id
        and anterior.direction = 'inbound'
        and anterior.sent_at < p_inicio
    )
  ),
  primeira_humana as (
    select n.primeiro, o.sent_by_user_id as quem, o.sent_at as saida
    from novas n
    join lateral (
      select o.sent_by_user_id, o.sent_at
      from public.messages o
      where o.organization_id = p_org
        and o.conversation_id = n.conversation_id
        and o.direction = 'outbound'
        and o.status in ('sent', 'delivered', 'read')
        and o.sent_by_user_id is not null
        and o.sent_at >= n.primeiro
        and o.sent_at < p_fim
      order by o.sent_at
      limit 1
    ) o on true
  ),
  agentes as (
    select uo.user_id
    from public.user_organizations uo
    where uo.organization_id = p_org
      and uo.role = 'agent'
      and uo.accepted_at is not null
      and uo.revoked_at is null
  ),
  pessoas as (
    select user_id from agentes
    union
    select owner_user_id from leads_novos where owner_user_id is not null
    union
    select owner_user_id from ganhos where owner_user_id is not null
    union
    select owner_user_id from entradas
      where owner_user_id is not null
        and nome in ('em atendimento', 'consulta agendada', 'consulta realizada')
    union
    select user_id from msgs
    union
    select user_id from responsaveis_conversa
  ),
  metricas as (
    select
      p.user_id,
      (
        select uo.role
        from public.user_organizations uo
        where uo.organization_id = p_org
          and uo.user_id = p.user_id
          and uo.accepted_at is not null
          and uo.revoked_at is null
        limit 1
      ) as papel,
      coalesce(ln.leads_recebidos, 0) as leads_recebidos,
      coalesce(ms.mensagens_enviadas, 0) as mensagens_enviadas,
      rp.p50_segundos,
      coalesce(rp.amostra_resposta, 0) as amostra_resposta,
      coalesce(ag.agendamentos, 0) as agendamentos,
      coalesce(cr.consultas_realizadas, 0) as consultas_realizadas,
      coalesce(gv.vendas, 0) as vendas
    from pessoas p
    left join (
      select owner_user_id, count(*)::int as leads_recebidos
      from leads_novos
      where owner_user_id is not null
      group by owner_user_id
    ) ln on ln.owner_user_id = p.user_id
    left join (
      select user_id, count(*)::int as mensagens_enviadas
      from msgs
      group by user_id
    ) ms on ms.user_id = p.user_id
    left join (
      select quem as user_id,
             count(*)::int as amostra_resposta,
             round((percentile_cont(0.5) within group (
               order by extract(epoch from (saida - primeiro))
             ))::numeric, 1) as p50_segundos
      from primeira_humana
      group by quem
    ) rp on rp.user_id = p.user_id
    left join (
      select owner_user_id, count(*)::int as agendamentos
      from entradas
      where nome = 'consulta agendada' and owner_user_id is not null
      group by owner_user_id
    ) ag on ag.owner_user_id = p.user_id
    left join (
      select owner_user_id, count(*)::int as consultas_realizadas
      from entradas
      where nome = 'consulta realizada' and owner_user_id is not null
      group by owner_user_id
    ) cr on cr.owner_user_id = p.user_id
    left join (
      select owner_user_id, count(*)::int as vendas
      from ganhos
      where owner_user_id is not null
      group by owner_user_id
    ) gv on gv.owner_user_id = p.user_id
  ),
  ordenadas as (
    select m.*, row_number() over (order by m.leads_recebidos desc, m.user_id) as pos
    from metricas m
  )
  select jsonb_build_object(
    'truncada', (select count(*) > 40 from pessoas),
    'pessoas', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'user_id', o.user_id,
          'papel', o.papel,
          'leads_recebidos', o.leads_recebidos,
          'por_dia', (
            select coalesce(jsonb_agg(
              jsonb_build_object(
                'dia', to_char(d.dia, 'YYYY-MM-DD'),
                'total', coalesce(n.total, 0)
              )
              order by d.dia
            ), '[]'::jsonb)
            from dias d
            left join (
              select ln.dia, count(*)::int as total
              from leads_novos ln
              where ln.owner_user_id = o.user_id
              group by ln.dia
            ) n on n.dia = d.dia
          ),
          'mensagens_enviadas', o.mensagens_enviadas,
          'p50_segundos', o.p50_segundos,
          'amostra_resposta', o.amostra_resposta,
          'agendamentos', o.agendamentos,
          'consultas_realizadas', o.consultas_realizadas,
          'vendas', o.vendas,
          'valor_por_moeda', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'moeda', g.moeda,
              'quantidade', g.quantidade,
              'valor_cents', g.valor_cents
            ) order by g.moeda nulls last), '[]'::jsonb)
            from (
              select ga.moeda,
                     count(*)::int as quantidade,
                     coalesce(sum(ga.value_cents), 0)::bigint as valor_cents
              from ganhos ga
              where ga.owner_user_id = o.user_id
              group by ga.moeda
            ) g
          ),
          'conversao', case
            when o.leads_recebidos > 0 then round(o.vendas::numeric / o.leads_recebidos, 4)
            else null
          end
        )
        order by o.leads_recebidos desc, o.user_id
      )
      from ordenadas o
      where o.pos <= 40
    ), '[]'::jsonb),
    'sem_responsavel', jsonb_build_object(
      'leads_recebidos', (select count(*)::int from leads_novos where owner_user_id is null),
      'agendamentos', (
        select count(*)::int from entradas
        where nome = 'consulta agendada' and owner_user_id is null
      ),
      'consultas_realizadas', (
        select count(*)::int from entradas
        where nome = 'consulta realizada' and owner_user_id is null
      ),
      'vendas', (select count(*)::int from ganhos where owner_user_id is null),
      'valor_por_moeda', coalesce((
        select jsonb_agg(jsonb_build_object(
          'moeda', g.moeda,
          'quantidade', g.quantidade,
          'valor_cents', g.valor_cents
        ) order by g.moeda nulls last)
        from (
          select ga.moeda,
                 count(*)::int as quantidade,
                 coalesce(sum(ga.value_cents), 0)::bigint as valor_cents
          from ganhos ga
          where ga.owner_user_id is null
          group by ga.moeda
        ) g
      ), '[]'::jsonb)
    )
  ) into v_equipe;

  return jsonb_build_object('funil', v_funil, 'equipe', v_equipe);
end;
$fn$;


revoke all on function public.fn_painel_comercial(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.fn_painel_comercial(uuid, timestamptz, timestamptz) to authenticated, service_role;

comment on function public.fn_painel_comercial(uuid, timestamptz, timestamptz) is
  'Funil do período e comparativo de quem vende. Security definer com guarda de gerente: o índice vale e a RLS não é relida linha a linha. Número interno fica de fora. Não devolve nome, só user_id.';

create or replace function public.fn_atrito_metrics(
  p_org uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_abandono_horas int default 72,
  p_repeticao_min float8 default 0.7,
  p_espera_horas int default 4
) returns jsonb
language sql stable
set search_path = public
as $$
  with
  -- DENOMINADOR DEFINITIVO: demandas encerradas na janela. Não mais os casos.
  demandas_j as (
    select d.id, d.agent_case_id, d.aberta_em, d.fechada_em, d.desfecho
      from public.demandas d
     where d.organization_id = p_org
       and d.fechada_em is not null
       and d.fechada_em >= p_from
       and d.fechada_em <  p_to
  ),
  -- Turnos: mensagens de TODAS as conversas da demanda (N:N), dentro da vida
  -- dela. Uma demanda que atravessou dois canais soma os dois.
  turnos as (
    select d.id,
           (select count(*)
              from public.demanda_conversas dc
              join public.messages m
                on m.conversation_id = dc.conversation_id
               and m.organization_id = p_org
               and m.sent_at >= d.aberta_em
               and m.sent_at <  d.fechada_em
             where dc.demanda_id = d.id) as n
      from demandas_j d
  ),
  -- Insistência: só existe onde houve caso. O payload declara o denominador
  -- próprio (`demandas_com_caso`) para o número não ser lido como se fosse
  -- sobre o total.
  insistencia as (
    select avg(c.followup_attempts)::float8 as media,
           max(c.followup_attempts)         as maximo,
           count(*)                         as base
      from demandas_j d
      join public.agent_cases c on c.id = d.agent_case_id
  ),
  humano as (
    select e.case_id, count(*) as intervencoes, min(e.created_at) as primeiro_toque
      from public.agent_case_events e
      join demandas_j d on d.agent_case_id = e.case_id
     where e.organization_id = p_org and e.actor_kind = 'human'
     group by e.case_id
  ),
  espera_fila as (
    select extract(epoch from (h.primeiro_toque - d.aberta_em)) as segundos
      from demandas_j d join humano h on h.case_id = d.agent_case_id
     where h.primeiro_toque > d.aberta_em
  ),
  retrabalho as (
    select count(distinct e.case_id) as n
      from public.agent_case_events e
      join demandas_j d on d.agent_case_id = e.case_id
     where e.organization_id = p_org
       and (e.kind = 'escalated' or e.human_action = 'escalate')
  ),
  abandono as (
    select
      count(*) filter (
        where cv.last_outbound_at >= p_from and cv.last_outbound_at < p_to
          and (cv.last_inbound_at is null or cv.last_outbound_at > cv.last_inbound_at)
          and cv.last_outbound_at < now() - make_interval(hours => p_abandono_horas)
          and cv.status not in ('resolved', 'closed')
      ) as abandonadas,
      count(*) filter (
        where cv.last_outbound_at >= p_from and cv.last_outbound_at < p_to
      ) as com_fala_nossa
      from public.conversations cv
     where cv.organization_id = p_org
       and cv.last_outbound_at >= p_from
       and cv.last_outbound_at < p_to
  ),
  -- INVARIANTE 4, agora VERIFICÁVEL: demanda aberta sem próximo passo é o
  -- vazamento que a doutrina proíbe. Antes da 0119 isto não era enumerável.
  sem_proximo_passo as (
    select count(*) as n
      from public.demandas d
     where d.organization_id = p_org
       and d.fechada_em is null
       and d.proximo_passo is null
  ),
  demandas_abertas as (
    select count(*) as n from public.demandas d
     where d.organization_id = p_org and d.fechada_em is null
  ),
  inbounds as (
    select m.conversation_id, m.sent_at, m.body,
           lag(m.body)    over (partition by m.conversation_id order by m.sent_at) as body_anterior,
           lag(m.sent_at) over (partition by m.conversation_id order by m.sent_at) as sent_at_anterior
      from public.messages m
     where m.organization_id = p_org and m.direction = 'inbound' and m.body is not null
       and m.sent_at >= p_from and m.sent_at < p_to
  ),
  repeticao as (
    select
      count(*) filter (
        where i.body_anterior is not null
          and exists (select 1 from public.messages o
                       where o.organization_id = p_org and o.conversation_id = i.conversation_id
                         and o.direction = 'outbound'
                         and o.sent_at > i.sent_at_anterior and o.sent_at < i.sent_at)
          and public.fn_atrito_jaccard(i.body, i.body_anterior) >= p_repeticao_min
      ) as repetidas,
      count(*) filter (
        where i.body_anterior is not null
          and exists (select 1 from public.messages o
                       where o.organization_id = p_org and o.conversation_id = i.conversation_id
                         and o.direction = 'outbound'
                         and o.sent_at > i.sent_at_anterior and o.sent_at < i.sent_at)
      ) as com_resposta_no_meio
      from inbounds i
  ),
  espera_calada as (
    select count(*) filter (where prox.espera_s > p_espera_horas * 3600) as caladas,
           count(*) as com_resposta,
           percentile_cont(0.9) within group (order by prox.espera_s) as p90_s
      from (
        select extract(epoch from (
                 (select min(o.sent_at) from public.messages o
                   where o.organization_id = p_org and o.conversation_id = m.conversation_id
                     and o.direction = 'outbound' and o.sent_at > m.sent_at) - m.sent_at)) as espera_s
          from public.messages m
         where m.organization_id = p_org and m.direction = 'inbound'
           and m.sent_at >= p_from and m.sent_at < p_to
      ) prox
     where prox.espera_s is not null
  ),
  envios as (
    select count(*) filter (where m.sent_via = 'ai')              as por_ia,
           count(*) filter (where m.sent_via = 'automation')      as por_automacao,
           count(*) filter (where m.sent_via = 'system')          as por_integracao,
           count(*) filter (where m.sent_via = 'user')            as por_humano_no_sistema,
           count(*) filter (where m.sent_via = 'external_device') as por_humano_fora
      from public.messages m
     where m.organization_id = p_org and m.direction = 'outbound'
       and m.sent_at >= p_from and m.sent_at < p_to
  ),
  vetos as (
    select count(*) filter (where t.vetoed_gate is not null) as vetados,
           count(distinct t.job_id) as execucoes
      from public.before_send_traces t
     where t.organization_id = p_org and t.created_at >= p_from and t.created_at < p_to
  ),
  descadastros as (
    select count(*) as n from public.contacts c
     where c.organization_id = p_org and c.blocked_at is not null
       and c.blocked_at >= p_from and c.blocked_at < p_to
  ),
  pedidos_humano as (
    select count(*) as n from public.crm_lead_activities a
     where a.organization_id = p_org and a.type = 'handoff_triggered'
       and a.performed_at >= p_from and a.performed_at < p_to
  ),
  -- ─── O LAÇO DE RETORNO DA PASSAGEM (migration 0294) ──────────────────────
  -- A pergunta que mede se o briefing serviu para alguma coisa: DEPOIS de a IA
  -- passar a conversa, o cliente precisou repetir o que já tinha dito? Se o
  -- contexto chegou a quem assumiu, a repetição cai; se não chegou, ela não
  -- muda — e a feature é decoração.
  --
  -- A RÉGUA, escrita para o número não envelhecer:
  --   · limiar         = `p_repeticao_min` (0.7), o MESMO do índice de
  --                      repergunta — dois limiares para o mesmo fenômeno
  --                      fariam dois números incomparáveis na mesma tela;
  --   · janela         = 24 h depois da passagem. Mais que isso já é outra
  --                      conversa; menos deixaria de fora o atendente que
  --                      assumiu no dia seguinte;
  --   · denominador    = passagens em que o cliente VOLTOU A FALAR. Sem fala
  --                      nova não há repetição a medir, e contá-las como "não
  --                      repetiu" inflaria o número para o lado bonito. É a
  --                      mesma regra de `lib/metrics/atrito.ts`: ausência de
  --                      dado é `null`, nunca `0` — e é a razão de as DUAS
  --                      chaves saírem daqui (numerador e denominador), em vez
  --                      de uma razão já calculada.
  repeticao_pos_passagem as (
    select count(*) filter (where r.repetiu) as repetidas,
           count(*)                          as medidas
      from (
        select p.id,
               exists (
                 select 1
                   from public.messages depois
                   join public.messages antes
                     on antes.organization_id = depois.organization_id
                    and antes.conversation_id = depois.conversation_id
                    and antes.direction = 'inbound'
                    and antes.body is not null
                    and antes.sent_at < p.criado_em
                  where depois.organization_id = p.organization_id
                    and depois.conversation_id = p.conversation_id
                    and depois.direction = 'inbound'
                    and depois.body is not null
                    and depois.sent_at > p.criado_em
                    and depois.sent_at < p.criado_em + interval '24 hours'
                    and public.fn_atrito_jaccard(depois.body, antes.body) >= p_repeticao_min
               ) as repetiu
          from public.passagens_de_atendimento p
         where p.organization_id = p_org
           and p.criado_em >= p_from and p.criado_em < p_to
           and exists (
             select 1 from public.messages m
              where m.organization_id = p.organization_id
                and m.conversation_id = p.conversation_id
                and m.direction = 'inbound'
                and m.body is not null
                and m.sent_at > p.criado_em
                and m.sent_at < p.criado_em + interval '24 hours'
           )
      ) r
  ),
  eficiencia as (
    select count(*) filter (where status = 'won')  as ganhos,
           count(*) filter (
             where status = 'lost'
               -- A transferência entre funis não é perda comercial (migration 0266).
               and coalesce(lost_reason, '') <> 'moved_to_another_pipeline'
           ) as perdidos
      from public.crm_leads
     where organization_id = p_org and status in ('won', 'lost')
       and closed_at >= p_from and closed_at < p_to
  )
  select jsonb_build_object(
    'escopo', jsonb_build_object(
      'demandas',            (select count(*) from demandas_j),
      'demandas_com_caso',   (select base from insistencia),
      'demandas_abertas',    (select n from demandas_abertas),
      'de', p_from, 'ate', p_to,
      'abandono_horas', p_abandono_horas,
      'repeticao_min',  p_repeticao_min,
      'espera_horas',   p_espera_horas,
      -- Marca a régua do denominador: quem comparar dois períodos precisa saber
      -- se foram medidos sobre casos ou sobre demandas.
      'denominador', 'demandas'
    ),
    'cliente', jsonb_build_object(
      'turnos_p50',        (select percentile_cont(0.5) within group (order by n) from turnos),
      'turnos_p90',        (select percentile_cont(0.9) within group (order by n) from turnos),
      'insistencia_media', (select media  from insistencia),
      'insistencia_max',   (select maximo from insistencia),
      'pedidos_de_humano', (select n from pedidos_humano),
      'descadastros',      (select n from descadastros),
      'abandonos',         (select abandonadas   from abandono),
      'conversas_com_fala_nossa', (select com_fala_nossa from abandono),
      'reperguntas',              (select repetidas            from repeticao),
      'perguntas_com_resposta',   (select com_resposta_no_meio from repeticao),
      'esperas_caladas',          (select caladas      from espera_calada),
      'esperas_medidas',          (select com_resposta from espera_calada),
      'espera_resposta_p90_s',    (select p90_s        from espera_calada),
      -- As duas chaves do laço da passagem (0294). Numerador e denominador
      -- SEPARADOS de propósito: a razão é calculada na borda, que é onde
      -- mora a regra de devolver `null` quando o denominador é zero.
      'repeticao_pos_passagem',   (select repetidas from repeticao_pos_passagem),
      'passagens_medidas',        (select medidas   from repeticao_pos_passagem)
    ),
    'empresa', jsonb_build_object(
      'intervencoes_por_demanda', (select avg(coalesce(h.intervencoes, 0))::float8
                                     from demandas_j d left join humano h on h.case_id = d.agent_case_id),
      'espera_humana_p50_s',      (select percentile_cont(0.5) within group (order by segundos) from espera_fila),
      'espera_humana_p90_s',      (select percentile_cont(0.9) within group (order by segundos) from espera_fila),
      'retrabalho',               (select n from retrabalho),
      'vetos',                    (select vetados  from vetos),
      'execucoes_medidas',        (select execucoes from vetos),
      'envios_por_ia',            (select por_ia                from envios),
      'envios_por_automacao',     (select por_automacao         from envios),
      'envios_por_integracao',    (select por_integracao        from envios),
      'envios_humano_no_sistema', (select por_humano_no_sistema from envios),
      'envios_humano_fora',       (select por_humano_fora       from envios),
      -- O invariante 4 vira NÚMERO na tela: demanda aberta sem próximo passo é
      -- vazamento, e vazamento invisível é o que a doutrina inteira combate.
      'demandas_sem_proximo_passo', (select n from sem_proximo_passo)
    ),
    'eficiencia', jsonb_build_object(
      'ganhos',   (select ganhos   from eficiencia),
      'perdidos', (select perdidos from eficiencia)
    )
  );
$$;


revoke all on function public.fn_atrito_metrics(uuid, timestamptz, timestamptz, int, float8, int) from public, anon;
grant execute on function public.fn_atrito_metrics(uuid, timestamptz, timestamptz, int, float8, int) to authenticated, service_role;

notify pgrst, 'reload schema';
