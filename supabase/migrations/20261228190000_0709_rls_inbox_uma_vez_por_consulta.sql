-- manifest: A leitura do inbox, das mensagens e da timeline deixa de reavaliar a visibilidade em cada linha. A policy de SELECT de conversations passa a resolver papel e modo uma vez por consulta, no mesmo molde da 0690; messages e crm_lead_activities herdam essa leitura pelo EXISTS, sem chamar de novo a função por linha. Quem vê cada conversa, mensagem e atividade não muda.
-- 0709: RLS do inbox, uma vez por consulta
--
-- A 0690 tirou fn_can_view_lead do SELECT de crm_leads. conversations,
-- messages e crm_lead_activities ficaram de fora: a policy de conversa ainda
-- chama fn_can_view_conversation por linha, a de mensagem monta um hashed
-- SubPlan que varre conversations com essa função, e a da timeline varre
-- crm_leads chamando fn_can_view_lead de novo — mesmo com a policy do quadro
-- já barata. Medido em volume de clínica (~1000 conversas, ~9000 atividades):
-- vários segundos por leitura no papel authenticated, milissegundos no
-- service_role.
--
-- fn_can_view_conversation e fn_can_view_lead continuam existindo: outras
-- policies e funções as chamam. Só o SELECT destas três tabelas muda de
-- forma. O contexto já materializado por fn_contexto_de_visibilidade_de_lead
-- é o mesmo (papel, modo, usuário, admin de plataforma, sessão de suporte).

drop policy if exists "conversations_select" on public.conversations;
create policy "conversations_select" on public.conversations
  for select
  using (
    (select public.fn_is_platform_admin())
    or organization_id in (
      select c.organization_id
      from public.fn_contexto_de_visibilidade_de_lead() c
      where c.role in ('viewer', 'manager', 'admin')
         or c.visibility_mode = 'all'
    )
    or (
      organization_id in (
        select c.organization_id
        from public.fn_contexto_de_visibilidade_de_lead() c
        where c.role = 'agent'
          and c.visibility_mode = 'own_and_unassigned'
      )
      and (
        assigned_to_user_id is null
        or assigned_to_user_id = (select c.user_id from public.fn_contexto_de_visibilidade_de_lead() c limit 1)
      )
    )
    or (
      organization_id in (
        select c.organization_id
        from public.fn_contexto_de_visibilidade_de_lead() c
        where c.role = 'agent'
          and c.visibility_mode is distinct from 'all'
          and c.visibility_mode is distinct from 'own_and_unassigned'
      )
      and assigned_to_user_id = (select c.user_id from public.fn_contexto_de_visibilidade_de_lead() c limit 1)
    )
  );

-- messages_select já herdava o escopo pelo EXISTS em conversations. O
-- fn_is_platform_admin() solto reavaliava por linha; a forma (select …)
-- vira InitPlan. Platform admin continua vendo a mensagem mesmo quando o
-- EXISTS sozinho já bastaria, porque conversations_select também o inclui.
drop policy if exists "messages_select" on public.messages;
create policy "messages_select" on public.messages
  for select using (
    (select public.fn_is_platform_admin())
    or exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id
    )
  );

-- A timeline herda a visibilidade do lead-pai. O EXISTS em crm_leads já
-- aplica crm_leads_select (0690). Repetir fn_can_view_lead no EXISTS
-- reabria a varredura cara: o plano hasheava todos os leads visíveis e
-- chamava a função em cada um. Sem a função, o EXISTS continua falso
-- quando o lead não é visível ou lead_id é nulo — a mesma linha some.
drop policy if exists "crm_lead_activities_select" on public.crm_lead_activities;
create policy "crm_lead_activities_select" on public.crm_lead_activities
  for select using (
    exists (
      select 1 from public.crm_leads l
      where l.id = crm_lead_activities.lead_id
    )
  );

notify pgrst, 'reload schema';
