-- A ride token remains active for its driver after its last seat is accepted.
-- accept_ride_request() changes that token from `live` to `matched`; treating
-- only `live` as active made one-seat rides disappear from cold-start restore
-- and unlocked Passenger / Auto Pool while the driver was still in the ride.
--
-- When the final matched passenger completes, make the full token terminal.
-- With multiple passengers, completing one match must not end the others.
create or replace function end_ride(p_match_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_profile_id();
  v_match matches%rowtype;
begin
  if not exists (
    select 1 from match_participants
    where match_id = p_match_id and profile_id = v_me
  ) then
    raise exception 'not_a_participant';
  end if;

  update matches
    set completed_at = now()
    where id = p_match_id and completed_at is null
    returning * into v_match;

  -- Idempotent for a double tap or a Realtime race.
  if v_match.id is null then
    return;
  end if;

  if v_match.ride_request_id is not null then
    update ride_requests
      set status = 'completed'
      where id = v_match.ride_request_id and status = 'matched';

    -- A token with no seats is `matched`. End it only after its final active
    -- passenger finishes; otherwise another passenger's ride would vanish.
    if v_match.ride_token_id is not null
       and not exists (
         select 1
         from matches m
         join ride_requests r on r.id = m.ride_request_id
         where m.ride_token_id = v_match.ride_token_id
           and r.status = 'matched'
       ) then
      update ride_tokens
        set status = 'expired'
        where id = v_match.ride_token_id and status = 'matched';
    end if;
  end if;

  if v_match.pool_group_id is not null then
    update auto_pool_sessions
      set status = 'completed'
      where pool_group_id = v_match.pool_group_id and status = 'matched';
  end if;
end $$;
