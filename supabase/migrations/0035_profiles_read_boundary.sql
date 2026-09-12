-- Close the profile-directory read hole.
--
-- 0001 shipped:
--   create policy "profiles_select_all" on profiles
--     for select using (auth.uid() is not null);
--
-- auth.uid() is non-null for ANONYMOUS users too, and the app signs in
-- anonymously *before* Amizone verification. So anyone holding the app's anon
-- key — it ships in the APK by design — could read every profile row: full
-- name, amizone_id, phone, gender, department, photo, driver status. That is
-- the whole student directory, and it is also how an attacker enumerates
-- amizone_ids to feed /verify-webview.
--
-- 0033 locked down every WRITE path on this table and never touched the read.
-- This migration is the read half.
--
-- Scope check before narrowing: the client only ever reads its OWN row
-- (store/session.ts fetchProfile, by auth_user_id). Every screen that shows
-- somebody else's name or photo goes through a SECURITY DEFINER RPC
-- (match_status, match_chat_meta, incoming_request_detail, my_ride_history,
-- admin_*) or through the matching service on the service-role key. Two RPCs
-- were the exception and are fixed below.

-- ---------------------------------------------------------------------------
-- 1. current_profile_id() must stop depending on the open read policy.
--
-- It was created WITHOUT security definer, so it reads profiles as the caller
-- and only resolves today because the policy lets everyone read everything.
-- Narrowing the policy without this would return null for every user and take
-- every other policy in the database down with it (ride_tokens, ride_requests,
-- vehicles, auto_pool_sessions, commute_routines, messages, ...).
--
-- Same fix 0004 applied to the is_* helpers and 0015 to is_admin(). It reads
-- only by auth.uid(), so definer rights grant it nothing extra.
-- ---------------------------------------------------------------------------
create or replace function public.current_profile_id() returns uuid
  language sql stable security definer set search_path = public as $$
  select id from public.profiles where auth_user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- 2. The two RPCs that read a COUNTERPARTY's profile with caller rights.
--
-- Both join profiles to show a passenger's name/photo to a driver. Under the
-- new policy that join matches nothing, and an inner join would drop the rows
-- entirely — the driver would simply stop seeing incoming requests.
--
-- So both become security definer, and because definer rights remove the RLS
-- that was quietly protecting their parameters, each carries its ownership
-- guard INSIDE the function (CLAUDE.md: "the guard inside the function").
-- Passing another driver's id/token now returns zero rows instead of data.
-- ---------------------------------------------------------------------------
create or replace function public.driver_incoming(p_driver_id uuid)
returns table (
  target_id uuid, request_id uuid, token_id uuid, state text,
  passenger_name text, passenger_photo text,
  pickup_label text, drop_label text, offered_price int, created_at timestamptz
) language sql stable security definer set search_path = public as $$
  select rt.id, rt.request_id, rt.token_id, rt.state,
    p.full_name, p.photo_url, r.pickup_label, r.drop_label, r.offered_price, rt.created_at
  from request_targets rt
  join ride_requests r on r.id = rt.request_id
  join profiles p on p.id = r.passenger_id
  where rt.driver_id = p_driver_id
    -- The guard RLS used to provide: you may only read your own queue.
    and p_driver_id = current_profile_id()
    and rt.state = 'pending'
  order by rt.created_at desc
$$;

create or replace function public.driver_matched_passengers(p_token_id uuid)
returns table (
  match_id uuid, request_id uuid,
  passenger_name text, passenger_photo text,
  pickup_label text, drop_label text, offered_price int, created_at timestamptz
) language sql stable security definer set search_path = public as $$
  select m.id, r.id, p.full_name, p.photo_url, r.pickup_label, r.drop_label, r.offered_price, m.created_at
  from matches m
  join ride_requests r on r.id = m.ride_request_id
  join profiles p on p.id = r.passenger_id
  where m.ride_token_id = p_token_id
    and r.status = 'matched'
    -- The token must be the caller's own ride.
    and exists (
      select 1 from ride_tokens t
      where t.id = p_token_id and t.driver_id = current_profile_id()
    )
  order by m.created_at asc
$$;

-- Neither is callable by an unauthenticated role.
revoke execute on function public.driver_incoming(uuid) from public, anon;
grant execute on function public.driver_incoming(uuid) to authenticated;
revoke execute on function public.driver_matched_passengers(uuid) from public, anon;
grant execute on function public.driver_matched_passengers(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The policy itself: your own row, nothing else.
-- ---------------------------------------------------------------------------
drop policy if exists "profiles_select_all" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;

create policy "profiles_select_own" on public.profiles for select
  using (auth_user_id = auth.uid());
