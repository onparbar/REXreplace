-- Serialize writes per room so two simultaneous checkouts cannot claim the
-- same time. Application code still checks EventHost imports before calling
-- these functions; the database lock protects local reservations.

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
      and v_starts_at < r.ends_at + interval '20 minutes'
      and v_ends_at > r.starts_at - interval '20 minutes'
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

create or replace function public.finalize_paid_reservation_replacement(
  p_replacement_id uuid,
  p_previous_id uuid,
  p_note text
)
returns public.reservations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated public.reservations;
begin
  delete from public.reservations where id = p_previous_id;
  update public.reservations
  set notes = p_note,
      gotab_sync_status = 'modification_paid'
  where id = p_replacement_id
  returning * into v_updated;

  if v_updated.id is null then
    raise exception using errcode = 'P0002', message = 'replacement_not_found';
  end if;
  return v_updated;
end;
$$;

revoke all on function public.create_reservation_if_available(jsonb, uuid)
  from public, anon, authenticated;
revoke all on function public.move_reservation_if_available(
  uuid, text, text, text, timestamptz, timestamptz, int, int, text
) from public, anon, authenticated;
revoke all on function public.finalize_paid_reservation_replacement(uuid, uuid, text)
  from public, anon, authenticated;

grant execute on function public.create_reservation_if_available(jsonb, uuid)
  to service_role;
grant execute on function public.move_reservation_if_available(
  uuid, text, text, text, timestamptz, timestamptz, int, int, text
) to service_role;
grant execute on function public.finalize_paid_reservation_replacement(uuid, uuid, text)
  to service_role;
