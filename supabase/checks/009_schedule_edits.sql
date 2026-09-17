-- Smoke test only. Every synthetic record is rolled back; no real booking is edited.
begin;
do $$
declare
  v_id uuid := gen_random_uuid();
  v_before timestamptz := now() - interval '1 day';
  v_updated public.reservations;
  v_confirmation text := 'SCHEDULE-QA-' || v_id::text;
begin
  insert into public.reservations (
    id, confirmation_code, resource_code, booking_type, guest_name, party_size,
    starts_at, ends_at, duration_minutes, price_cents, payment_status, status,
    gotab_sync_status, updated_at
  ) values (
    v_id, v_confirmation, 'DI', 'karaoke', 'Synthetic rolled-back schedule QA', 1,
    '2060-08-15T22:00:00Z', '2060-08-15T23:00:00Z', 60, 3900, 'paid', 'confirmed',
    'staff_event_booking', v_before
  );
  select * into v_updated from public.move_reservation_if_available_v2(
    v_id, v_confirmation, 'DI', 'karaoke', '2060-08-15T23:00:00Z', '2060-08-16T00:30:00Z',
    90, 1, 'changed', v_before, true
  );
  if v_updated.price_cents <> 3900 or v_updated.gotab_sync_status <> 'staff_event_booking'
    or v_updated.duration_minutes <> 90 then
    raise exception 'Schedule edit did not preserve payment/source or update duration';
  end if;
  begin
    perform public.move_reservation_if_available_v2(
      v_id, v_confirmation, 'DI', 'karaoke', '2060-08-15T23:00:00Z', '2060-08-16T00:30:00Z',
      90, 3900, 'staff_event_booking', v_before, true
    );
    raise exception 'Stale schedule version was incorrectly accepted';
  exception when sqlstate '40001' then null;
  end;
  insert into public.reservations (
    confirmation_code, resource_code, booking_type, guest_name, party_size,
    starts_at, ends_at, duration_minutes, payment_status, status
  ) values (
    v_confirmation || '-NEXT', 'DI', 'karaoke', 'Synthetic following booking QA', 1,
    '2060-08-16T00:49:00Z', '2060-08-16T01:49:00Z', 60, 'paid', 'confirmed'
  );
  begin
    perform public.move_reservation_if_available_v2(
      v_id, v_confirmation, 'DI', 'karaoke', '2060-08-15T23:00:00Z', '2060-08-16T00:30:00Z',
      90, 3900, 'staff_event_booking', v_updated.updated_at, true
    );
    raise exception '19-minute cleaning gap was incorrectly accepted';
  exception when sqlstate '23P01' then null;
  end;
  if has_function_privilege('anon',
    'public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean)', 'execute')
    or not has_function_privilege('service_role',
    'public.move_reservation_if_available_v2(uuid,text,text,text,timestamptz,timestamptz,int,int,text,timestamptz,boolean)', 'execute') then
    raise exception 'Unexpected schedule-edit function privileges';
  end if;
end;
$$;
select 'PASS: live schema, payment/source preservation, stale-version protection, cleaning gap, function privileges. Synthetic rows rolled back.' as verification;
rollback;
