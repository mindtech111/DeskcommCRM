-- manifest: Janela pós-venda por funil, desligada por padrão. fn_nascer_lead_da_conversa não cria card quando settings.janela_pos_venda_dias está entre 1 e 3650 e já existe ganho do mesmo contato nesse funil fechado há menos de N dias. Ausente, 0 ou valor fora dessa faixa mantém o comportamento atual. Não grava dado de nenhum funil. Não aplicar sem aprovação.
-- 0698 — a corrida do nascimento também respeita a janela pós-venda.
--
-- A decisão mora em TypeScript (`garantirLeadDaConversa`), que devolve
-- `venda_recente` e grava a atividade no ganho. Esta função é o INSERT, no
-- caminho ativo, e já recusava lead aberto. Sem a mesma recusa aqui, uma
-- chamada direta (ou a mensagem que passou da leitura no TypeScript) ainda
-- abria o card duplicado. Ausente ou 0 não muda o INSERT de hoje.
--
-- NÃO APLICAR SEM APROVAÇÃO. O arquivo entra no PR para o clone poder
-- atualizar; ninguém roda isto em banco de cliente neste passo.

create or replace function public.fn_nascer_lead_da_conversa(
  p_org uuid,
  p_contact uuid,
  p_pipeline uuid,
  p_stage uuid,
  p_title text,
  p_source text,
  p_source_metadata jsonb default '{}'::jsonb,
  p_tags text[] default '{}'::text[]
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_janela int := 0;
  v_ganho uuid;
begin
  -- Serializa por (organização, contato). Transaction-scoped: liberado no
  -- commit, sem risco de lock vazado.
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_contact::text, 0));

  select id into v_id
    from public.crm_leads
   where organization_id = p_org
     and contact_id = p_contact
     and status = 'open'
   limit 1;

  -- NULL significa "já existe", e quem chama traduz isso para `ja_existe`. Não é
  -- erro: é o desfecho correto da segunda mensagem.
  if v_id is not null then
    return null;
  end if;

  -- Janela pós-venda. Ausente, lixo, 0 ou acima de 3650 = desligada (o mesmo
  -- teto de `pipelineConfigPatchSchema.janela_pos_venda_dias`). Ligada, ganho
  -- recente NESTE funil impede o card. Perdido não entra. Devolve NULL, o
  -- mesmo sinal de "não criei": quem distingue `venda_recente` e grava a
  -- atividade é o TypeScript, que olha antes.
  select case
           when (p.settings ->> 'janela_pos_venda_dias') ~ '^[0-9]{1,4}$'
            and (p.settings ->> 'janela_pos_venda_dias')::int between 1 and 3650
           then (p.settings ->> 'janela_pos_venda_dias')::int
           else 0
         end
    into v_janela
    from public.crm_pipelines p
   where p.id = p_pipeline
     and p.organization_id = p_org;

  v_janela := coalesce(v_janela, 0);

  if v_janela > 0 then
    select l.id into v_ganho
      from public.crm_leads l
     where l.organization_id = p_org
       and l.contact_id = p_contact
       and l.pipeline_id = p_pipeline
       and l.status = 'won'
       and l.closed_at > now() - make_interval(hours => v_janela * 24)
     order by l.closed_at desc
     limit 1;

    if v_ganho is not null then
      return null;
    end if;
  end if;

  -- A moeda é a da organização. Sem ela o negócio pegava o default da coluna
  -- ('BRL') em QUALQUER organização, e o valor que o assistente grava depois
  -- saía para a plataforma de anúncio como real: ₲125.000 viravam R$ 125.000.
  insert into public.crm_leads
    (organization_id, pipeline_id, stage_id, contact_id, title, source, source_metadata, tags, currency)
  values
    (p_org, p_pipeline, p_stage, p_contact, p_title, p_source, coalesce(p_source_metadata, '{}'::jsonb), coalesce(p_tags, '{}'::text[]),
     coalesce((select o.currency from public.organizations o where o.id = p_org), 'BRL'))
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.fn_nascer_lead_da_conversa(uuid, uuid, uuid, uuid, text, text, jsonb, text[]) from public, anon;
grant  execute on function public.fn_nascer_lead_da_conversa(uuid, uuid, uuid, uuid, text, text, jsonb, text[]) to authenticated, service_role;

comment on function public.fn_nascer_lead_da_conversa(uuid, uuid, uuid, uuid, text, text, jsonb, text[]) is
  'Cria o lead da conversa serializando por (organização, contato). Devolve NULL se já existe aberto, ou se a janela pós-venda do funil (settings.janela_pos_venda_dias, 1 a 3650) alcança um ganho recente do mesmo contato nesse funil. Ausente ou 0 não olha ganho.';
