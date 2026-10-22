begin;
-- Carlos approved seating-only buffers on October 22, 2026.
-- These entertainment RPCs use actual half-open booking intervals.
-- Keep concurrency locks, optimistic versions, payment/transfer checks and ACLs.
-- Physical cleaning acknowledgments and alert deadlines remain operational checks.
-- Deploy only with the matching app; this migration does not activate shared claims.

create or replace function public.create_reservation_if_available(
  p_reservation jsonb,
  p_exclude_reservation_id uuid default null
)
returns public.reservations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_resource_code text := p_reservation->>'resource_code';
  v_starts_at timestamptz := (p_reservation->>'starts_at')::timestamptz;
  v_ends_at timestamptz := (p_reservation->>'ends_at')::timestamptz;
  v_created public.reservations;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_resource_code, 0));

  if exists (
    select 1
    from public.reservations r
    where r.resource_code = v_resource_code
      and r.status in ('pending_payment', 'confirmed', 'checked_in')
      and (p_exclude_reservation_id is null or r.id <> p_exclude_reservation_id)
      and v_starts_at < r.ends_at
      and v_ends_at > r.starts_at
  ) then
    raise exception using errcode = '23P01', message = 'reservation_conflict';
  end if;

  insert into public.reservations (
    confirmation_code,
    reservation_token,
    resource_code,
    booking_type,
    guest_name,
    guest_email,
    guest_phone,
    party_size,
    starts_at,
    ends_at,
    duration_minutes,
    price_cents,
    payment_status,
    status,
    notes,
    entered_by_employee_name,
    gotab_reference,
    gotab_tab_uuid,
    gotab_deposit_tab_uuid,
    gotab_last_sync_at,
    gotab_sync_status,
    vip_addon,
    vip_booking_kind
  ) values (
    p_reservation->>'confirmation_code',
    nullif(p_reservation->>'reservation_token', ''),
    v_resource_code,
    (p_reservation->>'booking_type')::booking_type,
    p_reservation->>'guest_name',
    nullif(p_reservation->>'guest_email', ''),
    nullif(p_reservation->>'guest_phone', ''),
    (p_reservation->>'party_size')::int,
    v_starts_at,
    v_ends_at,
    (p_reservation->>'duration_minutes')::int,
    coalesce((p_reservation->>'price_cents')::int, 0),
    coalesce((p_reservation->>'payment_status')::payment_status, 'pending'),
    coalesce((p_reservation->>'status')::reservation_status, 'pending_payment'),
    nullif(p_reservation->>'notes', ''),
    nullif(trim(p_reservation->>'entered_by_employee_name'), ''),
    nullif(p_reservation->>'gotab_reference', ''),
    nullif(p_reservation->>'gotab_tab_uuid', ''),
    nullif(p_reservation->>'gotab_deposit_tab_uuid', ''),
    nullif(p_reservation->>'gotab_last_sync_at', '')::timestamptz,
    nullif(p_reservation->>'gotab_sync_status', ''),
    nullif(p_reservation->>'vip_addon', ''),
    nullif(p_reservation->>'vip_booking_kind', '')
  )
  returning * into v_created;

  return v_created;
end;
$$;

create or replace function public.move_reservation_if_available(
  p_reservation_id uuid,
  p_confirmation_code text,
  p_resource_code text,
  p_booking_type text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_duration_minutes int,
  p_price_cents int,
  p_gotab_sync_status text
)
returns public.reservations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated public.reservations;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_resource_code, 0));

  if exists (
    select 1
    from public.reservations r
    where r.resource_code = p_resource_code
      and r.status in ('pending_payment', 'confirmed', 'checked_in')
      and r.id <> p_reservation_id
      and p_starts_at < r.ends_at
      and p_ends_at > r.starts_at
  ) then
    raise exception using errcode = '23P01', message = 'reservation_conflict';
  end if;

  update public.reservations
  set confirmation_code = p_confirmation_code,
      resource_code = p_resource_code,
      booking_type = p_booking_type::booking_type,
      starts_at = p_starts_at,
      ends_at = p_ends_at,
      duration_minutes = p_duration_minutes,
      price_cents = p_price_cents,
      gotab_sync_status = p_gotab_sync_status
  where id = p_reservation_id
  returning * into v_updated;

  if v_updated.id is null then
    raise exception using errcode = 'P0002', message = 'reservation_not_found';
  end if;
  return v_updated;
