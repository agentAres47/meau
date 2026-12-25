-- Three fixes to existing functions. No table, policy or data changes.
-- Requires 0012, 0022, 0029 and 0031. Safe to re-run.

-- 1. Daily routines: re-check driver approval on every publish. 0033 checks it
--    only when a routine is created, so a driver whose approval was revoked kept
--    getting rides published. Each routine also runs in its own block now: one
--    bad row used to abort the whole run, so nobody's ride was published.
--    Everything else is 0031 unchanged.
create or replace function public.publish_due_commutes() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_local timestamp := v_now at time zone 'Asia/Kolkata';
  v_today date := v_local::date;
  v_dow int := extract(dow from v_local)::int;
  v_depart timestamptz;
  t record;
begin
  for t in
    select c.* from commute_routines c
    join profiles p on p.id = c.driver_id
    where c.status = 'active'
      and p.is_driver_verified
      and v_dow = any(c.days_of_week)
      and (c.last_published_on is null or c.last_published_on < v_today)
  loop
    begin
      -- Today's departure, interpreted as local wall-clock time.
      v_depart := (v_today + t.depart_time) at time zone 'Asia/Kolkata';

      -- Publish inside a window around departure only: up to 45 minutes early
      -- (so passengers can find it before it leaves) and up to 10 minutes late
      -- (a small catch-up if cron was down, still inside the 30-minute grace
      -- expire_stale_rows gives tokens). Outside that, leave it for tomorrow.
      if v_depart - v_now > interval '45 minutes' or v_depart < v_now - interval '10 minutes' then
        continue;
      end if;

      -- Never compete with a ride the driver posted by hand, and never stack two
      -- routines on the same driver.
      if exists (
        select 1 from ride_tokens where driver_id = t.driver_id and status = 'live'
      ) then
        continue;
      end if;

      insert into ride_tokens (
        driver_id, vehicle_id, origin_label, origin, dest_label, dest,
        route_polyline, depart_at, seats_total, seats_left, price_per_seat,
        status, commute_routine_id
      ) values (
        t.driver_id, t.vehicle_id, t.origin_label, t.origin, t.dest_label, t.dest,
        t.route_polyline, v_depart, t.seats, t.seats, t.price_per_seat,
        'live', t.id
      );

      update commute_routines set last_published_on = v_today where id = t.id;

      -- Best-effort, same pattern as every other enqueue here: a failed push must
      -- never roll back the publish.
      begin
        insert into notifications_outbox (profile_id, title, body, data)
        values (
          t.driver_id,
          'Your daily ride is live',
          t.origin_label || ' → ' || t.dest_label || ' is now visible to passengers.',
          jsonb_build_object('type', 'commute_live', 'routine_id', t.id)
        );
      exception when others then
        raise warning 'publish_due_commutes: notify enqueue failed: %', sqlerrm;
      end;
    exception when others then
      raise warning 'publish_due_commutes: routine % failed: %', t.id, sqlerrm;
    end;
  end loop;
end $$;

-- 2. Leaving a pool puts everyone else back to 'waiting' so they keep searching.
--    But "Right now" sessions expire 5 minutes after created_at (0030), so in any
--    pool older than that they expired within a minute instead. Restart the clock.
--    Everything else is 0012 unchanged.
create or replace function public.leave_autopool(p_match_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_profile_id();
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = p_match_id;
  if v_match.id is null then
    raise exception 'match_not_found';
  end if;
  if v_match.kind <> 'autopool' then
    raise exception 'not_autopool';
  end if;

  if not exists (
    select 1 from match_participants where match_id = p_match_id and profile_id = v_me
  ) then
    raise exception 'not_a_participant';
  end if;

  if v_match.status = 'disbanded' then
    return; -- already left by someone else; nothing more to do
  end if;

  update matches set status = 'disbanded' where id = p_match_id;

  update auto_pool_sessions set status = 'cancelled'
    where pool_group_id = v_match.pool_group_id and profile_id = v_me;

  update auto_pool_sessions set status = 'waiting', pool_group_id = null, created_at = now()
    where pool_group_id = v_match.pool_group_id and profile_id <> v_me;
end $$;

-- 3. Ride history showed the driver's asking price instead of the agreed fare
--    (the passenger's offer, see 0022). Everything else is 0029 unchanged.
create or replace function public.my_ride_history()
returns table (
  match_id uuid, kind text,
  other_name text, other_photo text,
  origin_label text, dest_label text, fare int,
  route_code text, pool_size int,
  when_at timestamptz, completed boolean, i_rated boolean
) language plpgsql security definer set search_path = public as $$
declare v_me uuid := current_profile_id();
begin
  return query
  select
    m.id, m.kind,
    (select p2.full_name from match_participants mp2 join profiles p2 on p2.id = mp2.profile_id
       where mp2.match_id = m.id and mp2.profile_id <> v_me limit 1),
    (select p2.photo_url from match_participants mp2 join profiles p2 on p2.id = mp2.profile_id
       where mp2.match_id = m.id and mp2.profile_id <> v_me limit 1),
    coalesce(t.origin_label, ''), coalesce(t.dest_label, ''),
    coalesce(r.offered_price, t.price_per_seat),
    aps.route_code,
    (select count(*)::int from match_participants mp3 where mp3.match_id = m.id),
    coalesce(m.completed_at, m.created_at),
    (m.completed_at is not null),
    exists (select 1 from ratings ra where ra.match_id = m.id and ra.rater_id = v_me)
  from matches m
  join match_participants me on me.match_id = m.id and me.profile_id = v_me
  left join ride_tokens t on t.id = m.ride_token_id
  left join ride_requests r on r.id = m.ride_request_id
  left join auto_pool_sessions aps on aps.pool_group_id = m.pool_group_id and aps.profile_id = v_me
  where m.completed_at is not null
     or (r.id is not null and r.status = 'cancelled')
  order by coalesce(m.completed_at, m.created_at) desc
  limit 50;
end $$;
