-- manifest: Resumo diário comercial por e-mail — lista de destinatários por organização em painel_metas (opt-in; vazia = não envia).
-- 0696: destinatários do resumo diário
--
-- Opt-in por organização: o cron só envia para quem estiver nesta lista. Lista
-- vazia (o padrão) = nenhum e-mail sai. Mora em painel_metas porque é a linha
-- de configuração comercial da organização, com a mesma RLS (membro lê; só o
-- service_role grava).

alter table public.painel_metas
  add column if not exists resumo_diario_emails text[] not null default '{}';

comment on column public.painel_metas.resumo_diario_emails is
  'E-mails que recebem o resumo comercial diário (cron resumo-diario-comercial). Vazio = não envia.';
