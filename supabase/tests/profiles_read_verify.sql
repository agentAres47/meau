-- Read-only verification for migration 0035. Run in the Supabase SQL editor
-- after applying it; every failed invariant raises an exception.

do $$
declare
  v_using text;
begin
  -- The open directory policy must be gone, replaced by an own-row policy.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles'
      and policyname = 'profiles_select_all'
  ) then
    raise exception 'FAIL: profiles_select_all still exists — the directory is still readable';
  end if;

  select qual into v_using from pg_policies
  where schemaname = 'public' and tablename = 'profiles'
    and policyname = 'profiles_select_own';

  if v_using is null then
    raise exception 'FAIL: profiles_select_own is missing — nobody can read their own profile';
  end if;
  if v_using not like '%auth_user_id%' or v_using not like '%auth.uid()%' then
    raise exception 'FAIL: profiles_select_own does not scope to the caller: %', v_using;
  end if;

  -- Exactly one SELECT policy on profiles: a leftover permissive policy would
  -- OR itself back in and silently reopen the table.
  if (select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'profiles'
        and cmd in ('SELECT', 'ALL')) <> 1 then
    raise exception 'FAIL: profiles has more than one SELECT-capable policy';
  end if;

  -- current_profile_id() must not depend on the read policy any more, or every
  -- other policy in the database resolves to null.
  if not exists (
    select 1 from pg_proc
    where proname = 'current_profile_id'
      and pronamespace = 'public'::regnamespace
      and prosecdef
  ) then
    raise exception 'FAIL: current_profile_id() is not security definer';
  end if;

  -- The two counterparty-reading RPCs must be definer AND still carry their
  -- own ownership guard (definer rights removed the RLS that protected them).
  if not exists (
    select 1 from pg_proc
    where proname = 'driver_incoming' and pronamespace = 'public'::regnamespace and prosecdef
  ) then
    raise exception 'FAIL: driver_incoming() is not security definer — it will return no rows';
  end if;
  if pg_get_functiondef('driver_incoming(uuid)'::regprocedure) not like '%current_profile_id()%' then
    raise exception 'FAIL: driver_incoming() lost its ownership guard';
  end if;

  if not exists (
    select 1 from pg_proc
    where proname = 'driver_matched_passengers' and pronamespace = 'public'::regnamespace and prosecdef
  ) then
    raise exception 'FAIL: driver_matched_passengers() is not security definer';
  end if;
  if pg_get_functiondef('driver_matched_passengers(uuid)'::regprocedure) not like '%current_profile_id()%' then
    raise exception 'FAIL: driver_matched_passengers() lost its ownership guard';
  end if;

  -- anon must not be able to call either one.
  if has_function_privilege('anon', 'public.driver_incoming(uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon may execute driver_incoming()';
  end if;
  if has_function_privilege('anon', 'public.driver_matched_passengers(uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon may execute driver_matched_passengers()';
  end if;

  raise notice 'PROFILES READ BOUNDARY VERIFICATION PASSED';
end $$;
