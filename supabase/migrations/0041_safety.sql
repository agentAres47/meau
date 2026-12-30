-- Safety: report a problem with a ride, and see which car you're getting into.
-- Safe to run twice.

-- Nobody reads this table directly: people add to it through report_ride() and
-- only admins read it, through admin_reports().
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  match_id uuid references public.matches(id) on delete set null,
  reporter_id uuid references public.profiles(id) on delete set null,
  -- Written down at the time, so deleting an account doesn't erase a report about it.
  about text not null,
  ride text not null,
  reason text not null check (reason in ('unsafe_driving','behaviour','wrong_person','no_show','payment','other')),
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now()
);
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
create index if not exists reports_status_idx on public.reports (status, created_at desc);

create or replace function public.report_ride(p_match_id uuid, p_reason text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_profile_id();
  v_about text;
  v_ride text;
begin
  if v_me is null or not exists (
    select 1 from match_participants where match_id = p_match_id and profile_id = v_me
  ) then
    raise exception 'not_a_participant';
  end if;

  -- One person can't flood the admin list. The lock stops two sends at once
  -- from both getting through.
  perform pg_advisory_xact_lock(hashtext('report:' || v_me::text));
  if (select count(*) from reports where match_id = p_match_id and reporter_id = v_me) >= 3 then
    raise exception 'too_many_reports';
  end if;

  select string_agg(p.full_name || ' (' || p.amizone_id || ', ' || mp.role || ')', ', ')
    into v_about
    from match_participants mp join profiles p on p.id = mp.profile_id
    where mp.match_id = p_match_id and mp.profile_id <> v_me;

  select coalesce(t.origin_label || ' → ' || t.dest_label, 'Auto Pool')
      || ', ' || to_char(coalesce(t.depart_at, m.created_at) at time zone 'Asia/Kolkata', 'DD Mon YYYY FMHH12:MI AM')
    into v_ride
    from matches m left join ride_tokens t on t.id = m.ride_token_id
    where m.id = p_match_id;

  insert into reports (match_id, reporter_id, about, ride, reason, note)
    values (p_match_id, v_me, coalesce(v_about, 'Nobody else on this ride'), v_ride, p_reason, trim(coalesce(p_note, '')));
end $$;

-- The car for a ride, only for the people on it.
create or replace function public.ride_vehicle(p_match_id uuid)
returns table (make_model text, color text, plate_number text)
language sql stable security definer set search_path = public as $$
  select v.make_model, v.color, v.plate_number
  from matches m
  join ride_tokens t on t.id = m.ride_token_id
  join vehicles v on v.id = t.vehicle_id
  where m.id = p_match_id and is_match_participant(m.id)
$$;

create or replace function public.admin_reports()
returns table (
  id uuid, about text, ride text, reason text, note text, status text, created_at timestamptz,
  reporter_name text, reporter_amizone_id text, reporter_phone text
) language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not authorized'; end if;
  return query
    select r.id, r.about, r.ride, r.reason, r.note, r.status, r.created_at,
      p.full_name, p.amizone_id, p.phone
    from reports r left join profiles p on p.id = r.reporter_id
    where r.status = 'open'
    order by r.created_at desc;
end $$;

create or replace function public.admin_close_report(p_report_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not authorized'; end if;
  update reports set status = 'closed' where id = p_report_id;
end $$;

revoke execute on function
  public.report_ride(uuid, text, text), public.ride_vehicle(uuid),
  public.admin_reports(), public.admin_close_report(uuid)
  from public, anon;
grant execute on function
  public.report_ride(uuid, text, text), public.ride_vehicle(uuid),
  public.admin_reports(), public.admin_close_report(uuid)
  to authenticated;
