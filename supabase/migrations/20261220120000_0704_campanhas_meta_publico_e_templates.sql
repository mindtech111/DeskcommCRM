-- manifest: Campanha ganha colunas opcionais do disparo pela API oficial da Meta (nome, idioma e variáveis do template, teto diário) e o filtro de público passa a aceitar recência de campanha, recência de compra, sorteio e volume diário — sem mudar campanha WAHA já existente.
-- 0704: campanhas — público e templates da Meta
--
-- Aditiva e idempotente. Campanha WAHA continua com as colunas novas em NULL:
-- o motor de texto livre não lê o que não foi preenchido.
--
-- O filtro de audiência mora em `campaigns.audience_filter` (jsonb). Os
-- critérios novos (`min_dias_desde_ultima_campanha`,
-- `min_dias_desde_ultima_compra`, `selecao_aleatoria`, `volume_diario`) não
-- pedem coluna própria: o Zod em `lib/campanhas/audiencia.ts` é o schema, e
-- filtro antigo sem essas chaves continua válido porque o parse aplica o
-- default. Esta migration só documenta o contrato no COMMENT da coluna.
--
-- RLS de `campaigns` já existe (0375): SELECT para quem está na organização,
-- escrita para manager+. Coluna nova herda a policy; não se recria.

alter table public.campaigns
  add column if not exists meta_template_name text;

alter table public.campaigns
  add column if not exists meta_template_language text;

alter table public.campaigns
  add column if not exists meta_template_values jsonb;

alter table public.campaigns
  add column if not exists daily_limit integer;

comment on column public.campaigns.meta_template_name is
  'Nome do template aprovado na Meta, para disparo pelo canal oficial. NULL = campanha de texto livre (WAHA) ou ainda sem modelo escolhido.';

comment on column public.campaigns.meta_template_language is
  'Idioma do template da Meta (ex.: pt_BR). NULL quando a campanha não usa template; o aplicativo assume pt_BR na hora de enviar se o nome estiver preenchido e o idioma vazio.';

comment on column public.campaigns.meta_template_values is
  'Variáveis do template da Meta, no formato que o montador de envio já usa. NULL = sem variável ou campanha de texto livre.';

comment on column public.campaigns.daily_limit is
  'Teto diário desta campanha (quantos destinatários saem por dia). NULL = sem teto próprio; o motor do disparo oficial lê este valor. Distinto de teto_diario, que é o override de pacing anti-banimento.';

comment on column public.campaigns.audience_filter is
  'Filtro de público da campanha. Além dos critérios já existentes, aceita min_dias_desde_ultima_campanha (inteiro ≥ 0), min_dias_desde_ultima_compra (inteiro ≥ 0), selecao_aleatoria (boolean, default false) e volume_diario (inteiro > 0). Schema em lib/campanhas/audiencia.ts.';

do $$ begin
  alter table public.campaigns
    add constraint campaigns_daily_limit_check
    check (daily_limit is null or daily_limit > 0);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.campaigns
    add constraint campaigns_meta_template_values_objeto
    check (
      meta_template_values is null
      or jsonb_typeof(meta_template_values) = 'object'
    );
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.campaigns
    add constraint campaigns_meta_template_name_check
    check (meta_template_name is null or btrim(meta_template_name) <> '');
exception when duplicate_object then null; end $$;
