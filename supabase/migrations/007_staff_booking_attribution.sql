-- Record the verified employee who created a manual staff booking. Employee
-- PINs stay in server-only configuration and are never persisted here.
begin;

alter table public.reservations
  add column if not exists entered_by_employee_name text;

comment on column public.reservations.entered_by_employee_name is
  'Verified employee name for a staff-created booking; no PIN is stored.';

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

revoke all on function public.create_reservation_if_available(jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.create_reservation_if_available(jsonb, uuid)
  to service_role;

commit;
