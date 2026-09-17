-- Keep room locking and optimistic concurrency in the same transaction.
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
      and p_starts_at < r.ends_at + interval '20 minutes'
      and p_ends_at > r.starts_at - interval '20 minutes'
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

revoke all on function public.move_reservation_if_available_v2(uuid, text, text, text, timestamptz, timestamptz, int, int, text, timestamptz, boolean)
  from public, anon, authenticated;
grant execute on function public.move_reservation_if_available_v2(uuid, text, text, text, timestamptz, timestamptz, int, int, text, timestamptz, boolean)
  to service_role;
