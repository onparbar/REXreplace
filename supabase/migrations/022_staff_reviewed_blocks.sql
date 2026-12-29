-- Only PIN-verified staff blocks use this path. Public inventory writes still
-- use create_reservation_if_available, under the same per-space lock.
begin;
create or replace function public.create_staff_reviewed_block(
  p_reservation jsonb, p_reviewed_conflicts jsonb
) returns public.reservations
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.reservations;
  existing public.reservations;
  matched integer := 0;
begin
  r := jsonb_populate_record(null::public.reservations, p_reservation);
  if r.payment_status is distinct from 'paid' or r.status is distinct from 'confirmed'
    or coalesce(r.gotab_sync_status,'') not in ('staff_event_booking','staff_payment_confirmed')
    or (r.gotab_sync_status='staff_event_booking' and r.price_cents is distinct from 0)
    or length(trim(coalesce(r.entered_by_employee_name,''))) not between 2 and 100
    or r.gotab_tab_uuid is not null or r.gotab_deposit_tab_uuid is not null
    or r.starts_at is null or r.duration_minutes is null or r.duration_minutes not between 5 and 1440
    or r.ends_at is distinct from r.starts_at + make_interval(mins=>r.duration_minutes)
    or jsonb_typeof(p_reviewed_conflicts) is distinct from 'array'
    or jsonb_array_length(p_reviewed_conflicts)=0 then
    raise exception 'Invalid staff block approval';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(r.resource_code,0));
  for existing in
    select b.* from public.reservations b
    where b.resource_code=r.resource_code
      and b.status in ('pending_payment','confirmed','checked_in')
      and (b.status<>'pending_payment' or b.payment_status='paid' or b.created_at>=now()-interval '10 minutes')
      and r.starts_at < b.ends_at + interval '20 minutes'
      and r.ends_at > b.starts_at - interval '20 minutes'
    for update
  loop
    if existing.status='pending_payment' or not exists (
      select 1 from jsonb_array_elements(p_reviewed_conflicts) c
      where c->>'id'=existing.id::text and (c->>'startsAt')::timestamptz=existing.starts_at
        and (c->>'endsAt')::timestamptz=existing.ends_at
    ) then
      raise exception 'The schedule changed. Review the conflicts again before saving.';
    end if;
    matched := matched + 1;
  end loop;
  -- EventHost IDs are checked against a fresh import by the staff server.
  if matched <> (select count(*) from jsonb_array_elements(p_reviewed_conflicts) c
                 where coalesce(c->>'id','') not like 'tripleseat-%') then
    raise exception 'The schedule changed. Review the conflicts again before saving.';
  end if;

  r.id := gen_random_uuid();
  r.created_at := now();
  r.updated_at := now();
  insert into public.reservations select r.* returning * into r;
  insert into public.gotab_webhook_events(event_type,target_id,payload,signature_valid,reservation_id,processed_at)
    values ('staff_block_reviewed',r.resource_code,jsonb_build_object(
      'employeeName',r.entered_by_employee_name,'startsAt',r.starts_at,'endsAt',r.ends_at,
      'conflicts',p_reviewed_conflicts),true,r.id,now());
  return r;
end $$;
revoke all on function public.create_staff_reviewed_block(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_staff_reviewed_block(jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
