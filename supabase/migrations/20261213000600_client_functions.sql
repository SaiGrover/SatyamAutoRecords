-- =============================================================================
-- 0006 Client matching and client creation
-- =============================================================================

create or replace function private.lev_ratio(a text, b text)
returns numeric
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when greatest(length(a), length(b)) = 0 then 0
    else 1 - extensions.levenshtein(left(a, 255), left(b, 255))::numeric
             / greatest(length(left(a, 255)), length(left(b, 255)))
  end;
$$;

create or replace function private.sort_tokens(a text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(string_agg(tok, ' ' order by tok), '')
  from unnest(string_to_array(a, ' ')) as tok
  where tok <> '';
$$;

-- Whole-name similarity (0..1) between two NORMALIZED names. Best of:
--   * trigram similarity                 (general fuzziness)
--   * edit-distance ratio                (typos, omissions, transpositions)
--   * edit-distance ignoring spaces      ("autoparts" vs "auto parts")
--   * edit-distance on sorted tokens     (word order differences)
create or replace function private.name_match_score(a text, b text)
returns numeric
language sql
immutable
parallel safe
set search_path = ''
as $$
  select round(greatest(
    extensions.similarity(a, b)::numeric,
    private.lev_ratio(a, b),
    private.lev_ratio(replace(a, ' ', ''), replace(b, ' ', '')),
    private.lev_ratio(private.sort_tokens(a), private.sort_tokens(b))
  ), 3);
$$;

-- Thresholds shared by search_similar_clients() and create_client().
create or replace function private.match_type(p_is_exact boolean, p_score numeric, p_word_score numeric, p_contains boolean)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_is_exact                                   then 'exact'
    when p_score >= 0.82                              then 'high'
    when p_score >= 0.50 or p_word_score >= 0.60 or p_contains then 'medium'
    else 'low'
  end;
$$;

-- -----------------------------------------------------------------------------
-- search_similar_clients(): fuzzy lookup used by the client autocomplete.
-- SECURITY INVOKER: RLS limits results to the caller's own clients.
--   match_type = exact   normalized names are identical  -> auto-select
--              = high    almost certainly the same        -> ask to confirm
--              = medium  possible match                   -> show as options
--              = low     weak match                       -> offer "create new"
-- -----------------------------------------------------------------------------
create or replace function public.search_similar_clients(p_query text, p_limit integer default 8)
returns table (
  id                    uuid,
  business_name         text,
  contact_person        text,
  phone                 text,
  city                  text,
  is_active             boolean,
  outstanding           numeric,
  last_transaction_date date,
  score                 numeric,
  match_type            text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select public.normalize_business_name(p_query) as n
  ),
  scored as (
    select
      c.id,
      (c.normalized_business_name = q.n)                                   as is_exact,
      private.name_match_score(c.normalized_business_name, q.n)            as full_score,
      round(extensions.word_similarity(q.n, c.normalized_business_name)::numeric, 3) as word_score,
      (position(q.n in c.normalized_business_name) > 0)                    as contains
    from public.clients c
    cross join q
    where q.n <> ''
  ),
  top as (
    select s.*, greatest(s.full_score, s.word_score * 0.8) as rank_score
    from scored s
    where s.is_exact or s.full_score >= 0.35 or s.word_score >= 0.45 or s.contains
    order by s.is_exact desc, greatest(s.full_score, s.word_score * 0.8) desc
    limit least(greatest(coalesce(p_limit, 8), 1), 50)
  )
  select
    cb.id, cb.business_name, cb.contact_person, cb.phone, cb.city, cb.is_active,
    cb.outstanding, cb.last_transaction_date,
    t.rank_score as score,
    private.match_type(t.is_exact, t.full_score, t.word_score, t.contains) as match_type
  from top t
  join public.client_balances cb on cb.id = t.id
  order by t.is_exact desc, t.rank_score desc, cb.business_name;
$$;

-- -----------------------------------------------------------------------------
-- create_client(): creates a client and (optionally) its opening balance in
-- one transaction. Duplicate protection is enforced HERE, not just in the UI:
--   * identical normalized name            -> always rejected
--   * very similar name (match_type high)  -> rejected unless the caller passes
--     p_confirm_distinct = true, i.e. the owner explicitly said "this is a
--     different business".
-- p_client keys: business_name, contact_person, phone, alternate_phone, whatsapp_number, gstin,
--                address, city, state, pincode, notes
-- -----------------------------------------------------------------------------
create or replace function public.create_client(
  p_client           jsonb,
  p_opening_balance  numeric default 0,
  p_opening_date     date    default null,
  p_confirm_distinct boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business   uuid := private.require_business();
  v_name       text := btrim(regexp_replace(coalesce(p_client ->> 'business_name', ''), '\s+', ' ', 'g'));
  v_normalized text := public.normalize_business_name(v_name);
  v_existing   record;
  v_client_id  uuid;
  v_opening    numeric := coalesce(p_opening_balance, 0);
begin
  if v_normalized = '' then
    raise exception using errcode = '22023', message = 'Business name is required.', detail = 'VALIDATION';
  end if;
  if v_opening < 0 then
    raise exception using errcode = '22023', message = 'Opening balance cannot be negative.', detail = 'VALIDATION';
  end if;
  if v_opening <> round(v_opening, 2) then
    raise exception using errcode = '22023', message = 'Opening balance can have at most 2 decimal places.', detail = 'VALIDATION';
  end if;
  if p_opening_date is not null and p_opening_date > private.today() then
    raise exception using errcode = '22023', message = 'Opening balance date cannot be in the future.', detail = 'VALIDATION';
  end if;

  -- Serialize client creation per business so two concurrent requests cannot
  -- both pass the similarity check.
  perform 1 from public.businesses b where b.id = v_business for update;

  select c.id, c.business_name into v_existing
  from public.clients c
  where c.business_id = v_business and c.normalized_business_name = v_normalized;
  if found then
    raise exception using errcode = '23505',
      message = format('A client named "%s" already exists.', v_existing.business_name),
      detail = 'CLIENT_EXISTS', hint = v_existing.id::text;
  end if;

  if not coalesce(p_confirm_distinct, false) then
    select c.id, c.business_name into v_existing
    from public.clients c
    where c.business_id = v_business
      and private.name_match_score(c.normalized_business_name, v_normalized) >= 0.82
    order by private.name_match_score(c.normalized_business_name, v_normalized) desc
    limit 1;
    if found then
      raise exception using errcode = 'P0001',
        message = format('A very similar client already exists: "%s". Confirm that this is a different business to continue.', v_existing.business_name),
        detail = 'SIMILAR_CLIENT_EXISTS', hint = v_existing.id::text;
    end if;
  end if;

  insert into public.clients (
    business_id, business_name, contact_person, phone, alternate_phone, whatsapp_number, gstin,
    address, city, state, pincode, notes
  ) values (
    v_business,
    v_name,
    nullif(btrim(p_client ->> 'contact_person'), ''),
    nullif(btrim(p_client ->> 'phone'), ''),
    nullif(btrim(p_client ->> 'alternate_phone'), ''),
    nullif(btrim(p_client ->> 'whatsapp_number'), ''),
    nullif(upper(btrim(p_client ->> 'gstin')), ''),
    nullif(btrim(p_client ->> 'address'), ''),
    nullif(btrim(p_client ->> 'city'), ''),
    nullif(btrim(p_client ->> 'state'), ''),
    nullif(btrim(p_client ->> 'pincode'), ''),
    nullif(btrim(p_client ->> 'notes'), '')
  )
  returning id into v_client_id;

  if v_opening > 0 then
    insert into public.opening_balances (business_id, client_id, amount, effective_date, notes, created_by)
    values (v_business, v_client_id, v_opening, coalesce(p_opening_date, private.today()),
            'Opening balance entered when the client was created', (select auth.uid()));
  end if;

  return v_client_id;
end;
$$;

-- Add an opening balance to an existing client that does not have one yet.
create or replace function public.set_opening_balance(
  p_client_id      uuid,
  p_amount         numeric,
  p_effective_date date default null,
  p_notes          text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.require_business();
  v_id       uuid;
begin
  perform 1 from public.clients c
  where c.id = p_client_id and c.business_id = v_business for update;
  if not found then
    raise exception using errcode = '42501', message = 'Client not found.', detail = 'NOT_FOUND';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception using errcode = '22023', message = 'Opening balance must be a positive amount with at most 2 decimal places.', detail = 'VALIDATION';
  end if;
  if p_effective_date is not null and p_effective_date > private.today() then
    raise exception using errcode = '22023', message = 'Opening balance date cannot be in the future.', detail = 'VALIDATION';
  end if;
  if exists (select 1 from public.opening_balances ob where ob.client_id = p_client_id) then
    raise exception using errcode = '23505', message = 'This client already has an opening balance.', detail = 'OPENING_BALANCE_EXISTS';
  end if;

  insert into public.opening_balances (business_id, client_id, amount, effective_date, notes, created_by)
  values (v_business, p_client_id, p_amount, coalesce(p_effective_date, private.today()),
          nullif(btrim(p_notes), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
