begin;
create or replace function public.create_staff_reviewed_room_start(
  p_reservation jsonb, p_employee_name text, p_reason text, p_reviewed_conflicts jsonb, p_eventhost_id text default null
) returns public.reservations language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.reservations; v_start timestamptz; v_existing public.reservations;
begin
  r:=jsonb_populate_record(null::public.reservations,p_reservation);
  if r.booking_type is distinct from 'karaoke' or r.payment_status is distinct from 'paid' or r.status is distinct from 'confirmed'
    or r.duration_minutes not between 5 and (case when p_eventhost_id is null then 180 else 360 end)
    or r.starts_at is null or r.ends_at is null or r.ends_at<=r.starts_at
    or r.ends_at<>r.starts_at+make_interval(mins=>r.duration_minutes)
    or length(trim(coalesce(p_employee_name,''))) not between 2 and 100
    or length(trim(coalesce(p_reason,''))) not between 5 and 300
    or jsonb_typeof(p_reviewed_conflicts) is distinct from 'array' then raise exception 'invalid_staff_room_start'; end if;
  if p_eventhost_id is null then
    if abs(extract(epoch from(r.starts_at-now())))>60 then raise exception 'invalid_staff_room_start_time'; end if;
  elsif p_eventhost_id not like 'tripleseat-%' or r.starts_at>now() or r.ends_at<now()+interval '5 minutes'
    or r.price_cents<>0 or r.gotab_sync_status is distinct from 'staff_event_booking'
    or position('EVENTHOST_ROOM_START:'||p_eventhost_id in coalesce(r.notes,''))=0 then
    raise exception 'invalid_eventhost_room_start';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(r.resource_code,0));
  if exists(select 1 from gotab_webhook_events where event_type='staff_room_start_reviewed'
    and target_id=r.resource_code and processed_at is null and created_at>now()-interval '2 minutes') then
    raise exception 'A start is already being processed for this room. Refresh before trying again.';
  end if;
  v_start:=greatest(r.starts_at,now());
  if exists(select 1 from reservations b where b.resource_code=r.resource_code
    and b.status in('pending_payment','confirmed','checked_in')
    and (b.status<>'pending_payment' or b.payment_status='paid' or b.created_at>=now()-interval '10 minutes')
    and v_start<b.ends_at+interval '20 minutes' and r.ends_at>b.starts_at-interval '20 minutes'
    and not exists(select 1 from jsonb_array_elements(p_reviewed_conflicts) c
      where c->>'id'=b.id::text and (c->>'startsAt')::timestamptz=b.starts_at and (c->>'endsAt')::timestamptz=b.ends_at)) then
    raise exception 'The schedule changed after review. Cancel and review the updated warning before starting.';
  end if;
  if exists(select 1 from singa_sessions s join reservations b on b.id=s.reservation_id
    where b.resource_code=r.resource_code and s.expires_at>now()) then raise exception 'This room is already running. Refresh the room deck.'; end if;
  if exists(select 1 from gotab_webhook_events where event_type='karaoke_room_cleaning_required'
    and target_id=r.resource_code and processed_at is null) then raise exception 'Mark this room cleaned before starting.'; end if;
  if p_eventhost_id is not null then
    select * into v_existing from reservations b where b.resource_code=r.resource_code and b.status in('confirmed','checked_in')
      and position('EVENTHOST_ROOM_START:'||p_eventhost_id in coalesce(b.notes,''))>0
      and b.starts_at=r.starts_at and b.ends_at=r.ends_at limit 1;
  end if;
  if v_existing.id is not null then r:=v_existing;
  else
    r.id:=gen_random_uuid(); r.created_at:=now(); r.updated_at:=now(); r.entered_by_employee_name:=trim(p_employee_name);
    insert into reservations select r.* returning * into r;
  end if;
  insert into gotab_webhook_events(event_type,target_id,payload,signature_valid,reservation_id)
    values('staff_room_start_reviewed',r.resource_code,jsonb_build_object('employeeName',trim(p_employee_name),
      'reason',trim(p_reason),'conflicts',p_reviewed_conflicts,'eventHostId',p_eventhost_id,'startsAt',v_start,'endsAt',r.ends_at),true,r.id);
  return r;
end $$;
revoke all on function public.create_staff_reviewed_room_start(jsonb,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.create_staff_reviewed_room_start(jsonb,text,text,jsonb,text) to service_role;
notify pgrst,'reload schema';
commit;
