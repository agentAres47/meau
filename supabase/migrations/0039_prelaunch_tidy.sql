-- Pre-launch tidy-up from the December 2026 database check.
-- Requires 0037. Safe to run more than once. Sections 4 and 7 permanently
-- delete data: old scheduled-job logs, and logins that belong to nobody.

set local lock_timeout = '10s';

-- ---------------------------------------------------------------------------
-- 1. PostGIS's lookup table is writable by anyone holding the public key, and
--    only Supabase can change its permissions or turn on RLS. A trigger is the
--    one thing we are allowed to add. (To undo it, drop the function with
--    cascade: we can't drop a trigger on a table we don't own.)
-- ---------------------------------------------------------------------------
create or replace function public.guard_spatial_ref_sys() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'read_only_table' using errcode = '42501';
  end if;
  return null;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.spatial_ref_sys'::regclass and tgname = 'guard_spatial_ref_sys'
  ) then
    create trigger guard_spatial_ref_sys
      before insert or update or delete or truncate on public.spatial_ref_sys
      for each statement execute function public.guard_spatial_ref_sys();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Ratings are not in the app, and submit_rating() never checks that the
--    caller was in the ride.
-- ---------------------------------------------------------------------------
-- TODO(v2): add the participant check before granting this again.
revoke execute on function public.submit_rating(uuid, text, integer, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Profile photos: stop anyone listing the whole bucket. Showing a photo uses
--    its public link, which does not go through this rule. Uploading and
--    deleting do need to see the file, so this matches "avatars_delete_own".
-- ---------------------------------------------------------------------------
drop policy if exists "avatars_select_public" on storage.objects;
drop policy if exists "avatars_select_own" on storage.objects;
create policy "avatars_select_own" on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or name = (
        select split_part(p.photo_url, '/avatars/', 2) from public.profiles p
        where p.id = public.current_profile_id()
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Three jobs a minute had logged 680,000 rows, most of the database.
--    Copy, truncate and restore gives the space back; a plain delete would not.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job_run_details where start_time < now() - interval '8 days') then
    create temp table keep_runs on commit drop as
      select * from cron.job_run_details
      where start_time is null or start_time >= now() - interval '7 days';
    truncate cron.job_run_details;
    insert into cron.job_run_details select * from keep_runs;
  end if;

  if exists (select 1 from cron.job where jobname = 'meaau_trim_job_history') then
    perform cron.unschedule('meaau_trim_job_history');
  end if;
  perform cron.schedule(
    'meaau_trim_job_history',
    '30 21 * * *', -- 3:00 am in Mumbai
    $job$ delete from cron.job_run_details where start_time < now() - interval '7 days'; $job$
  );
end $$;

-- ---------------------------------------------------------------------------
-- 5. An accepted ride or pool that nobody ends stays active forever and keeps
--    both people locked to it. Finish it 12 hours after it was due to leave.
-- ---------------------------------------------------------------------------
create or replace function public.expire_stale_rows() returns void language plpgsql as $$
begin
  update ride_tokens set status = 'expired'
    where status = 'live' and depart_at < now() - interval '30 minutes';
  update ride_requests set status = 'expired'
    where status = 'searching' and desired_time < now() - interval '30 minutes';
  update auto_pool_sessions set status = 'expired'
    where status = 'waiting' and mode = 'now' and created_at < now() - interval '5 minutes';
  update auto_pool_sessions set status = 'expired'
    where status = 'waiting' and mode = 'scheduled' and slot_time < now();

  -- Same end state as end_ride(). A request always has a time; its driver's
  -- ride may since have been deleted.
  with done as (
    update ride_requests r set status = 'completed'
      where r.status = 'matched'
        and coalesce(
          (select t.depart_at from ride_tokens t where t.id = r.matched_token_id),
          r.desired_time
        ) < now() - interval '12 hours'
      returning r.id
  )
  update matches m set completed_at = now()
    from done where m.ride_request_id = done.id and m.completed_at is null;

  update ride_tokens t set status = 'expired'
    where t.status = 'matched' and t.depart_at < now() - interval '12 hours'
      and not exists (
        select 1 from ride_requests r where r.matched_token_id = t.id and r.status = 'matched'
      );

  with done as (
    update auto_pool_sessions set status = 'completed'
      where status = 'matched'
        and coalesce(slot_time, created_at) < now() - interval '12 hours'
      returning pool_group_id
  )
  update matches m set completed_at = now()
    where m.pool_group_id in (select pool_group_id from done)
      and m.status = 'active' and m.completed_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Uploads: images only, 10 MB at most.
-- ---------------------------------------------------------------------------
update storage.buckets
  set file_size_limit = 10485760, allowed_mime_types = array['image/*']
  where id in ('avatars', 'licences');

-- ---------------------------------------------------------------------------
-- 7. Every Amizone login makes a new anonymous user and moves the profile to it,
--    leaving the old one attached to nobody. One day's grace covers a login that
--    is still in progress.
-- ---------------------------------------------------------------------------
delete from auth.users u
  where u.is_anonymous
    and u.created_at < now() - interval '1 day'
    and not exists (select 1 from public.profiles p where p.auth_user_id = u.id)
    and not exists (select 1 from public.admins a where a.auth_user_id = u.id);

-- ---------------------------------------------------------------------------
-- 8. Safety limits the app already keeps to, now enforced here as well.
-- ---------------------------------------------------------------------------
alter table public.ride_tokens drop constraint if exists ride_tokens_sane;
alter table public.ride_tokens add constraint ride_tokens_sane check (
  price_per_seat >= 0 and seats_total between 1 and 6 and seats_left between 0 and seats_total
);
alter table public.ride_requests drop constraint if exists ride_requests_offer_sane;
alter table public.ride_requests add constraint ride_requests_offer_sane check (offered_price >= 0);
alter table public.messages drop constraint if exists messages_body_length;
alter table public.messages add constraint messages_body_length check (char_length(body) <= 2000);

-- ---------------------------------------------------------------------------
-- 9. Functions only signed-in people need. The small helpers used inside access
--    rules (current_profile_id, is_admin, is_...) stay callable: without a login
--    they only ever answer "no".
-- ---------------------------------------------------------------------------
revoke execute on function
  public.admin_delete_profile(uuid), public.admin_list_profiles(),
  public.admin_pending_driver_applications(), public.admin_stats(),
  public.cancel_match(uuid), public.decline_target(uuid), public.end_ride(uuid),
  public.incoming_request_detail(uuid), public.leave_autopool(uuid),
  public.match_chat_meta(uuid), public.match_offered_price(uuid),
  public.match_status(uuid), public.my_ride_history()
  from public, anon;

-- Only the server, the scheduled jobs and triggers use these.
revoke execute on function
  public.expire_stale_rows(), public.publish_due_commutes(), public.run_autopool_matching(),
  public.request_geo(uuid), public.live_token_candidates(timestamptz, integer),
  public.notify_on_message(), public.notify_on_request_target(), public.guard_own_photo(),
  public.guard_spatial_ref_sys()
  from public, anon, authenticated;
