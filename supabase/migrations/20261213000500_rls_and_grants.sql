-- =============================================================================
-- 0005 Row Level Security and table privileges
-- Financial tables are READ-ONLY for the application role. All financial
-- writes go through the RPC functions in 0006/0007.
-- =============================================================================

alter table public.businesses          enable row level security;
alter table public.clients             enable row level security;
alter table public.transactions        enable row level security;
alter table public.transaction_items   enable row level security;
alter table public.payments            enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.opening_balances    enable row level security;
alter table public.company_settings    enable row level security;
alter table public.audit_logs          enable row level security;

-- Start from zero: Supabase grants broad default privileges on new tables.
revoke all on all tables in schema public from anon, authenticated, public;

create policy businesses_select_own on public.businesses
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy clients_select_own on public.clients
  for select to authenticated
  using (business_id = (select private.current_business_id()));
create policy clients_update_own on public.clients
  for update to authenticated
  using (business_id = (select private.current_business_id()))
  with check (business_id = (select private.current_business_id()));

create policy transactions_select_own on public.transactions
  for select to authenticated
  using (business_id = (select private.current_business_id()));

create policy transaction_items_select_own on public.transaction_items
  for select to authenticated
  using (business_id = (select private.current_business_id()));

create policy payments_select_own on public.payments
  for select to authenticated
  using (business_id = (select private.current_business_id()));

create policy payment_allocations_select_own on public.payment_allocations
  for select to authenticated
  using (business_id = (select private.current_business_id()));

create policy opening_balances_select_own on public.opening_balances
  for select to authenticated
  using (business_id = (select private.current_business_id()));

create policy company_settings_select_own on public.company_settings
  for select to authenticated
  using (business_id = (select private.current_business_id()));
create policy company_settings_update_own on public.company_settings
  for update to authenticated
  using (business_id = (select private.current_business_id()))
  with check (business_id = (select private.current_business_id()));

create policy audit_logs_select_own on public.audit_logs
  for select to authenticated
  using (business_id = (select private.current_business_id()));

-- Read access (still filtered by the policies above).
grant select on
  public.businesses, public.clients, public.transactions, public.transaction_items,
  public.payments, public.payment_allocations, public.opening_balances,
  public.company_settings, public.audit_logs,
  public.transaction_balances, public.opening_balance_balances, public.client_balances,
  public.payment_details, public.payment_allocation_details
to authenticated;

-- Non-financial profile data may be edited directly; only these columns.
grant update (business_name, contact_person, phone, alternate_phone, whatsapp_number, gstin, address,
              city, state, pincode, notes, is_active)
  on public.clients to authenticated;

grant update (company_name, logo_url, address, state_name, state_code, phone, email, gstin, website,
              letterhead_header, footer_text, authorized_signatory, invoice_prefix,
              default_payment_method)
  on public.company_settings to authenticated;
