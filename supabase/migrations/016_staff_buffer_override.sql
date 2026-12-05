-- Staff-only buffer exception. Normal/public booking functions are unchanged.
begin;
alter table public.reservations add column if not exists entered_by_employee_name text;
create function public.create_staff_buffer_override(p_reservation jsonb, p_employee_name text, p_reason text)
returns public.reservations language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.reservations;
begin
  r := jsonb_populate_record(null::public.reservations, p_reservation);
  if r.booking_type is distinct from 'karaoke' or r.payment_status is distinct from 'paid'
    or r.status is distinct from 'confirmed' or r.duration_minutes not between 5 and 180
    or r.starts_at is null or r.ends_at is null or r.ends_at <= r.starts_at
    or r.ends_at <> r.starts_at + make_interval(mins=>r.duration_minutes)
    or abs(extract(epoch from (r.starts_at-now()))) > 60
    or length(trim(coalesce(p_employee_name,''))) not between 2 and 100
    or length(trim(coalesce(p_reason,''))) not between 5 and 300 then
    raise exception 'invalid_staff_buffer_override';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(r.resource_code,0));
  if exists(select 1 from reservations b where b.resource_code=r.resource_code
    and b.status in ('pending_payment','confirmed','checked_in')
    and (b.status<>'pending_payment' or b.payment_status='paid' or b.created_at>=now()-interval '10 minutes')
    and r.starts_at < b.ends_at and r.ends_at > b.starts_at) then
    raise exception using errcode='23P01',message='reservation_conflict';
  end if;
  if exists(select 1 from singa_sessions s join reservations b on b.id=s.reservation_id
    where b.resource_code=r.resource_code and s.expires_at>now()) then raise exception 'room_still_running'; end if;
  if exists(select 1 from gotab_webhook_events where event_type='karaoke_room_cleaning_required'
    and target_id=r.resource_code and processed_at is null) then raise exception 'room_needs_cleaning'; end if;
  r.id := gen_random_uuid(); r.created_at := now(); r.updated_at := now();
  r.entered_by_employee_name := trim(p_employee_name);
  insert into reservations select r.* returning * into r;
  insert into gotab_webhook_events(event_type,target_id,payload,signature_valid,processed_at,reservation_id)
    values('staff_room_start_buffer_override',r.resource_code,jsonb_build_object(
      'employeeName',trim(p_employee_name),'reason',trim(p_reason),
      'startsAt',r.starts_at,'endsAt',r.ends_at,'reservationId',r.id),true,now(),r.id);
  return r;
end $$;
revoke all on function public.create_staff_buffer_override(jsonb,text,text) from public,anon,authenticated;
grant execute on function public.create_staff_buffer_override(jsonb,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
