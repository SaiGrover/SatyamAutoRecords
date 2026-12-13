-- =============================================================================
-- 0002 Tables
-- All money is NUMERIC(14,2). No table stores an editable balance: balances are
-- always derived from transactions, payments and allocations (see 0003 views).
-- =============================================================================

-- ------------------------------- clients ------------------------------------
create table public.clients (
  id                       uuid primary key default gen_random_uuid(),
  business_id              uuid not null references public.businesses (id) on delete restrict,
  business_name            text not null,
  normalized_business_name text not null
    generated always as (public.normalize_business_name(business_name)) stored,
  contact_person           text,
  phone                    text,
  alternate_phone          text,
  whatsapp_number          text,
  gstin                    text,
  address                  text,
  city                     text,
  state                    text,
  pincode                  text,
  notes                    text,
  is_active                boolean not null default true,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint clients_name_not_blank check (normalized_business_name <> ''),
  constraint clients_id_business_key unique (id, business_id)
);

-- An exact normalized duplicate can never exist inside one business.
create unique index clients_business_normalized_key
  on public.clients (business_id, normalized_business_name);
create index clients_normalized_trgm_idx
  on public.clients using gin (normalized_business_name extensions.gin_trgm_ops);
create index clients_business_name_idx on public.clients (business_id, business_name);

create trigger clients_set_updated_at before update on public.clients
  for each row execute function private.set_updated_at();

-- ----------------------------- transactions ---------------------------------
create table public.transactions (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses (id) on delete restrict,
  client_id        uuid not null,
  invoice_number   text not null,
  transaction_date date not null,
  due_date         date,
  description      text,
  total_amount     numeric(14,2) not null,
  notes            text,
  idempotency_key  uuid not null,
  created_by       uuid,
  voided_at        timestamptz,
  void_reason      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint transactions_client_fk foreign key (client_id, business_id)
    references public.clients (id, business_id) on delete restrict,
  constraint transactions_total_positive check (total_amount > 0),
  constraint transactions_invoice_not_blank check (btrim(invoice_number) <> ''),
  constraint transactions_due_after_date check (due_date is null or due_date >= transaction_date),
  constraint transactions_id_business_key unique (id, business_id),
  constraint transactions_idempotency_key unique (business_id, idempotency_key)
);

-- Invoice numbers are unique per business (case/space-insensitive). A voided
-- invoice releases its number.
create unique index transactions_invoice_number_key
  on public.transactions (business_id, lower(btrim(invoice_number)))
  where voided_at is null;
create index transactions_client_idx on public.transactions (client_id, transaction_date desc);
create index transactions_business_date_idx on public.transactions (business_id, transaction_date desc, created_at desc);
create index transactions_due_date_idx on public.transactions (business_id, due_date) where voided_at is null;

create trigger transactions_set_updated_at before update on public.transactions
  for each row execute function private.set_updated_at();

-- --------------------------- transaction_items ------------------------------
create table public.transaction_items (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null,
  transaction_id   uuid not null,
  position         integer not null default 1,
  item_description text not null,
  quantity         numeric(12,3) not null,
  unit_price       numeric(14,2) not null,
  line_total       numeric(14,2) not null,
  constraint transaction_items_transaction_fk foreign key (transaction_id, business_id)
    references public.transactions (id, business_id) on delete restrict,
  constraint transaction_items_desc_not_blank check (btrim(item_description) <> ''),
  constraint transaction_items_quantity_positive check (quantity > 0),
  constraint transaction_items_price_non_negative check (unit_price >= 0),
  constraint transaction_items_line_total_matches check (line_total = round(quantity * unit_price, 2))
);
create index transaction_items_transaction_idx on public.transaction_items (transaction_id, position);

-- ----------------------------- opening_balances -----------------------------
-- Dues that existed before the business started using this software. Stored
-- as their own auditable ledger entry (one per client) and paid down through
-- payment allocations exactly like an invoice.
create table public.opening_balances (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null,
  client_id      uuid not null,
  amount         numeric(14,2) not null,
  effective_date date not null,
  notes          text,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  constraint opening_balances_client_fk foreign key (client_id, business_id)
    references public.clients (id, business_id) on delete restrict,
  constraint opening_balances_amount_positive check (amount > 0),
  constraint opening_balances_one_per_client unique (client_id),
  constraint opening_balances_id_business_key unique (id, business_id)
);