end;
$$;

create or replace function public.move_reservation_if_available_v2(
  p_reservation_id uuid,
  p_confirmation_code text,
  p_resource_code text,
  p_booking_type text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_duration_minutes int,
  p_price_cents int,
  p_gotab_sync_status text,
  p_expected_updated_at timestamptz,
  p_staff_edit boolean default false
)
returns public.reservations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_original public.reservations;
  v_updated public.reservations;
  v_original_room text;
  v_room text;
begin
  select resource_code into v_original_room from public.reservations where id = p_reservation_id;
  if v_original_room is null then
    raise exception using errcode = 'P0002', message = 'reservation_not_found';
  end if;
  for v_room in select distinct code from unnest(array[v_original_room, p_resource_code]) code order by code loop
    perform pg_advisory_xact_lock(hashtextextended(v_room, 0));
  end loop;
  select * into v_original from public.reservations where id = p_reservation_id for update;
  if v_original.id is null or p_expected_updated_at is null or v_original.updated_at <> p_expected_updated_at
    or v_original.resource_code <> v_original_room then
    raise exception using errcode = '40001', message = 'reservation_changed';
  end if;
  if p_ends_at <= p_starts_at or p_duration_minutes <> extract(epoch from (p_ends_at - p_starts_at)) / 60 then
    raise exception using errcode = '22023', message = 'invalid_reservation_interval';
  end if;
  if p_staff_edit then
    if v_original.status <> 'confirmed' or v_original.payment_status <> 'paid'
      or p_duration_minutes < 5 or p_duration_minutes > 360
      or v_original.starts_at <= now() + (case when v_original.booking_type = 'karaoke' then interval '5 minutes' else interval '0 minutes' end)
      or p_starts_at <= now() + (case when v_original.booking_type = 'karaoke' then interval '5 minutes' else interval '0 minutes' end)
      or exists (select 1 from public.singa_sessions s where s.reservation_id = p_reservation_id and s.expires_at > now())
      or exists (
        select 1 from public.reservations r where r.id <> p_reservation_id
          and r.status = 'pending_payment'
          and (case when r.notes like 'CUSTOMER_MODIFICATION:%' then
            substring(r.notes from length('CUSTOMER_MODIFICATION:') + 1)::jsonb ->> 'replacesReservationId' end) = p_reservation_id::text
      ) then
      raise exception using errcode = '40001', message = 'reservation_changed';
    end if;
  end if;
  if exists (
    select 1 from public.reservations r
    where r.resource_code = p_resource_code and r.id <> p_reservation_id
      and r.status in ('pending_payment', 'confirmed', 'checked_in')
      and p_starts_at < r.ends_at
      and p_ends_at > r.starts_at
  ) then
    raise exception using errcode = '23P01', message = 'reservation_conflict';
  end if;
  update public.reservations
  set confirmation_code = p_confirmation_code,
      resource_code = p_resource_code,
      booking_type = p_booking_type::booking_type,
      starts_at = p_starts_at,
      ends_at = p_ends_at,
      duration_minutes = p_duration_minutes,
      price_cents = case when p_staff_edit then v_original.price_cents else p_price_cents end,
      gotab_sync_status = case when p_staff_edit then v_original.gotab_sync_status else p_gotab_sync_status end
  where id = p_reservation_id returning * into v_updated;
  return v_updated;
end;
$$;

