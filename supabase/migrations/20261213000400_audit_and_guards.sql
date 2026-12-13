-- =============================================================================
-- 0004 Audit trail and immutability guards
-- =============================================================================

-- Generic row-level audit trigger. Runs as definer so that the audit table can
-- stay read-only for the application role.
create or replace function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old    jsonb;
  v_new    jsonb;
  v_action text := lower(tg_op);
begin
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;

  if tg_op = 'UPDATE' then
    if (v_old - 'updated_at') = (v_new - 'updated_at') then
      return new;                       -- nothing actually changed
    end if;
    if v_old ? 'voided_at' and v_old ->> 'voided_at' is null and v_new ->> 'voided_at' is not null then
      v_action := 'void';
    end if;
  end if;

  insert into public.audit_logs (business_id, user_id, entity_type, entity_id, action, previous_data, new_data)
  values (
    coalesce(v_new ->> 'business_id', v_old ->> 'business_id')::uuid,
    (select auth.uid()),
    tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id')::uuid,
    v_action,
    v_old,
    v_new
  );
  return coalesce(new, old);
end;
$$;

create trigger clients_audit after insert or update or delete on public.clients
  for each row execute function private.audit_row();
create trigger transactions_audit after insert or update or delete on public.transactions
  for each row execute function private.audit_row();
create trigger transaction_items_audit after insert or update or delete on public.transaction_items
  for each row execute function private.audit_row();
create trigger payments_audit after insert or update or delete on public.payments
  for each row execute function private.audit_row();
create trigger payment_allocations_audit after insert or update or delete on public.payment_allocations
  for each row execute function private.audit_row();
create trigger opening_balances_audit after insert or update or delete on public.opening_balances
  for each row execute function private.audit_row();
create trigger company_settings_audit after insert or update or delete on public.company_settings
  for each row execute function private.audit_row();

-- -----------------------------------------------------------------------------
-- Financial rows are append-only. Mistakes are corrected by voiding (which
-- keeps the original row and its audit history), never by editing amounts or
-- deleting. These guards hold even for SECURITY DEFINER code.
-- -----------------------------------------------------------------------------
create or replace function private.forbid_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501',
    message = format('Rows in %I cannot be deleted. Void the record instead.', tg_table_name),
    detail = 'DELETE_FORBIDDEN';
end;
$$;

create or replace function private.forbid_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501',
    message = format('Rows in %I cannot be modified.', tg_table_name),
    detail = 'UPDATE_FORBIDDEN';
end;
$$;

create or replace function private.guard_transaction_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.total_amount   is distinct from old.total_amount
  or new.client_id      is distinct from old.client_id
  or new.business_id    is distinct from old.business_id
  or new.invoice_number is distinct from old.invoice_number
  or new.transaction_date is distinct from old.transaction_date
  or new.idempotency_key is distinct from old.idempotency_key then
    raise exception using errcode = '42501',
      message = 'The amount, client, invoice number and date of a saved invoice cannot be changed. Void it and create a new one.',
      detail = 'IMMUTABLE_FIELD';
  end if;
  if old.voided_at is not null and new.voided_at is distinct from old.voided_at then
    raise exception using errcode = '42501', message = 'A voided invoice cannot be restored.', detail = 'IMMUTABLE_FIELD';
  end if;
  return new;
end;
$$;

create or replace function private.guard_payment_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'voided_at' - 'void_reason') is distinct from (to_jsonb(old) - 'voided_at' - 'void_reason') then
    raise exception using errcode = '42501',
      message = 'A saved payment cannot be edited. Void it and record a new one.',
      detail = 'IMMUTABLE_FIELD';
  end if;
  if old.voided_at is not null then
    raise exception using errcode = '42501', message = 'A voided payment cannot be restored.', detail = 'IMMUTABLE_FIELD';
  end if;
  return new;
end;
$$;

create trigger transactions_guard_update before update on public.transactions
  for each row execute function private.guard_transaction_update();
create trigger payments_guard_update before update on public.payments
  for each row execute function private.guard_payment_update();

create trigger transaction_items_no_update before update on public.transaction_items
  for each row execute function private.forbid_update();
create trigger payment_allocations_no_update before update on public.payment_allocations
  for each row execute function private.forbid_update();
create trigger opening_balances_no_update before update on public.opening_balances
  for each row execute function private.forbid_update();
create trigger audit_logs_no_update before update on public.audit_logs
  for each row execute function private.forbid_update();

create trigger transactions_no_delete before delete on public.transactions
  for each row execute function private.forbid_delete();
create trigger transaction_items_no_delete before delete on public.transaction_items
  for each row execute function private.forbid_delete();
create trigger payments_no_delete before delete on public.payments
  for each row execute function private.forbid_delete();
create trigger payment_allocations_no_delete before delete on public.payment_allocations
  for each row execute function private.forbid_delete();
create trigger opening_balances_no_delete before delete on public.opening_balances
  for each row execute function private.forbid_delete();
create trigger audit_logs_no_delete before delete on public.audit_logs
  for each row execute function private.forbid_delete();

-- -----------------------------------------------------------------------------
-- Last line of defence against over-allocation, checked at COMMIT regardless
-- of which code path wrote the rows:
--   * allocations of a payment must add up to exactly the payment amount
--   * active allocations against an invoice / opening balance can never exceed it
-- -----------------------------------------------------------------------------
create or replace function private.check_allocation_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_amount numeric;
  v_allocated      numeric;
  v_limit          numeric;
begin
  select p.amount into v_payment_amount from public.payments p where p.id = new.payment_id;
  select coalesce(sum(pa.allocated_amount), 0) into v_allocated
  from public.payment_allocations pa where pa.payment_id = new.payment_id;
  if v_allocated <> v_payment_amount then
    raise exception using errcode = '23514',
      message = format('Payment allocations (%s) must equal the payment amount (%s).', v_allocated, v_payment_amount),
      detail = 'ALLOCATION_MISMATCH';
  end if;

  if new.transaction_id is not null then
    select t.total_amount into v_limit from public.transactions t where t.id = new.transaction_id;
    select coalesce(sum(pa.allocated_amount), 0) into v_allocated
    from public.payment_allocations pa
    join public.payments p on p.id = pa.payment_id
    where pa.transaction_id = new.transaction_id and p.voided_at is null;
  else
    select ob.amount into v_limit from public.opening_balances ob where ob.id = new.opening_balance_id;
    select coalesce(sum(pa.allocated_amount), 0) into v_allocated
    from public.payment_allocations pa
    join public.payments p on p.id = pa.payment_id
    where pa.opening_balance_id = new.opening_balance_id and p.voided_at is null;
  end if;

  if v_allocated > v_limit then
    raise exception using errcode = '23514',
      message = format('Payments (%s) would exceed the amount due (%s).', v_allocated, v_limit),
      detail = 'OVERPAYMENT';
  end if;
  return null;
end;
$$;

create constraint trigger payment_allocations_check_totals
  after insert on public.payment_allocations
  deferrable initially deferred
  for each row execute function private.check_allocation_totals();
