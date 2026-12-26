-- manifest: Módulo completo de Helpdesk / Tickets de Suporte (support_inboxes, support_tickets, support_ticket_messages) com numeração sequencial por organização a partir de 1001, deduplicação de Message-ID de e-mail e RLS multi-tenant.
-- 0708: helpdesk / support tickets
--
-- Tabelas:
--   1. public.support_inboxes         — caixas de entrada (in-app e e-mail) por organização
--   2. public.support_tickets         — tickets com número sequencial por organização (#1001+)
--   3. public.support_ticket_messages — histórico cronológico (inbound, outbound, internal_note)
--
-- Aditiva e idempotente. Segredos (webhook_secret_encrypted, resend_api_key_encrypted)
-- são cifrados at-rest pelas RPCs existentes fn_encrypt_oauth / fn_decrypt_oauth.

-- ---------------------------------------------------------------------------
-- 1. support_inboxes
-- ---------------------------------------------------------------------------
create table if not exists public.support_inboxes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  intake_token text not null unique,
  webhook_secret_encrypted text,
  from_name text,
  from_email text,
  reply_to_email text,
  resend_api_key_encrypted text,
  is_active boolean not null default true,
  last_received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint support_inboxes_name_nonempty check (btrim(name) <> ''),
  constraint support_inboxes_slug_nonempty check (btrim(slug) <> ''),
  constraint support_inboxes_intake_token_len check (char_length(intake_token) >= 16),
  constraint support_inboxes_org_slug_unique unique (organization_id, slug)
);

create index if not exists idx_support_inboxes_org_active
  on public.support_inboxes (organization_id, is_active);

alter table public.support_inboxes enable row level security;

drop policy if exists support_inboxes_select on public.support_inboxes;
create policy support_inboxes_select on public.support_inboxes
  for select using (organization_id in (select public.fn_user_org_ids()));

drop policy if exists support_inboxes_insert on public.support_inboxes;
create policy support_inboxes_insert on public.support_inboxes
  for insert with check (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

drop policy if exists support_inboxes_update on public.support_inboxes;
create policy support_inboxes_update on public.support_inboxes
  for update
  using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  )
  with check (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

drop policy if exists support_inboxes_delete on public.support_inboxes;
create policy support_inboxes_delete on public.support_inboxes
  for delete using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

revoke all on table public.support_inboxes from anon;
grant select, insert, update, delete on table public.support_inboxes to authenticated;
grant all on table public.support_inboxes to service_role;

drop trigger if exists trg_support_inboxes_set_updated_at on public.support_inboxes;
create trigger trg_support_inboxes_set_updated_at
  before update on public.support_inboxes
  for each row execute function public.fn_set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. support_tickets
-- ---------------------------------------------------------------------------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  inbox_id uuid not null references public.support_inboxes(id) on delete cascade,
  ticket_number integer not null,
  contact_id uuid references public.contacts(id) on delete set null,
  subject text not null,
  status text not null default 'open',
  priority text not null default 'normal',
  category text not null default 'other',
  source text not null default 'in_app',
  requester_email text not null,
  requester_name text,
  assignee_id uuid references auth.users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}'::text[],
  last_message_at timestamptz not null default now(),
  first_response_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint support_tickets_org_number_unique unique (organization_id, ticket_number),
  constraint support_tickets_number_positive check (ticket_number >= 1001),
  constraint support_tickets_status_check check (
    status in ('open', 'pending', 'waiting_customer', 'resolved', 'closed')
  ),
  constraint support_tickets_priority_check check (
    priority in ('low', 'normal', 'high', 'urgent')
  ),
  constraint support_tickets_source_check check (
    source in ('in_app', 'email', 'manual')
  ),
  constraint support_tickets_subject_nonempty check (btrim(subject) <> ''),
  constraint support_tickets_requester_email_nonempty check (btrim(requester_email) <> ''),
  constraint support_tickets_metadata_object check (jsonb_typeof(metadata) = 'object')
);

