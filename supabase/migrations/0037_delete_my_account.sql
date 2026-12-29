-- In-app "Delete account" (promised on website/delete-account.html, required by
-- Google Play). Requires 0019, 0020, 0027 and 0035. Safe to run more than once.
--
-- The app removes the user's stored files first (Supabase does not allow SQL to
-- delete storage files), then calls delete_my_account().

-- Stop here if 0027 was never run: deleting an account would then fail.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where contype = 'f' and confdeltype = 'a' and connamespace = 'public'::regnamespace
  ) then
    raise exception 'Run 0027_delete_account_cascades.sql first';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Let people delete their own stored files.
--
-- Files live under the auth user id that uploaded them, but every Amizone login
-- creates a new auth user, so an older upload sits in a folder that no longer
-- matches auth.uid(). Those are found through the path saved on the profile.
-- ---------------------------------------------------------------------------
drop policy if exists "licences_delete_own" on storage.objects;
create policy "licences_delete_own" on storage.objects for delete to authenticated
  using (
    bucket_id = 'licences'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or name in (
        select dv.licence_image_url from public.driver_verifications dv
        where dv.profile_id = public.current_profile_id()
      )
    )
  );

-- Storage only deletes files the caller can also see.
drop policy if exists "licences_select_own_saved" on storage.objects;
create policy "licences_select_own_saved" on storage.objects for select to authenticated
  using (
    bucket_id = 'licences'
    and name in (
      select dv.licence_image_url from public.driver_verifications dv
      where dv.profile_id = public.current_profile_id()
    )
  );

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects for delete to authenticated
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
-- 2. The rules above trust saved paths, so a saved path must be the caller's own
--    upload. Otherwise anyone could save someone else's path, then read or
--    delete that file.
-- ---------------------------------------------------------------------------
drop policy if exists "driver_verifications_own_file" on public.driver_verifications;
create policy "driver_verifications_own_file" on public.driver_verifications
  as restrictive for insert to authenticated
  with check (split_part(licence_image_url, '/', 1) = auth.uid()::text);

create or replace function public.guard_own_photo() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null
     and new.photo_url is not null
     and new.photo_url is distinct from old.photo_url
     and split_part(split_part(new.photo_url, '/avatars/', 2), '/', 1) <> auth.uid()::text then
    raise exception 'photo_not_owned';
  end if;
  return new;
end $$;

drop trigger if exists guard_own_photo on public.profiles;
create trigger guard_own_photo before update of photo_url on public.profiles
  for each row execute function public.guard_own_photo();

-- ---------------------------------------------------------------------------
-- 3. Delete the caller's account. One transaction: it all happens or none does.
--    Other people are told first, through the same functions the app's own
--    Cancel, Leave and Decline buttons use.
-- ---------------------------------------------------------------------------
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_profile_id();
  v_id uuid;
begin
  if v_me is null then
    raise exception 'no_profile';
  end if;

  -- Matched rides, as driver or passenger: gives seats back and notifies.
  for v_id in
    select m.id from matches m
    join match_participants mp on mp.match_id = m.id and mp.profile_id = v_me
    join ride_requests r on r.id = m.ride_request_id
    where r.status = 'matched'
  loop
    perform cancel_match(v_id);
  end loop;

  -- Auto pools: everyone else goes back to searching.
  for v_id in
    select m.id from matches m
    join match_participants mp on mp.match_id = m.id and mp.profile_id = v_me
    where m.kind = 'autopool' and m.status = 'active' and m.completed_at is null
  loop
    perform leave_autopool(v_id);
  end loop;

  -- Passengers still waiting for this driver to answer.
  for v_id in
    select id from request_targets where driver_id = v_me and state = 'pending'
  loop
    perform decline_target(v_id);
  end loop;

  -- Cascades to the profile and from there to everything else (0027).
  delete from auth.users where id = auth.uid();

  if exists (select 1 from profiles where id = v_me) then
    raise exception 'delete_failed';
  end if;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
