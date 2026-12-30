-- Daily routines can be found today and tomorrow, not just 45 minutes before.
-- Safe to run twice.
--
-- A passenger can search up to the end of tomorrow, but a routine only became a
-- ride 45 minutes before leaving, so planning ahead never found one. Now each
-- routine keeps a real ride posted for today and for tomorrow. The app does not
-- lock the driver for such a ride until a passenger is accepted.

-- One ride per routine per departure, whatever became of it: a day the driver
-- cancelled must not come back.
create unique index if not exists ride_tokens_routine_departure_idx
  on public.ride_tokens (commute_routine_id, depart_at)
  where commute_routine_id is not null;

create or replace function public.publish_due_commutes() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'Asia/Kolkata')::date;
  v_depart timestamptz;
  t record;
begin
  for t in
    select c.*, d.day::date as day
    from commute_routines c
    join profiles p on p.id = c.driver_id
    cross join lateral (values (v_today), (v_today + 1)) as d(day)
    where c.status = 'active'
      and p.is_driver_verified
      and extract(dow from d.day)::int = any(c.days_of_week)
    order by d.day, c.depart_time
  loop
    begin
      -- That day's departure, interpreted as local wall-clock time.
      v_depart := (t.day + t.depart_time) at time zone 'Asia/Kolkata';

      -- Up to 10 minutes late is a small catch-up if cron was down.
      continue when v_depart < v_now - interval '10 minutes';

      -- A driver can't do two rides at once: skip if they already have one
      -- around that time. Tried again every minute, in case that one goes away.
      insert into ride_tokens (
        driver_id, vehicle_id, origin_label, origin, dest_label, dest,
        route_polyline, depart_at, seats_total, seats_left, price_per_seat,
        status, commute_routine_id
      )
      select
        t.driver_id, t.vehicle_id, t.origin_label, t.origin, t.dest_label, t.dest,
        t.route_polyline, v_depart, t.seats, t.seats, t.price_per_seat,
        'live', t.id
      where not exists (
        select 1 from ride_tokens r
        where r.driver_id = t.driver_id
          and r.status in ('live', 'matched')
          and r.depart_at between v_depart - interval '2 hours' and v_depart + interval '2 hours'
      )
      on conflict do nothing;

      -- Remind the driver once, shortly before, if that ride is still on.
      if v_depart - v_now <= interval '45 minutes'
         and (t.last_published_on is null or t.last_published_on < t.day)
         and exists (
           select 1 from ride_tokens r
           where r.commute_routine_id = t.id and r.depart_at = v_depart
             and r.status in ('live', 'matched')
         ) then
        update commute_routines set last_published_on = t.day where id = t.id;
        insert into notifications_outbox (profile_id, title, body, data)
        values (
          t.driver_id,
          'Your daily ride leaves soon',
          t.origin_label || ' → ' || t.dest_label || '. Can''t make it? Open MeAau to cancel today''s ride.',
          jsonb_build_object('type', 'commute_live', 'routine_id', t.id)
        );
      end if;
    exception when others then
      raise warning 'publish_due_commutes: routine % failed: %', t.id, sqlerrm;
    end;
  end loop;
end $$;

-- Search: as 0033, minus routine rides that aren't really on offer. One with no
-- passenger yet is hidden while its routine is paused, or while the driver has
-- posted their own ride around the same time. Both undo themselves.
create or replace function public.live_token_candidates(
  p_desired timestamptz,
  p_window_min int
) returns table (
  token_id uuid, driver_id uuid, vehicle_id uuid,
  origin_label text, dest_label text,
  origin_lng double precision, origin_lat double precision,
  dest_lng double precision, dest_lat double precision,
  route_polyline text, depart_at timestamptz,
  seats_total int, seats_left int, price_per_seat int,
  driver_name text, driver_photo text, driver_verified boolean,
  vehicle_make_model text, vehicle_color text, vehicle_type text
) language sql stable set search_path = public as $$
  select t.id, t.driver_id, t.vehicle_id, t.origin_label, t.dest_label,
    st_x(t.origin::geometry), st_y(t.origin::geometry),
    st_x(t.dest::geometry), st_y(t.dest::geometry),
    t.route_polyline, t.depart_at, t.seats_total, t.seats_left, t.price_per_seat,
    p.full_name, p.photo_url, p.is_driver_verified,
    v.make_model, v.color, v.type
  from public.ride_tokens t
  join public.profiles p on p.id = t.driver_id
  left join public.vehicles v on v.id = t.vehicle_id
  left join public.commute_routines c on c.id = t.commute_routine_id
  where t.status = 'live'
    and t.seats_left > 0
    and p.is_driver_verified
    and t.depart_at between p_desired - make_interval(mins => p_window_min)
                        and p_desired + make_interval(mins => p_window_min)
    and (
      c.id is null
      or t.seats_left < t.seats_total
      or (c.status = 'active' and not exists (
        select 1 from public.ride_tokens o
        where o.driver_id = t.driver_id
          and o.id <> t.id
          and o.commute_routine_id is null
          and o.status in ('live', 'matched')
          and o.depart_at between t.depart_at - interval '2 hours' and t.depart_at + interval '2 hours'
      ))
    )
$$;

-- Deleting a routine takes back its rides nobody has joined, and tells anyone
-- still waiting for an answer. Rides with a passenger carry on.
create or replace function public.retire_routine_rides() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform decline_target(rt.id)
    from request_targets rt
    join ride_tokens r on r.id = rt.token_id
    where r.commute_routine_id = old.id and r.status = 'live'
      and r.seats_left = r.seats_total and rt.state = 'pending';
  update ride_tokens set status = 'cancelled'
    where commute_routine_id = old.id and status = 'live' and seats_left = seats_total;
  return old;
end $$;
revoke execute on function public.retire_routine_rides() from public, anon, authenticated;

drop trigger if exists retire_routine_rides on public.commute_routines;
create trigger retire_routine_rides before delete on public.commute_routines
  for each row execute function public.retire_routine_rides();
