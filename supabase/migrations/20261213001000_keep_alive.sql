-- =============================================================================
-- 0010 keep_alive(): Supabase pauses free-tier projects after about a week
-- without activity. A scheduled GitHub Action (.github/workflows/keep-alive.yml)
-- calls this function daily. It runs a real query but reads no table and
-- returns nothing except the server time, so it is safe to expose to the
-- public (anon) key.
-- =============================================================================
create or replace function public.keep_alive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select now();
$$;

revoke execute on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