-- -------------------------------- payments ----------------------------------
-- A payment is one receipt of money from a client. How it is applied to
-- invoices lives in payment_allocations, so a receipt is never counted twice.
create table public.payments (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses (id) on delete restrict,
  client_id        uuid not null,
  payment_date     date not null,
  amount           numeric(14,2) not null,
  payment_method   text not null,
  reference_number text,
  notes            text,
  idempotency_key  uuid not null,
  created_by       uuid,
  voided_at        timestamptz,
  void_reason      text,
  created_at       timestamptz not null default now(),
  constraint payments_client_fk foreign key (client_id, business_id)
    references public.clients (id, business_id) on delete restrict,
  constraint payments_amount_positive check (amount > 0),
  constraint payments_method_valid check (payment_method in ('cash', 'upi', 'bank_transfer', 'cheque', 'other')),
  constraint payments_id_business_key unique (id, business_id),
  constraint payments_idempotency_key unique (business_id, idempotency_key)
);
create index payments_client_idx on public.payments (client_id, payment_date desc);
create index payments_business_date_idx on public.payments (business_id, payment_date desc, created_at desc);

-- ---------------------------- payment_allocations ---------------------------
create table public.payment_allocations (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null,
  payment_id         uuid not null,
  transaction_id     uuid,
  opening_balance_id uuid,
  allocated_amount   numeric(14,2) not null,
  created_at         timestamptz not null default now(),
  constraint payment_allocations_payment_fk foreign key (payment_id, business_id)
    references public.payments (id, business_id) on delete restrict,
  constraint payment_allocations_transaction_fk foreign key (transaction_id, business_id)
    references public.transactions (id, business_id) on delete restrict,
  constraint payment_allocations_opening_fk foreign key (opening_balance_id, business_id)
    references public.opening_balances (id, business_id) on delete restrict,
  constraint payment_allocations_amount_positive check (allocated_amount > 0),
  constraint payment_allocations_one_target check (num_nonnulls(transaction_id, opening_balance_id) = 1),
  constraint payment_allocations_payment_transaction_key unique (payment_id, transaction_id),
  constraint payment_allocations_payment_opening_key unique (payment_id, opening_balance_id)
);
create index payment_allocations_transaction_idx on public.payment_allocations (transaction_id);
create index payment_allocations_opening_idx on public.payment_allocations (opening_balance_id);
create index payment_allocations_payment_idx on public.payment_allocations (payment_id);

-- ------------------------------ company_settings ----------------------------
create table public.company_settings (
  id                     uuid primary key default gen_random_uuid(),
  business_id            uuid not null unique references public.businesses (id) on delete restrict,
  company_name           text not null default 'Satyam Auto Store',
  logo_url               text,          -- storage path inside the company-assets bucket
  address                text default E'141/1, Ganda Nala Bazar, Kashmere Gate\nDelhi-110006',
  state_name             text default 'Delhi',
  state_code             text default '07',
  phone                  text,
  email                  text,
  gstin                  text default '07ATFPG6805K1ZL',
  website                text,
  letterhead_header      text,          -- tagline printed under the company name
  footer_text            text,
  authorized_signatory   text,
  invoice_prefix         text not null default 'INV-',
  default_payment_method text not null default 'cash',
  updated_at             timestamptz not null default now(),
  constraint company_settings_method_valid
    check (default_payment_method in ('cash', 'upi', 'bank_transfer', 'cheque', 'other')),
  constraint company_settings_name_not_blank check (btrim(company_name) <> '')
);
create trigger company_settings_set_updated_at before update on public.company_settings
  for each row execute function private.set_updated_at();

-- --------------------------------- audit_logs -------------------------------
create table public.audit_logs (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null,
  user_id       uuid,
  entity_type   text not null,
  entity_id     uuid not null,
  action        text not null,
  previous_data jsonb,
  new_data      jsonb,
  created_at    timestamptz not null default now()
);
create index audit_logs_business_created_idx on public.audit_logs (business_id, created_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);

-- -----------------------------------------------------------------------------
-- Provision a business + settings row whenever an Auth user is created, and
-- backfill for users that already exist in this project.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  insert into public.businesses (owner_id) values (new.id)
  on conflict (owner_id) do nothing
  returning id into v_business;
  if v_business is not null then
    insert into public.company_settings (business_id) values (v_business)
    on conflict (business_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

insert into public.businesses (owner_id)
select u.id from auth.users u
on conflict (owner_id) do nothing;

insert into public.company_settings (business_id)
select b.id from public.businesses b
on conflict (business_id) do nothing;
