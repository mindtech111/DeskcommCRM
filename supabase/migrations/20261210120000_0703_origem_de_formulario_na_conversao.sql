-- manifest: Formulário grava a origem de anúncio no contato (ad_platform site, UTMs e cliques) sem reescrever contacts.source nem uma origem já carimbada, para a conversão da Meta e do Google lerem o lead da landing.
-- 0703: origem de formulário na conversão
--
-- O webhook de captação já punha utm_* no contato e o gclid só no card. A
-- conversão não lê o card: a Meta exige source_metadata.ad_platform = 'site'
-- com utm da Meta, e o Google exige o clique em ad_source_id / click_identifiers.
-- Sem este carimbo o lead da landing nunca era elegível.
--
-- Não reusa fn_estampar_atribuicao_de_anuncio: aquela função também faz
-- `source = p_platform`. Num contato que já veio do WhatsApp isso trocaria a
-- origem do cadastro. Aqui o merge é só no jsonb, com a mesma guarda de
-- primeiro toque (ad_platform ainda nulo) e o mesmo filtro de organização.

create or replace function public.fn_estampar_origem_de_formulario(
  p_org uuid,
  p_contact uuid,
  p_metadata jsonb
) returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- `jsonb || null` vira null e apagaria o metadata inteiro. Metadata vazio
  -- não é origem: não há o que carimbar.
  if p_metadata is null or p_metadata = 'null'::jsonb or p_metadata = '{}'::jsonb then
    return;
  end if;

  update public.contacts
  set
    source_metadata = coalesce(source_metadata, '{}'::jsonb) || p_metadata,
    updated_at = now()
  where id = p_contact
    and organization_id = p_org
    and source_metadata->>'ad_platform' is null;
end;
$$;

comment on function public.fn_estampar_origem_de_formulario(uuid, uuid, jsonb) is
  'Grava a origem de um lead de formulário no contato — só na primeira vez e só nesta organização. Merge de source_metadata, nunca reescreve contacts.source (um contato de WhatsApp continua WhatsApp). A guarda source_metadata->>''ad_platform'' is null é o primeiro toque: anúncio já carimbado não é substituído pelo formulário. security definer + revoke de anon/authenticated: só o backend chama isto.';

revoke execute on function public.fn_estampar_origem_de_formulario(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fn_estampar_origem_de_formulario(uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