create or replace function public.guard_live_room_transfer()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_room text;
begin
  if tg_table_name = 'singa_sessions' then
    v_id := case when tg_op = 'DELETE' then old.reservation_id else new.reservation_id end;
    if exists (select 1 from live_room_transfers where reservation_id = v_id and state in ('claimed','recovery_required')) then
      raise exception using errcode='40001', message='room_transfer_in_progress';
    end if;
  else
    v_id := case when tg_op = 'DELETE' then old.id else new.id end;
    if exists (select 1 from live_room_transfers where reservation_id = v_id and state in ('claimed','recovery_required')) then
      raise exception using errcode='40001', message='room_transfer_in_progress';
    end if;
    if tg_op <> 'DELETE' and new.status in ('pending_payment','confirmed','checked_in') then
      v_room := new.resource_code;
      perform pg_advisory_xact_lock(hashtextextended(v_room,0));
      if exists (select 1 from live_room_transfers t where t.state in ('claimed','recovery_required')
        and v_room in (t.source_room,t.target_room)
        and new.starts_at < t.ends_at
        and new.ends_at > t.created_at) then
        raise exception using errcode='23P01', message='room_transfer_in_progress';
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function public.claim_live_room_transfer(p_reservation_id uuid, p_target_room text, p_expected_updated_at timestamptz)
returns public.live_room_transfers language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations; s public.singa_sessions; t public.live_room_transfers; room text; source text;
begin
  select resource_code into source from reservations where id=p_reservation_id;
  for room in select distinct code from unnest(array[source,p_target_room]) code order by code loop
    perform pg_advisory_xact_lock(hashtextextended(room,0));
  end loop;
  select * into r from reservations where id=p_reservation_id for update;
  if r.id is null or r.updated_at <> p_expected_updated_at or p_expected_updated_at is null
    or r.resource_code <> source or r.payment_status <> 'paid' or r.status <> 'checked_in'
    or r.booking_type <> 'karaoke' or r.ends_at <= now() or r.resource_code=p_target_room then
    raise exception using errcode='40001',message='reservation_changed';
  end if;
  if not exists(select 1 from resources where code=p_target_room and booking_type='karaoke'
    and is_active and capacity_max >= r.party_size and capacity_min <= r.party_size) then
    raise exception using errcode='22023',message='invalid_transfer_room';
  end if;
  if exists(select 1 from live_room_transfers where state in ('claimed','recovery_required')
    and (source_room in (source,p_target_room) or target_room in (source,p_target_room))) then
    raise exception using errcode='40001',message='room_transfer_in_progress';
  end if;
  if exists(select 1 from reservations b where b.id<>r.id and b.status='pending_payment'
    and b.notes like 'CUSTOMER_MODIFICATION:%'
    and substring(b.notes from length('CUSTOMER_MODIFICATION:')+1)::jsonb->>'replacesReservationId'=r.id::text) then
    raise exception using errcode='40001',message='payment_adjustment_in_progress';
  end if;
  if exists(select 1 from reservations b where b.id<>r.id and b.resource_code=p_target_room
    and b.status in ('pending_payment','confirmed','checked_in')
    and now() < b.ends_at and r.ends_at > b.starts_at) then
    raise exception using errcode='23P01',message='reservation_conflict';
  end if;
  if exists(select 1 from gotab_webhook_events e where e.event_type='karaoke_room_cleaning_required'
    and e.target_id=p_target_room and e.processed_at is null) then
    raise exception using errcode='40001',message='destination_room_needs_cleaning';
  end if;
  select * into s from singa_sessions where reservation_id=r.id order by created_at desc limit 1 for update;
  if s.id is null or s.session_code not like 'STAFF:%' or s.expires_at<=now() then
    raise exception using errcode='40001',message='live_singa_session_not_confirmed';
  end if;
  insert into live_room_transfers(reservation_id,source_room,target_room,session_id,source_session_code,ends_at)
    values(r.id,source,p_target_room,s.id,s.session_code,r.ends_at) returning * into t;
  return t;
end $$;

revoke all on function public.create_reservation_if_available(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.create_reservation_if_available(jsonb,uuid) to service_role;
revoke all on function public.move_reservation_if_available(uuid,text,text,text,timestamptz,timestamptz,int,int,text) from public,anon,authenticated;
grant execute on function public.move_reservation_if_available(uuid,text,text,text,timestamptz,timestamptz,int,int,text) to service_role;
revoke all on function public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean) to service_role;
revoke all on function public.guard_live_room_transfer() from public,anon,authenticated;
grant execute on function public.guard_live_room_transfer() to service_role;
revoke all on function public.claim_live_room_transfer(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.claim_live_room_transfer(uuid,text,timestamptz) to service_role;
commit;
