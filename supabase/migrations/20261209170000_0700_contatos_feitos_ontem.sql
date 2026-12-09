-- manifest: Contatos feitos ontem — fn_contatos_feitos (só service_role) separa envios do CRM por usuário e envios do celular por número, sem nome de contato.
-- 0700: contatos feitos ontem, para o resumo comercial das 8h.
--
-- A janela (ontem no fuso da organização) é de quem chama. Aqui só se conta
-- o que saiu de fato: outbound, status sent/delivered/read, fora de grupo.
-- Por usuário: sent_via = 'user' e sent_by_user_id preenchido. IA, automação,
-- sistema e campanha (metadata.source = campaign) ficam de fora.
-- Por número: sent_via = 'external_device', agrupado pela sessão do canal.
-- Não devolve nome, telefone ou texto de contato — só quem da equipe enviou
-- e qual número da clínica saiu.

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
  v_usuarios jsonb;
  v_numeros jsonb;
begin
  if p_org is null or coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('erro', 'sem_permissao');
  end if;
  if p_inicio is null or p_fim is null or p_fim <= p_inicio then
    return jsonb_build_object('erro', 'janela_invalida');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'usuario_id', q.usuario_id,
           'nome', q.nome,
           'mensagens', q.mensagens,
           'contatos', q.contatos
         ) order by q.mensagens desc, q.nome), '[]'::jsonb)
    into v_usuarios
    from (
      select m.sent_by_user_id as usuario_id,
             left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 'Sem nome'), 80) as nome,
             count(*)::int as mensagens,
             count(distinct m.contact_id)::int as contatos
        from public.messages m
        join public.conversations c
          on c.id = m.conversation_id
         and c.organization_id = m.organization_id
        left join auth.users u on u.id = m.sent_by_user_id
       where m.organization_id = p_org
         and m.direction = 'outbound'
         and m.sent_via = 'user'
         and m.sent_by_user_id is not null
         and m.status in ('sent', 'delivered', 'read')
         and m.type not in ('reaction', 'system')
         and coalesce(c.is_group, false) = false
         and coalesce(m.metadata ->> 'source', '') <> 'campaign'
         and m.sent_at >= p_inicio
         and m.sent_at < p_fim
       group by m.sent_by_user_id, u.raw_user_meta_data
    ) q;

  select coalesce(jsonb_agg(jsonb_build_object(
           'sessao_id', q.sessao_id,
           'nome', q.nome,
           'numero', q.numero,
           'mensagens', q.mensagens,
           'contatos', q.contatos
         ) order by q.mensagens desc, q.nome), '[]'::jsonb)
    into v_numeros
    from (
      select m.channel_session_id as sessao_id,
             left(coalesce(
               nullif(btrim(s.display_name), ''),
               nullif(btrim(s.phone_number), ''),
               'Número sem nome'
             ), 80) as nome,
             left(coalesce(s.phone_number, ''), 20) as numero,
             count(*)::int as mensagens,
             count(distinct m.contact_id)::int as contatos
        from public.messages m
        join public.conversations c
          on c.id = m.conversation_id
         and c.organization_id = m.organization_id
        left join public.channel_sessions s
          on s.id = m.channel_session_id
         and s.organization_id = m.organization_id
       where m.organization_id = p_org
         and m.direction = 'outbound'
         and m.sent_via = 'external_device'
         and m.status in ('sent', 'delivered', 'read')
         and m.type not in ('reaction', 'system')
         and coalesce(c.is_group, false) = false
         and m.sent_at >= p_inicio
         and m.sent_at < p_fim
       group by m.channel_session_id, s.display_name, s.phone_number
    ) q;

  return jsonb_build_object(
    'por_usuario', v_usuarios,
    'por_numero', v_numeros
  );
end;
$fn$;

comment on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) is
  'Contatos feitos na janela: por usuário do CRM (sent_via=user) e por número conectado (sent_via=external_device). Só service_role. Sem nome de contato.';

revoke all on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
