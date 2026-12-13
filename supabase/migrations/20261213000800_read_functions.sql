-- =============================================================================
-- 0008 Read functions (SECURITY INVOKER: the caller's RLS applies) and the
--      final lock-down of EXECUTE privileges.
-- =============================================================================

-- Account summary for one client.
create or replace function public.get_client_financial_summary(p_client_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'client_id',             cb.id,
    'business_name',         cb.business_name,
    'opening_balance',       cb.opening_balance,
    'opening_balance_due',   coalesce((select obb.balance from public.opening_balance_balances obb where obb.client_id = cb.id), 0),
    'total_orders',          cb.total_orders,
    'total_purchases',       cb.total_purchases,
    'total_paid',            cb.total_paid,
    'outstanding',           cb.outstanding,
    'overdue_amount',        cb.overdue_amount,
    'last_transaction_date', cb.last_transaction_date,
    'last_payment_date',     cb.last_payment_date,
    'status',                cb.status,
    'paid_invoices',    (select count(*) from public.transaction_balances tb where tb.client_id = cb.id and tb.status = 'paid'),
    'partial_invoices', (select count(*) from public.transaction_balances tb where tb.client_id = cb.id and tb.status = 'partial'),
    'unpaid_invoices',  (select count(*) from public.transaction_balances tb where tb.client_id = cb.id and tb.status = 'unpaid'),
    'overdue_invoices', (select count(*) from public.transaction_balances tb where tb.client_id = cb.id and tb.is_overdue)
  )
  from public.client_balances cb
  where cb.id = p_client_id;
$$;

-- Clients that still owe money, with the age of their oldest pending invoice.
create or replace function public.get_outstanding_report(p_only_overdue boolean default false)
returns table (
  client_id                   uuid,
  client_name                 text,
  phone                       text,
  opening_balance             numeric,
  total_purchases             numeric,
  total_payments              numeric,
  outstanding                 numeric,
  overdue_amount              numeric,
  oldest_pending_invoice      text,
  oldest_pending_invoice_date date,
  last_payment_date           date,
  days_overdue                integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    cb.id,
    cb.business_name,
    cb.phone,
    cb.opening_balance,
    cb.total_purchases,
    cb.total_paid,
    cb.outstanding,
    cb.overdue_amount,
    oldest.invoice_number,
    oldest.transaction_date,
    cb.last_payment_date,
    cb.days_overdue
  from public.client_balances cb
  left join lateral (
    select tb.invoice_number, tb.transaction_date
    from public.transaction_balances tb
    where tb.client_id = cb.id and tb.balance > 0
    order by tb.transaction_date, tb.created_at
    limit 1
  ) oldest on true
  where cb.outstanding > 0
    and (not coalesce(p_only_overdue, false) or cb.overdue_amount > 0)
  order by cb.outstanding desc, cb.business_name;
$$;

-- Next free invoice number: <prefix><highest existing number + 1>.
create or replace function public.suggest_invoice_number()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  with s as (
    select coalesce((select cs.invoice_prefix from public.company_settings cs limit 1), 'INV-') as prefix
  ),
  n as (
    select coalesce(max((substring(t.invoice_number from '(\d{1,12})$'))::bigint), 0) as last_number
    from public.transactions t, s
    where t.voided_at is null
      and lower(t.invoice_number) like lower(s.prefix) || '%'
      and t.invoice_number ~ '\d$'
  )
  select s.prefix || lpad((n.last_number + 1)::text, 4, '0') from s, n;
$$;

-- -----------------------------------------------------------------------------
-- EXECUTE privileges: nothing for anon/public; signed-in users get exactly the
-- functions the application calls.
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema public  from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

grant execute on function
  public.normalize_business_name(text),
  public.search_similar_clients(text, integer),
  public.create_client(jsonb, numeric, date, boolean),
  public.set_opening_balance(uuid, numeric, date, text),
  public.create_transaction_with_initial_payment(uuid, text, date, date, text, text, jsonb, numeric, text, text, uuid),
  public.allocate_payment_to_invoices(uuid, numeric, date, text, text, text, jsonb, uuid),
  public.record_payment(uuid, numeric, date, text, text, text, uuid),
  public.void_payment(uuid, text),
  public.void_transaction(uuid, text),
  public.update_transaction_details(uuid, date, text, text),
  public.get_client_financial_summary(uuid),
  public.get_outstanding_report(boolean),
  public.suggest_invoice_number()
to authenticated;

-- Helpers needed by RLS policies, views and invoker functions.
grant execute on function
  private.current_business_id(),
  private.today(),
  private.lev_ratio(text, text),
  private.sort_tokens(text),
  private.name_match_score(text, text),
  private.match_type(boolean, numeric, numeric, boolean)
to authenticated;
