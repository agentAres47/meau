-- Every chat message is also copied, with the sender's name, into
-- notifications_outbox under the RECIPIENT, so those copies survived when the
-- sender's account was deleted. Requires 0018. Safe to run more than once.

-- On profiles, so it covers every way an account goes: Delete account in the
-- app, the admin dashboard, and the Supabase dashboard.
create or replace function public.forget_chat_notifications() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from notifications_outbox
    where data->>'type' = 'chat'
      and data->>'matchId' in (
        select match_id::text from match_participants where profile_id = old.id
      );
  return old;
end $$;

revoke execute on function public.forget_chat_notifications() from public, anon, authenticated;

drop trigger if exists forget_chat_notifications on public.profiles;
create trigger forget_chat_notifications before delete on public.profiles
  for each row execute function public.forget_chat_notifications();

-- Clean up copies left by accounts already deleted: sent chat notifications
-- whose match no longer holds a message from anyone but the recipient.
delete from public.notifications_outbox n
  where n.data->>'type' = 'chat'
    and n.sent_at is not null
    and not exists (
      select 1 from public.messages m
      where m.match_id::text = n.data->>'matchId' and m.sender_id <> n.profile_id
    );
