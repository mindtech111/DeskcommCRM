-- manifest: "Esperando resposta" ignora despedida (obrigada, ok, combinado, figurinha), o dashboard ganha a lista dessas conversas para fechar direto dele, o tempo até cada etapa do funil e a base do custo por lead do período anterior (pedido da gestão comercial da Inochi, 01/12/2026).
-- 0697: esperando resposta ignora despedida
--
-- Medido na produção da Inochi em 01/12/2026: das 53 conversas que a 0695
-- contava como "esperando resposta", 27 tinham como última mensagem do cliente
-- só um agradecimento, um "ok"/"combinado" ou uma figurinha. A conversa tinha
-- terminado; o painel cobrava resposta.
--
-- fn_mensagem_e_despedida(tipo, texto): figurinha e reação são despedida;
-- texto é despedida quando, sem pontuação e emoji, tem até 45 caracteres,
-- COMEÇA por uma fórmula de fecho e não tem pergunta ("?") nem palavra de
-- pedido (quanto, valor, preço, agendar, horário, quero, pode, mas...). Texto
-- só de emoji também (sem dígito: "15/12" é resposta, não despedida). Contraexemplos conferidos: "Obrigada! Quanto custa o
-- soro?", "ok, quero agendar", "Boa tarde" e "Obrigada, mas preciso remarcar"
-- continuam esperando resposta. A regra erra para o lado de manter na lista.
--
-- Nada some: as despedidas continuam contadas à parte (sem_resposta_despedida)
-- e listadas em "aguardando", onde quem gerencia fecha a conversa. Uma mensagem
-- nova do cliente reabre a conversa fechada (0396).
--
-- De carona: anterior.leads_de_anuncio (leads do período anterior que vieram
-- de um anúncio da Meta), para o card de custo por lead comparar períodos.

create or replace function public.fn_mensagem_e_despedida(p_tipo text, p_texto text)
returns boolean
language sql
immutable
set search_path = ''
as $fn$
  select case
    when p_tipo in ('sticker', 'reaction') then true
    when p_tipo is distinct from 'text' or p_texto is null then false
    when position('?' in p_texto) > 0 then false
    else (
      with n as (select btrim(regexp_replace(lower(p_texto), '[^a-zà-ú ]+', ' ', 'g')) as t)
      select (n.t = '' and p_texto !~ '[0-9]')
          or (length(n.t) <= 45
              and n.t ~ '^(muito )?(ok|okay|okey|obrigad[oa]+s?|obg|brigad[oa]|grat[ao]|gratid[aã]o|valeu|vlw|combinado|entendi+|perfeito|certo|blz|beleza|show|feito|otimo|ótimo|de nada|t[aá] bom|tudo certo|am[eé]m|disponha|imagina|eu (q |que )?agrade[cç]o|agrade[cç]o|respondido|ficamos [aà] disposi[cç][aã]o)\y'
              and n.t !~ '\y(quanto|valor|pre[cç]o|agend|hor[aá]rio|marcar|remarcar|quero|gostaria|pode|consegue|como|onde|quando|qual|mas)')
      from n)
  end
$fn$;

comment on function public.fn_mensagem_e_despedida(text, text) is
  'Mensagem do cliente que só encerra a conversa (agradecimento, ok, figurinha). Usada pelo "esperando resposta" do dashboard (0697).';

-- Conversas abertas de 1:1 cuja última mensagem é do cliente, com a
-- classificação da última mensagem recebida. Só para funções definer e cron.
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
       where l.organization_id = p_org and l.pipeline_id = v_pipeline
         and l.status = 'won' and l.closed_at >= p_inicio and l.closed_at < p_fim
         and l.closed_at >= l.created_at),
    'meta_mensal_cents', (select m.valor_cents_mes from public.painel_metas m where m.organization_id = p_org),
    -- "Fazer agora": pendências de hoje, independentes do período escolhido.
    'pendencias', jsonb_build_object(
      'sem_responsavel', (select count(*) from public.crm_leads l
         where l.organization_id = p_org and l.pipeline_id = v_pipeline and l.status = 'open' and l.owner_user_id is null),
      'vendas_sem_valor', (select count(*) from public.crm_leads l
         where l.organization_id = p_org and l.pipeline_id = v_pipeline and l.status = 'won'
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
       where l.organization_id = p_org and l.pipeline_id = v_pipeline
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
               where l.organization_id = p_org and l.pipeline_id = v_pipeline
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
       where l.organization_id = p_org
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
