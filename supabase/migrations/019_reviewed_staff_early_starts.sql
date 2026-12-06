begin;
alter table public.staff_early_starts add column if not exists reviewed_conflicts jsonb not null default '[]'::jsonb;

-- Keep the original claim strict for old callers. Only this signed-staff path
-- accepts the specific conflicts displayed and confirmed by the employee.
create or replace function public.claim_staff_early_start_reviewed(
  p_reservation_id uuid, p_expected_updated_at timestamptz, p_employee_name text, p_reviewed_conflicts jsonb
) returns public.staff_early_starts language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.reservations; c public.staff_early_starts; room text; day date; closing timestamptz;
begin
  if length(trim(coalesce(p_employee_name,''))) not between 2 and 100
    or jsonb_typeof(p_reviewed_conflicts) is distinct from 'array' then raise exception 'employee_review_required'; end if;
  select resource_code into room from reservations where id=p_reservation_id;
  perform pg_advisory_xact_lock(hashtextextended(room,0));
  select * into r from reservations where id=p_reservation_id for update;
  if r.id is null or p_expected_updated_at is null or r.updated_at<>p_expected_updated_at or r.resource_code<>room
    or r.booking_type<>'karaoke' or r.payment_status<>'paid' or r.status<>'confirmed'
    or r.starts_at<=now() or r.duration_minutes not between 5 and 360 then
    raise exception using errcode='40001',message='reservation_changed';
  end if;
  day:=((now() at time zone 'America/New_York')-interval '2 hours')::date;
  if ((r.starts_at at time zone 'America/New_York')-interval '2 hours')::date<>day
    or now()<(day+time '11:00') at time zone 'America/New_York' then raise exception 'invalid_early_start_day'; end if;
  closing:=(day+case when extract(isodow from day) in(5,6) then interval '1 day 30 minutes' else interval '22 hours 30 minutes' end) at time zone 'America/New_York';
  if now()+make_interval(mins=>r.duration_minutes)>closing then raise exception 'early_start_outside_venue_hours'; end if;
  if exists(select 1 from staff_early_starts where resource_code=room and state in('claimed','recovery_required'))
    or exists(select 1 from live_room_transfers where state in('claimed','recovery_required') and room in(source_room,target_room))
    or exists(select 1 from singa_sessions s join reservations b on b.id=s.reservation_id where b.resource_code=room and s.expires_at>now())
    or exists(select 1 from gotab_webhook_events where event_type='staff_room_start_reviewed' and target_id=room
      and processed_at is null and created_at>now()-interval '2 minutes') then
    raise exception using errcode='40001',message='room_start_in_progress';
  end if;
  update reservations set status='cancelled' where resource_code=room and status='pending_payment'
    and payment_status='pending' and created_at<now()-interval '10 minutes';
  if exists(select 1 from reservations b where b.id<>r.id and b.status='pending_payment'
    and (b.payment_status='paid' or b.created_at>=now()-interval '10 minutes') and b.notes like 'CUSTOMER_MODIFICATION:%'
    and substring(b.notes from length('CUSTOMER_MODIFICATION:')+1)::jsonb->>'replacesReservationId'=r.id::text)
    or exists(select 1 from reservation_day_extensions d join reservations b on b.id=d.extension_id
      where d.source_id=r.id and (d.state in('applied','review') or (d.state='pending' and
        (b.payment_status='paid' or (b.status='pending_payment' and b.created_at>=now()-interval '10 minutes'))))) then
    raise exception using errcode='40001',message='payment_adjustment_in_progress';
  end if;
  if exists(select 1 from reservations b where b.id<>r.id and b.resource_code=room
    and b.status in('pending_payment','confirmed','checked_in')
    and now()<b.ends_at+interval '20 minutes' and r.ends_at>b.starts_at-interval '20 minutes'
    and not exists(select 1 from jsonb_array_elements(p_reviewed_conflicts) v where v->>'id'=b.id::text
      and (v->>'startsAt')::timestamptz=b.starts_at and (v->>'endsAt')::timestamptz=b.ends_at)) then
    raise exception using errcode='23P01',message='The schedule changed after review. Refresh and review the early-start warning again.';
  end if;
  if exists(select 1 from live_room_transfers where state='completed' and source_room=room and finished_at+interval '20 minutes'>now()) then
    raise exception 'This room was transferred recently. Its transfer reset must finish before an early start.';
  end if;
  if exists(select 1 from gotab_webhook_events where event_type='karaoke_room_cleaning_required'
    and target_id=room and processed_at is null) then raise exception 'room_needs_cleaning'; end if;
  insert into staff_early_starts(reservation_id,resource_code,employee_name,original_starts_at,original_ends_at,duration_minutes,reviewed_conflicts)
    values(r.id,room,trim(p_employee_name),r.starts_at,r.ends_at,r.duration_minutes,p_reviewed_conflicts) returning * into c;
  return c;
end $$;
revoke all on function public.claim_staff_early_start_reviewed(uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.claim_staff_early_start_reviewed(uuid,timestamptz,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
