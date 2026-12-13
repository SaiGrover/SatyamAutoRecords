-- =============================================================================
-- 0007 Financial write functions
-- All are SECURITY DEFINER (the application role has no write privilege on the
-- financial tables), with an empty search_path and explicit auth + ownership
-- checks. Each call runs in a single database transaction: any error rolls
-- back everything.
--
-- Concurrency: every function first locks the client row (FOR UPDATE). All
-- money movements for one client are therefore serialized, which makes the
-- balance checks race-free and rules out deadlocks between payments.
--
-- Idempotency: callers pass a UUID generated once per form submission. A
-- repeated call with the same key returns the original result instead of
-- writing twice (unique (business_id, idempotency_key) backs this up).
-- =============================================================================

create or replace function private.apply_payment(
  p_business        uuid,
  p_client_id       uuid,
  p_amount          numeric,
  p_payment_date    date,
  p_payment_method  text,
  p_reference       text,
  p_notes           text,
  p_allocations     jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_payment_id uuid;
  v_existing   record;
  v_alloc      record;
  v_count      integer;
  v_expected   integer;
  v_sum        numeric;
  v_balance    numeric;
  v_label      text;
begin
  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'Missing idempotency key.', detail = 'VALIDATION';
  end if;

  -- 1. Lock the client: serializes every payment for this client.
  perform 1 from public.clients c
  where c.id = p_client_id and c.business_id = p_business for update;
  if not found then
    raise exception using errcode = '42501', message = 'Client not found.', detail = 'NOT_FOUND';
  end if;

  -- 2. Duplicate submission? Return the original receipt.
  select p.id into v_existing
  from public.payments p
  where p.business_id = p_business and p.idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('payment_id', v_existing.id, 'duplicate', true);
  end if;

  -- 3. Validate the receipt itself.
  if p_amount is null or p_amount <= 0 then
    raise exception using errcode = '22023', message = 'Payment amount must be greater than zero.', detail = 'VALIDATION';
  end if;
  if p_amount <> round(p_amount, 2) then
    raise exception using errcode = '22023', message = 'Payment amount can have at most 2 decimal places.', detail = 'VALIDATION';
  end if;
  if p_payment_date is null then
    raise exception using errcode = '22023', message = 'Payment date is required.', detail = 'VALIDATION';
  end if;
  if p_payment_date > private.today() then
    raise exception using errcode = '22023', message = 'Payment date cannot be in the future.', detail = 'VALIDATION';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'upi', 'bank_transfer', 'cheque', 'other') then
    raise exception using errcode = '22023', message = 'Choose a valid payment method.', detail = 'VALIDATION';
  end if;

  -- 4. Validate the allocation list.
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' or jsonb_array_length(p_allocations) = 0 then
    raise exception using errcode = '22023', message = 'A payment must be applied to at least one invoice.', detail = 'VALIDATION';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
    where num_nonnulls(a.transaction_id, a.opening_balance_id) <> 1
  ) then
    raise exception using errcode = '22023', message = 'Each allocation must point to exactly one invoice.', detail = 'VALIDATION';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
    where a.amount is null or a.amount <= 0 or a.amount <> round(a.amount, 2)
  ) then
    raise exception using errcode = '22023', message = 'Each allocated amount must be greater than zero with at most 2 decimal places.', detail = 'VALIDATION';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
    group by a.transaction_id, a.opening_balance_id
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'The same invoice appears more than once in this payment.', detail = 'VALIDATION';
  end if;

  select coalesce(sum(a.amount), 0) into v_sum
  from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric);
  if v_sum <> p_amount then
    raise exception using errcode = '22023',
      message = format('Allocated amounts (₹%s) must add up to the payment amount (₹%s).', v_sum, p_amount),
      detail = 'ALLOCATION_MISMATCH';
  end if;

  -- 5. Lock the invoices (stable order) and make sure they belong to this client.
  select count(*) into v_expected
  from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
  where a.transaction_id is not null;

  select count(*) into v_count from (
    select t.id
    from public.transactions t
    where t.id in (
        select a.transaction_id
        from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
        where a.transaction_id is not null)
      and t.business_id = p_business
      and t.client_id = p_client_id
      and t.voided_at is null
    order by t.id
    for update
  ) locked;
  if v_count <> v_expected then
    raise exception using errcode = '42501',
      message = 'One or more invoices do not belong to this client or have been voided.', detail = 'NOT_FOUND';
  end if;

  select count(*) into v_expected
  from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
  where a.opening_balance_id is not null;

  select count(*) into v_count from (
    select ob.id
    from public.opening_balances ob
    where ob.id in (
        select a.opening_balance_id
        from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
        where a.opening_balance_id is not null)
      and ob.business_id = p_business
      and ob.client_id = p_client_id
    for update
  ) locked;
  if v_count <> v_expected then
    raise exception using errcode = '42501',
      message = 'The opening balance does not belong to this client.', detail = 'NOT_FOUND';
  end if;

  -- 6. Overpayment check against the live balance of every target.
  for v_alloc in
    select a.transaction_id, a.opening_balance_id, a.amount
    from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric)
  loop
    if v_alloc.transaction_id is not null then
      select t.total_amount - coalesce((
               select sum(pa.allocated_amount)
               from public.payment_allocations pa
               join public.payments p on p.id = pa.payment_id
               where pa.transaction_id = t.id and p.voided_at is null), 0),
             'invoice ' || t.invoice_number
        into v_balance, v_label
      from public.transactions t where t.id = v_alloc.transaction_id;
    else
      select ob.amount - coalesce((
               select sum(pa.allocated_amount)
               from public.payment_allocations pa
               join public.payments p on p.id = pa.payment_id
               where pa.opening_balance_id = ob.id and p.voided_at is null), 0),
             'the opening balance'
        into v_balance, v_label
      from public.opening_balances ob where ob.id = v_alloc.opening_balance_id;
    end if;

    if v_alloc.amount > v_balance then
      raise exception using errcode = 'P0001',
        message = format('₹%s is more than the ₹%s still due on %s.', v_alloc.amount, v_balance, v_label),
        detail = 'OVERPAYMENT';
    end if;
  end loop;

  -- 7. Write the receipt and its allocations.
  insert into public.payments (
    business_id, client_id, payment_date, amount, payment_method,
    reference_number, notes, idempotency_key, created_by
  ) values (
    p_business, p_client_id, p_payment_date, p_amount, p_payment_method,
    nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''), p_idempotency_key, (select auth.uid())
  )
  returning id into v_payment_id;

  insert into public.payment_allocations (business_id, payment_id, transaction_id, opening_balance_id, allocated_amount)
  select p_business, v_payment_id, a.transaction_id, a.opening_balance_id, a.amount
  from jsonb_to_recordset(p_allocations) as a(transaction_id uuid, opening_balance_id uuid, amount numeric);

  return jsonb_build_object('payment_id', v_payment_id, 'duplicate', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- create_transaction_with_initial_payment()
-- p_items: [{ "item_description": text, "quantity": numeric, "unit_price": numeric }, ...]
-- The invoice total is ALWAYS computed here from the line items.
-- -----------------------------------------------------------------------------
create or replace function public.create_transaction_with_initial_payment(
  p_client_id         uuid,
  p_invoice_number    text,
  p_transaction_date  date,
  p_due_date          date,
  p_description       text,
  p_notes             text,
  p_items             jsonb,
  p_initial_payment   numeric,
  p_payment_method    text,
  p_payment_reference text,
  p_idempotency_key   uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business       uuid := private.require_business();
  v_invoice        text := btrim(coalesce(p_invoice_number, ''));
  v_initial        numeric := coalesce(p_initial_payment, 0);
  v_total          numeric;
  v_transaction_id uuid;
  v_existing       record;
  v_client         record;
  v_payment        jsonb;
  v_description    text;
begin
  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'Missing idempotency key.', detail = 'VALIDATION';
  end if;

  select c.id, c.is_active into v_client
  from public.clients c
  where c.id = p_client_id and c.business_id = v_business
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'Select a valid client first.', detail = 'NOT_FOUND';
  end if;

  -- Duplicate submission? Return the original invoice.
  select t.id into v_existing
  from public.transactions t
  where t.business_id = v_business and t.idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object(
      'transaction_id', v_existing.id,
      'payment_id', (select p.id from public.payments p
                     where p.business_id = v_business and p.idempotency_key = p_idempotency_key),
      'duplicate', true);
  end if;

  if not v_client.is_active then
    raise exception using errcode = '22023', message = 'This client is inactive. Reactivate the client before adding a transaction.', detail = 'VALIDATION';
  end if;
  if v_invoice = '' then
    raise exception using errcode = '22023', message = 'Invoice number is required.', detail = 'VALIDATION';
  end if;
  if p_transaction_date is null then
    raise exception using errcode = '22023', message = 'Transaction date is required.', detail = 'VALIDATION';
  end if;
  if p_transaction_date > private.today() then
    raise exception using errcode = '22023', message = 'Transaction date cannot be in the future.', detail = 'VALIDATION';
  end if;
  if p_due_date is not null and p_due_date < p_transaction_date then
    raise exception using errcode = '22023', message = 'Due date cannot be before the transaction date.', detail = 'VALIDATION';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception using errcode = '22023', message = 'Add at least one item.', detail = 'VALIDATION';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_items) as i(item_description text, quantity numeric, unit_price numeric)
    where btrim(coalesce(i.item_description, '')) = ''
       or i.quantity is null or i.quantity <= 0
       or i.unit_price is null or i.unit_price < 0
       or i.unit_price <> round(i.unit_price, 2)
       or i.quantity <> round(i.quantity, 3)
  ) then
    raise exception using errcode = '22023',
      message = 'Every item needs a description, a quantity above zero and a non-negative price.', detail = 'VALIDATION';
  end if;

  select sum(round(i.quantity * i.unit_price, 2)) into v_total
  from jsonb_to_recordset(p_items) as i(item_description text, quantity numeric, unit_price numeric);

  if v_total is null or v_total <= 0 then
    raise exception using errcode = '22023', message = 'The order total must be greater than zero.', detail = 'VALIDATION';
  end if;
  if v_total > 999999999999.99 then
    raise exception using errcode = '22023', message = 'The order total is too large.', detail = 'VALIDATION';
  end if;
  if v_initial < 0 or v_initial <> round(v_initial, 2) then
    raise exception using errcode = '22023', message = 'Initial payment must be zero or more, with at most 2 decimal places.', detail = 'VALIDATION';
  end if;
  if v_initial > v_total then
    raise exception using errcode = 'P0001',
      message = format('Initial payment (₹%s) cannot be more than the order total (₹%s).', v_initial, v_total),
      detail = 'OVERPAYMENT';
  end if;

  if exists (
    select 1 from public.transactions t
    where t.business_id = v_business
      and lower(btrim(t.invoice_number)) = lower(v_invoice)
      and t.voided_at is null
  ) then
    raise exception using errcode = '23505',
      message = format('Invoice number "%s" is already in use.', v_invoice), detail = 'DUPLICATE_INVOICE';
  end if;

  -- Description defaults to a summary of the items.
  v_description := nullif(btrim(coalesce(p_description, '')), '');
  if v_description is null then
    select string_agg(btrim(e.item ->> 'item_description'), ', ' order by e.ord) into v_description
    from jsonb_array_elements(p_items) with ordinality as e(item, ord);
  end if;

  begin
    insert into public.transactions (
      business_id, client_id, invoice_number, transaction_date, due_date,
      description, total_amount, notes, idempotency_key, created_by
    ) values (
      v_business, p_client_id, v_invoice, p_transaction_date, p_due_date,
      v_description, v_total, nullif(btrim(p_notes), ''), p_idempotency_key, (select auth.uid())
    )
    returning id into v_transaction_id;
  exception when unique_violation then
    -- A concurrent request for another client took the same invoice number.
    raise exception using errcode = '23505',
      message = format('Invoice number "%s" is already in use.', v_invoice), detail = 'DUPLICATE_INVOICE';
  end;

  insert into public.transaction_items (business_id, transaction_id, position, item_description, quantity, unit_price, line_total)
  select v_business, v_transaction_id, e.ord::integer, btrim(i.item_description), i.quantity, i.unit_price,
         round(i.quantity * i.unit_price, 2)
  from jsonb_array_elements(p_items) with ordinality as e(item, ord)
  cross join lateral jsonb_to_record(e.item) as i(item_description text, quantity numeric, unit_price numeric);

  if v_initial > 0 then
    v_payment := private.apply_payment(
      v_business, p_client_id, v_initial, p_transaction_date, p_payment_method,
      p_payment_reference, 'Initial payment with invoice ' || v_invoice,
      jsonb_build_array(jsonb_build_object('transaction_id', v_transaction_id, 'amount', v_initial)),
      p_idempotency_key);
  end if;

  return jsonb_build_object(
    'transaction_id', v_transaction_id,
    'payment_id', v_payment ->> 'payment_id',
    'total_amount', v_total,
    'duplicate', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- allocate_payment_to_invoices(): one receipt applied to one or more invoices
-- (and/or the client's opening balance).
-- p_allocations: [{ "transaction_id": uuid, "amount": numeric } |
--                 { "opening_balance_id": uuid, "amount": numeric }, ...]
-- -----------------------------------------------------------------------------
create or replace function public.allocate_payment_to_invoices(
  p_client_id        uuid,
  p_amount           numeric,
  p_payment_date     date,
  p_payment_method   text,
  p_reference_number text,
  p_notes            text,
  p_allocations      jsonb,
  p_idempotency_key  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.require_business();
begin
  return private.apply_payment(
    v_business, p_client_id, p_amount, p_payment_date, p_payment_method,
    p_reference_number, p_notes, p_allocations, p_idempotency_key);
end;
$$;

-- record_payment(): a full or partial payment against a single invoice.
create or replace function public.record_payment(
  p_transaction_id   uuid,
  p_amount           numeric,
  p_payment_date     date,
  p_payment_method   text,
  p_reference_number text,
  p_notes            text,
  p_idempotency_key  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business  uuid := private.require_business();
  v_client_id uuid;
begin
  select t.client_id into v_client_id
  from public.transactions t
  where t.id = p_transaction_id and t.business_id = v_business;
  if not found then
    raise exception using errcode = '42501', message = 'Invoice not found.', detail = 'NOT_FOUND';
  end if;

  return private.apply_payment(
    v_business, v_client_id, p_amount, p_payment_date, p_payment_method,
    p_reference_number, p_notes,
    jsonb_build_array(jsonb_build_object('transaction_id', p_transaction_id, 'amount', p_amount)),
    p_idempotency_key);
end;
$$;

-- -----------------------------------------------------------------------------
-- Corrections. Nothing is ever deleted: a voided record stays in the ledger
-- and in the audit log, but no longer counts towards any balance.
-- -----------------------------------------------------------------------------
create or replace function public.void_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.require_business();
  v_payment  record;
begin
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception using errcode = '22023', message = 'Please give a reason for voiding this payment.', detail = 'VALIDATION';
  end if;
  select p.id, p.client_id into v_payment
  from public.payments p where p.id = p_payment_id and p.business_id = v_business;
  if not found then
    raise exception using errcode = '42501', message = 'Payment not found.', detail = 'NOT_FOUND';
  end if;

  perform 1 from public.clients c where c.id = v_payment.client_id for update;

  update public.payments p
  set voided_at = now(), void_reason = btrim(p_reason)
  where p.id = p_payment_id and p.voided_at is null;
  if not found then
    raise exception using errcode = '22023', message = 'This payment has already been voided.', detail = 'ALREADY_VOID';
  end if;
end;
$$;

create or replace function public.void_transaction(p_transaction_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business    uuid := private.require_business();
  v_transaction record;
begin
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception using errcode = '22023', message = 'Please give a reason for voiding this invoice.', detail = 'VALIDATION';
  end if;
  select t.id, t.client_id into v_transaction
  from public.transactions t where t.id = p_transaction_id and t.business_id = v_business;
  if not found then
    raise exception using errcode = '42501', message = 'Invoice not found.', detail = 'NOT_FOUND';
  end if;

  perform 1 from public.clients c where c.id = v_transaction.client_id for update;

  if exists (
    select 1 from public.payment_allocations pa
    join public.payments p on p.id = pa.payment_id
    where pa.transaction_id = p_transaction_id and p.voided_at is null
  ) then
    raise exception using errcode = 'P0001',
      message = 'This invoice has payments recorded against it. Void those payments first.', detail = 'HAS_PAYMENTS';
  end if;

  update public.transactions t
  set voided_at = now(), void_reason = btrim(p_reason)
  where t.id = p_transaction_id and t.voided_at is null;
  if not found then
    raise exception using errcode = '22023', message = 'This invoice has already been voided.', detail = 'ALREADY_VOID';
  end if;
end;
$$;

-- Non-financial invoice details may be corrected after saving.
create or replace function public.update_transaction_details(
  p_transaction_id uuid,
  p_due_date       date,
  p_description    text,
  p_notes          text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.require_business();
  v_date     date;
begin
  select t.transaction_date into v_date
  from public.transactions t
  where t.id = p_transaction_id and t.business_id = v_business and t.voided_at is null
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'Invoice not found.', detail = 'NOT_FOUND';
  end if;
  if p_due_date is not null and p_due_date < v_date then
    raise exception using errcode = '22023', message = 'Due date cannot be before the transaction date.', detail = 'VALIDATION';
  end if;

  update public.transactions t
  set due_date    = p_due_date,
      description = nullif(btrim(p_description), ''),
      notes       = nullif(btrim(p_notes), '')
  where t.id = p_transaction_id;
end;
$$;
