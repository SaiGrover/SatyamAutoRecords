-- =============================================================================
-- 0003 Views: every balance in the app is derived here, never stored.
-- security_invoker = true so the caller's RLS applies to the underlying tables.
-- =============================================================================

-- One row per invoice with paid amount, balance and status.
create or replace view public.transaction_balances
with (security_invoker = true) as
select
  t.id,
  t.business_id,
  t.client_id,
  c.business_name                                   as client_name,
  t.invoice_number,
  t.transaction_date,
  t.due_date,
  t.description,
  t.notes,
  t.total_amount,
  (case when t.voided_at is null then coalesce(a.paid, 0) else 0 end)::numeric(14,2) as paid_amount,
  (case when t.voided_at is null then t.total_amount - coalesce(a.paid, 0) else 0 end)::numeric(14,2) as balance,
  case
    when t.voided_at is not null             then 'void'
    when coalesce(a.paid, 0) >= t.total_amount then 'paid'
    when coalesce(a.paid, 0) > 0             then 'partial'
    else 'unpaid'
  end                                               as status,
  (t.voided_at is null
     and t.total_amount - coalesce(a.paid, 0) > 0
     and t.due_date is not null
     and t.due_date < private.today())              as is_overdue,
  case
    when t.voided_at is null
     and t.total_amount - coalesce(a.paid, 0) > 0
     and t.due_date is not null
     and t.due_date < private.today()
    then private.today() - t.due_date
    else 0
  end                                               as days_overdue,
  t.voided_at,
  t.void_reason,
  t.created_at,
  t.updated_at
from public.transactions t
join public.clients c on c.id = t.client_id
left join lateral (
  select sum(pa.allocated_amount) as paid
  from public.payment_allocations pa
  join public.payments p on p.id = pa.payment_id
  where pa.transaction_id = t.id
    and p.voided_at is null
) a on true;

-- Opening balances with how much of each has been paid off.
create or replace view public.opening_balance_balances
with (security_invoker = true) as
select
  ob.id,
  ob.business_id,
  ob.client_id,
  ob.amount,
  ob.effective_date,
  ob.notes,
  ob.created_at,
  coalesce(a.paid, 0)::numeric(14,2)             as paid_amount,
  (ob.amount - coalesce(a.paid, 0))::numeric(14,2) as balance
from public.opening_balances ob
left join lateral (
  select sum(pa.allocated_amount) as paid
  from public.payment_allocations pa
  join public.payments p on p.id = pa.payment_id
  where pa.opening_balance_id = ob.id
    and p.voided_at is null
) a on true;

-- One row per client with all account totals.
create or replace view public.client_balances
with (security_invoker = true) as
select
  c.id,
  c.business_id,
  c.business_name,
  c.normalized_business_name,
  c.contact_person,
  c.phone,
  c.whatsapp_number,
  c.city,
  c.is_active,
  c.created_at,
  coalesce(ob.amount, 0)::numeric(14,2)               as opening_balance,
  coalesce(tx.total_orders, 0)::integer                as total_orders,
  coalesce(tx.total_purchases, 0)::numeric(14,2)       as total_purchases,
  coalesce(py.total_paid, 0)::numeric(14,2)            as total_paid,
  (coalesce(ob.amount, 0) + coalesce(tx.total_purchases, 0) - coalesce(py.total_paid, 0))::numeric(14,2)
                                                       as outstanding,
  coalesce(tx.overdue_amount, 0)::numeric(14,2)        as overdue_amount,
  tx.last_transaction_date,
  py.last_payment_date,
  tx.oldest_pending_date,
  tx.oldest_overdue_due_date,
  case when tx.oldest_overdue_due_date is not null
       then private.today() - tx.oldest_overdue_due_date else 0 end as days_overdue,
  greatest(tx.last_transaction_date, py.last_payment_date, ob.effective_date) as last_activity_date,
  case
    when coalesce(ob.amount, 0) + coalesce(tx.total_purchases, 0) - coalesce(py.total_paid, 0) <= 0 then 'paid'
    when coalesce(tx.overdue_amount, 0) > 0 then 'overdue'
    else 'outstanding'
  end                                                  as status
from public.clients c
left join public.opening_balances ob on ob.client_id = c.id
left join lateral (
  select
    count(*)                                              as total_orders,
    sum(tb.total_amount)                                  as total_purchases,
    sum(tb.balance) filter (where tb.is_overdue)          as overdue_amount,
    max(tb.transaction_date)                              as last_transaction_date,
    min(tb.transaction_date) filter (where tb.balance > 0) as oldest_pending_date,
    min(tb.due_date) filter (where tb.is_overdue)         as oldest_overdue_due_date
  from public.transaction_balances tb
  where tb.client_id = c.id
    and tb.voided_at is null
) tx on true
left join lateral (
  select sum(p.amount) as total_paid, max(p.payment_date) as last_payment_date
  from public.payments p
  where p.client_id = c.id
    and p.voided_at is null
) py on true;

-- Payment receipts with the client name and a readable allocation summary.
create or replace view public.payment_details
with (security_invoker = true) as
select
  p.id,
  p.business_id,
  p.client_id,
  c.business_name as client_name,
  p.payment_date,
  p.amount,
  p.payment_method,
  p.reference_number,
  p.notes,
  p.voided_at,
  p.void_reason,
  p.created_at,
  coalesce(al.allocation_count, 0)::integer as allocation_count,
  al.allocated_to
from public.payments p
join public.clients c on c.id = p.client_id
left join lateral (
  select
    count(*) as allocation_count,
    string_agg(coalesce(t.invoice_number, 'Opening balance'), ', ' order by t.transaction_date nulls first, t.invoice_number) as allocated_to
  from public.payment_allocations pa
  left join public.transactions t on t.id = pa.transaction_id
  where pa.payment_id = p.id
) al on true;

-- Allocation lines with invoice context (receipt view / invoice payment history).
create or replace view public.payment_allocation_details
with (security_invoker = true) as
select
  pa.id,
  pa.business_id,
  pa.payment_id,
  pa.transaction_id,
  pa.opening_balance_id,
  pa.allocated_amount,
  p.client_id,
  p.payment_date,
  p.payment_method,
  p.reference_number,
  p.amount        as payment_amount,
  p.voided_at     as payment_voided_at,
  t.invoice_number,
  t.transaction_date,
  t.total_amount  as invoice_total
from public.payment_allocations pa
join public.payments p on p.id = pa.payment_id
left join public.transactions t on t.id = pa.transaction_id;