create index if not exists idx_support_tickets_org_status_last_message
  on public.support_tickets (organization_id, status, last_message_at desc);

create index if not exists idx_support_tickets_inbox_last_message
  on public.support_tickets (inbox_id, last_message_at desc);

create index if not exists idx_support_tickets_contact
  on public.support_tickets (organization_id, contact_id)
  where contact_id is not null;

create or replace function public.fn_assign_support_ticket_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next integer;
begin
  if new.ticket_number is not null and new.ticket_number >= 1001 then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('support_ticket_number:' || new.organization_id::text));

  select coalesce(max(ticket_number), 1000) + 1
    into v_next
    from public.support_tickets
   where organization_id = new.organization_id;

  new.ticket_number := v_next;
  return new;
end;
$$;

revoke execute on function public.fn_assign_support_ticket_number() from anon;

drop trigger if exists trg_support_tickets_assign_number on public.support_tickets;
create trigger trg_support_tickets_assign_number
  before insert on public.support_tickets
  for each row execute function public.fn_assign_support_ticket_number();

alter table public.support_tickets enable row level security;

drop policy if exists support_tickets_select on public.support_tickets;
create policy support_tickets_select on public.support_tickets
  for select using (organization_id in (select public.fn_user_org_ids()));

drop policy if exists support_tickets_insert on public.support_tickets;
create policy support_tickets_insert on public.support_tickets
  for insert with check (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'agent')
  );

drop policy if exists support_tickets_update on public.support_tickets;
create policy support_tickets_update on public.support_tickets
  for update
  using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'agent')
  )
  with check (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'agent')
  );

drop policy if exists support_tickets_delete on public.support_tickets;
create policy support_tickets_delete on public.support_tickets
  for delete using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

revoke all on table public.support_tickets from anon;
grant select, insert, update, delete on table public.support_tickets to authenticated;
grant all on table public.support_tickets to service_role;

drop trigger if exists trg_support_tickets_set_updated_at on public.support_tickets;
create trigger trg_support_tickets_set_updated_at
  before update on public.support_tickets
  for each row execute function public.fn_set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. support_ticket_messages
-- ---------------------------------------------------------------------------
create table if not exists public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  direction text not null,
  sender_type text not null,
  sender_name text,
  sender_email text,
  author_user_id uuid references auth.users(id) on delete set null,
  subject text,
  body_text text not null default '',
  body_html text,
  email_message_id text,
  in_reply_to text,
  references_header text,
  resend_email_id text,
  delivery_status text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  constraint support_ticket_messages_direction_check check (
    direction in ('inbound', 'outbound', 'internal_note')
  ),
  constraint support_ticket_messages_sender_type_check check (
    sender_type in ('customer', 'agent', 'system')
  ),
  constraint support_ticket_messages_metadata_object check (jsonb_typeof(metadata) = 'object')
);

create index if not exists idx_support_ticket_messages_ticket_created
  on public.support_ticket_messages (ticket_id, created_at asc);

create unique index if not exists uidx_support_ticket_messages_org_email_message_id
  on public.support_ticket_messages (organization_id, email_message_id)
  where email_message_id is not null;

alter table public.support_ticket_messages enable row level security;

drop policy if exists support_ticket_messages_select on public.support_ticket_messages;
create policy support_ticket_messages_select on public.support_ticket_messages
  for select using (organization_id in (select public.fn_user_org_ids()));

drop policy if exists support_ticket_messages_insert on public.support_ticket_messages;
create policy support_ticket_messages_insert on public.support_ticket_messages
  for insert with check (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'agent')
  );

drop policy if exists support_ticket_messages_delete on public.support_ticket_messages;
create policy support_ticket_messages_delete on public.support_ticket_messages
  for delete using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

revoke all on table public.support_ticket_messages from anon;
grant select, insert, delete on table public.support_ticket_messages to authenticated;
grant all on table public.support_ticket_messages to service_role;
