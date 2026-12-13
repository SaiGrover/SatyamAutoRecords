-- =============================================================================
-- 0001 Foundation: extensions, private schema, business ownership, helpers
-- =============================================================================

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists fuzzystrmatch with schema extensions;

-- Internal helpers live in a schema that is NOT exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- -----------------------------------------------------------------------------
-- Business ownership. One business per Supabase Auth user (single-owner model).
-- Every private row carries business_id, and RLS compares it to the caller's
-- business, so data stays isolated even if more than one user ever signs up.
-- -----------------------------------------------------------------------------
create table public.businesses (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null unique references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

comment on table public.businesses is
  'Ownership root. owner_id is the Supabase Auth user who owns all rows of this business.';

-- Business of the calling user. SECURITY DEFINER so it can be used inside RLS
-- policies without recursing into the policies of public.businesses.
create or replace function private.current_business_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.id from public.businesses b where b.owner_id = (select auth.uid());
$$;

-- Same, but raises a meaningful error. Used by every write function.
create or replace function private.require_business()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '28000', message = 'You must be signed in to perform this action.', detail = 'NOT_AUTHENTICATED';
  end if;
  select b.id into v_business from public.businesses b where b.owner_id = (select auth.uid());
  if v_business is null then
    raise exception using errcode = '42501', message = 'No business is linked to this account.', detail = 'NO_BUSINESS';
  end if;
  return v_business;
end;
$$;

-- Business "today" (India Standard Time) so overdue/today figures do not
-- depend on the database server's UTC clock.
create or replace function private.today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- normalize_business_name(): canonical form used for duplicate detection.
--   * Unicode NFKC + lowercase
--   * "&" -> "and"
--   * dots / apostrophes removed        (M.K. Motors -> mk motors)
--   * hyphens (all Unicode variants) and other punctuation -> space
--   * whitespace collapsed and trimmed
-- Kept in sync with src/utils/normalizeClientName.ts (parity is tested).
-- -----------------------------------------------------------------------------
create or replace function public.normalize_business_name(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          replace(lower(normalize(coalesce(p_name, ''), NFKC)), '&', ' and '),
          '[.''`‘’´]', '', 'g'),
        '[-‐‑‒–—―−_/\\,;:()\[\]{}|+*#@!?"“”<>=~^%$]+', ' ', 'g'),
      '\s+', ' ', 'g')
  );
$$;
