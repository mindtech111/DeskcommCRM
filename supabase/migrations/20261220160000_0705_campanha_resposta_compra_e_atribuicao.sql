-- manifest: Contato ganha a data da última compra vinda de fora do funil; a campanha passa a declarar quem recebe as respostas (pessoa ou rodízio) para mover o card aberto e atribuir conversa e negócio.
-- 0705: campanha — resposta, última compra e atribuição
--
-- Aditiva e idempotente. Campanha antiga fica com as colunas novas em NULL e
-- continua atribuindo pelo agente de IA / regra do número. Contato sem
-- last_purchase_at segue sendo filtrado só pelo ganho do CRM.

alter table public.contacts
  add column if not exists last_purchase_at timestamptz;

comment on column public.contacts.last_purchase_at is
  'Data da última compra conhecida fora do funil (planilha da loja, ERP). O filtro min_dias_desde_ultima_compra usa o mais recente entre este campo e o closed_at dos negócios ganhos.';

create index if not exists idx_contacts_org_last_purchase
  on public.contacts (organization_id, last_purchase_at)
  where last_purchase_at is not null;

alter table public.campaigns
  add column if not exists reply_assignment_mode text;

alter table public.campaigns
  add column if not exists reply_assignee_user_id uuid;

alter table public.campaigns
  add column if not exists reply_assignee_user_ids uuid[] not null default '{}';

alter table public.campaigns
  add column if not exists reply_round_robin_cursor integer not null default 0;

comment on column public.campaigns.reply_assignment_mode is
  'Como atribuir conversa e card quando o destinatário responde: specific (uma pessoa) ou round_robin (revezamento). NULL = não atribui humano; vale a regra do número.';

comment on column public.campaigns.reply_assignee_user_id is
  'Atendente humano quando reply_assignment_mode = specific.';

comment on column public.campaigns.reply_assignee_user_ids is
  'Pool do rodízio quando reply_assignment_mode = round_robin.';

comment on column public.campaigns.reply_round_robin_cursor is
  'Próximo índice do rodízio de respostas. Avança a cada atribuição.';

do $$ begin
  alter table public.campaigns
    add constraint campaigns_reply_assignment_mode_check
    check (
      reply_assignment_mode is null
      or reply_assignment_mode in ('specific', 'round_robin')
    );
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.campaigns
    add constraint campaigns_reply_round_robin_cursor_check
    check (reply_round_robin_cursor >= 0);
exception when duplicate_object then null; end $$;
