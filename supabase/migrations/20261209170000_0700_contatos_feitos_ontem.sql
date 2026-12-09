-- manifest: Contatos feitos ontem — fn_contatos_feitos (só service_role) devolve o total da equipe e o recorte por pessoa e por número, sem nome de contato.
-- 0700: contatos feitos ontem, para o resumo comercial das 8h.
--
-- A janela (ontem no fuso da organização) é de quem chama. Conta o que uma
-- pessoa enviou: sent_via user (com sent_by_user_id) e external_device.
-- IA, automação, sistema, campanha, grupo, reação e falha ficam de fora.
-- O total soma as mensagens e deduplica o contato entre CRM e celular.
-- Por usuário: só o CRM. Por número: CRM e celular na mesma sessão.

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
  'Contatos feitos na janela: total da equipe (CRM e celular, contato distinto uma vez), por usuário do CRM e por número (CRM e celular). Só service_role. Sem nome de contato.';

revoke all on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
