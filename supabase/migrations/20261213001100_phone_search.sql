-- =============================================================================
-- Search by mobile number.
--
-- A search that is made of digits (optionally with + - ( ) and spaces) is
-- treated as a phone number and compared with a client's phone, alternate
-- phone and WhatsApp number, ignoring formatting and the +91 / 0 prefix.
-- A phone match only ever LISTS a client as an option. It never selects or
-- merges one by itself.
-- =============================================================================

-- Digits of a phone-like search, or null when the text is not a phone search.
-- At least 3 digits are required; a country code / leading zero is dropped
-- when more than 10 digits are given, so "+91 98765 43210" finds "9876543210".
create or replace function private.phone_query(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_text is null or p_text !~ '^[0-9+() .-]+$' then null
    when length(d) < 3 then null
    when length(d) > 10 then right(d, 10)
    else d
  end
  from (select regexp_replace(coalesce(p_text, ''), '[^0-9]', '', 'g') as d) s;
$$;

create or replace function private.phone_hit(p_phone text, p_alternate text, p_whatsapp text, p_digits text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_digits is not null and (
       position(p_digits in regexp_replace(coalesce(p_phone, ''),     '[^0-9]', '', 'g')) > 0
    or position(p_digits in regexp_replace(coalesce(p_alternate, ''), '[^0-9]', '', 'g')) > 0
    or position(p_digits in regexp_replace(coalesce(p_whatsapp, ''),  '[^0-9]', '', 'g')) > 0
  );
$$;

-- Ids of the caller's clients whose numbers contain the searched digits.
-- SECURITY INVOKER: RLS limits it to the caller's own clients.
create or replace function public.find_clients_by_phone(p_phone text)
returns setof uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id
  from public.clients c
  where private.phone_hit(c.phone, c.alternate_phone, c.whatsapp_number, private.phone_query(p_phone))
  limit 200;
$$;

-- Same contract as before, plus phone matches (reported as 'medium': shown as
-- an option, never auto-selected).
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
    select public.normalize_business_name(p_query) as n, private.phone_query(p_query) as d
  ),
  scored as (
    select
      c.id,
      (c.normalized_business_name = q.n)                                   as is_exact,
      private.name_match_score(c.normalized_business_name, q.n)            as full_score,
      round(extensions.word_similarity(q.n, c.normalized_business_name)::numeric, 3) as word_score,
      (position(q.n in c.normalized_business_name) > 0)                    as contains,
      private.phone_hit(c.phone, c.alternate_phone, c.whatsapp_number, q.d) as phone_hit
    from public.clients c
    cross join q
    where q.n <> ''
  ),
  top as (
    select s.*, greatest(s.full_score, s.word_score * 0.8) as rank_score
    from scored s
    where s.is_exact or s.full_score >= 0.35 or s.word_score >= 0.45 or s.contains or s.phone_hit
    order by s.is_exact desc, s.phone_hit desc, greatest(s.full_score, s.word_score * 0.8) desc
    limit least(greatest(coalesce(p_limit, 8), 1), 50)
  )
  select
    cb.id, cb.business_name, cb.contact_person, cb.phone, cb.city, cb.is_active,
    cb.outstanding, cb.last_transaction_date,
    t.rank_score as score,
    case
      when t.phone_hit and private.match_type(t.is_exact, t.full_score, t.word_score, t.contains) = 'low' then 'medium'
      else private.match_type(t.is_exact, t.full_score, t.word_score, t.contains)
    end as match_type
  from top t
  join public.client_balances cb on cb.id = t.id
  order by t.is_exact desc, t.phone_hit desc, t.rank_score desc, cb.business_name;
$$;

revoke execute on function private.phone_query(text), private.phone_hit(text, text, text, text), public.find_clients_by_phone(text)
  from public, anon;
grant execute on function private.phone_query(text), private.phone_hit(text, text, text, text), public.find_clients_by_phone(text)
  to authenticated;
