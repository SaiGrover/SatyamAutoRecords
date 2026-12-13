-- =============================================================================
-- The app no longer shows invoice numbers. Transactions still carry an
-- automatically assigned internal reference (transactions.invoice_number), but
-- people identify a transaction by its date and amount.
--
-- payment_details.allocated_to therefore lists the dates of the transactions a
-- payment was applied to ("Previous balance, 05-10-2026, 20-11-2026") instead
-- of their internal reference numbers. Columns are unchanged.
-- =============================================================================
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
    string_agg(
      coalesce(to_char(t.transaction_date, 'DD-MM-YYYY'), 'Previous balance'), ', '
      order by t.transaction_date nulls first, t.created_at
    ) as allocated_to
  from public.payment_allocations pa
  left join public.transactions t on t.id = pa.transaction_id
  where pa.payment_id = p.id
) al on true;
