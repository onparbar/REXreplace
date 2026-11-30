-- Reserve the early window before calling Singa. Uncertain outcomes remain locked.
create table public.staff_early_starts (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  resource_code text not null references public.resources(code),
  employee_name text not null,
  original_starts_at timestamptz not null,
  original_ends_at timestamptz not null,
  duration_minutes int not null,
  remote_session_id text,
  state text not null default 'claimed' check (state in ('claimed','completed','failed','recovery_required')),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.staff_early_starts enable row level security;
revoke all on public.staff_early_starts from public, anon, authenticated;
grant select, insert, update on public.staff_early_starts to service_role;
create unique index staff_early_starts_active_room on public.staff_early_starts(resource_code)
  where state in ('claimed','recovery_required');

create function public.guard_staff_early_start()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare booking_id uuid; room text;
begin
  if tg_table_name='live_room_transfers' then
    if new.state in ('claimed','recovery_required') and exists (
      select 1 from staff_early_starts where state in ('claimed','recovery_required')
        and resource_code in (new.source_room,new.target_room)
    ) then raise exception using errcode='40001',message='staff_early_start_in_progress'; end if;
    return new;
  end if;
  if tg_table_name='singa_sessions' then
    booking_id := case when tg_op='DELETE' then old.reservation_id else new.reservation_id end;
  else
    booking_id := case when tg_op='DELETE' then old.id else new.id end;
  end if;
  if exists(select 1 from staff_early_starts where reservation_id=booking_id and state in ('claimed','recovery_required')) then
    raise exception using errcode='40001',message='staff_early_start_in_progress';
  end if;
  if tg_table_name='singa_sessions' then
    select resource_code into room from reservations where id=booking_id;
    if exists(select 1 from staff_early_starts where resource_code=room and state in ('claimed','recovery_required')) then
      raise exception using errcode='40001',message='staff_early_start_in_progress';
    end if;
  end if;
  if tg_table_name='reservations' then
    if tg_op<>'DELETE' and new.status in ('pending_payment','confirmed','checked_in') then
      room := new.resource_code;
      perform pg_advisory_xact_lock(hashtextextended(room,0));
      if exists(select 1 from staff_early_starts where resource_code=room and state in ('claimed','recovery_required')
        and new.starts_at < original_ends_at + interval '20 minutes'
        and new.ends_at > created_at - interval '20 minutes') then
        raise exception using errcode='23P01',message='staff_early_start_in_progress';
      end if;
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger reservations_staff_early_start_guard before insert or update or delete on public.reservations
  for each row execute function public.guard_staff_early_start();
create trigger singa_staff_early_start_guard before insert or update or delete on public.singa_sessions
  for each row execute function public.guard_staff_early_start();
create trigger transfer_staff_early_start_guard before insert or update on public.live_room_transfers
  for each row execute function public.guard_staff_early_start();

create function public.claim_staff_early_start(p_reservation_id uuid, p_expected_updated_at timestamptz, p_employee_name text)
returns public.staff_early_starts language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.reservations; c public.staff_early_starts; room text; day date; closing timestamptz;
begin
  if length(trim(p_employee_name)) not between 2 and 100 then raise exception 'employee_identity_required'; end if;
  select resource_code into room from reservations where id=p_reservation_id;
  perform pg_advisory_xact_lock(hashtextextended(room,0));
  select * into r from reservations where id=p_reservation_id for update;
  if r.id is null or p_expected_updated_at is null or r.updated_at<>p_expected_updated_at or r.resource_code<>room
    or r.booking_type<>'karaoke' or r.payment_status<>'paid' or r.status<>'confirmed'
    or r.starts_at<=now() or r.duration_minutes not between 5 and 360 then
    raise exception using errcode='40001',message='reservation_changed';
  end if;
  day := ((now() at time zone 'America/New_York')-interval '2 hours')::date;
  if ((r.starts_at at time zone 'America/New_York')-interval '2 hours')::date<>day
    or now() < (day+time '11:00') at time zone 'America/New_York' then raise exception 'invalid_early_start_day'; end if;
  closing := (day + case when extract(isodow from day) in (5,6) then interval '1 day 30 minutes' else interval '22 hours 30 minutes' end) at time zone 'America/New_York';
  if now()+make_interval(mins=>r.duration_minutes)>closing then raise exception 'early_start_outside_venue_hours'; end if;
  if exists(select 1 from staff_early_starts where resource_code=room and state in ('claimed','recovery_required'))
    or exists(select 1 from live_room_transfers where state in ('claimed','recovery_required') and room in (source_room,target_room))
    or exists(select 1 from singa_sessions where reservation_id=r.id and expires_at>now()) then
    raise exception using errcode='40001',message='room_start_in_progress';
  end if;
  update reservations set status='cancelled' where resource_code=room and status='pending_payment'
    and payment_status='pending' and created_at<now()-interval '10 minutes';
  if exists(select 1 from reservations b where b.id<>r.id and b.status='pending_payment'
    and (b.payment_status='paid' or b.created_at>=now()-interval '10 minutes') and b.notes like 'CUSTOMER_MODIFICATION:%'
    and substring(b.notes from length('CUSTOMER_MODIFICATION:')+1)::jsonb->>'replacesReservationId'=r.id::text) then
    raise exception using errcode='40001',message='payment_adjustment_in_progress';
  end if;
  if exists(select 1 from reservations b where b.id<>r.id and b.resource_code=room
    and b.status in ('pending_payment','confirmed','checked_in')
    and now()<b.ends_at+interval '20 minutes' and r.ends_at>b.starts_at-interval '20 minutes') then
    raise exception using errcode='23P01',message='reservation_conflict';
  end if;
  if exists(select 1 from live_room_transfers where state='completed' and source_room=room
    and finished_at+interval '20 minutes'>now()) then
    raise exception using errcode='23P01',message='reservation_conflict';
  end if;
  if exists(select 1 from gotab_webhook_events where event_type='karaoke_room_cleaning_required'
    and target_id=room and processed_at is null) then raise exception 'room_needs_cleaning'; end if;
  insert into staff_early_starts(reservation_id,resource_code,employee_name,original_starts_at,original_ends_at,duration_minutes)
    values(r.id,room,trim(p_employee_name),r.starts_at,r.ends_at,r.duration_minutes) returning * into c;
  return c;
end $$;

create function public.finish_staff_early_start(p_claim_id uuid, p_remote_session_id text, p_expires_at timestamptz)
returns public.reservations language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.staff_early_starts; r public.reservations; started_at timestamptz; day date; closing timestamptz;
begin
  select * into c from staff_early_starts where id=p_claim_id;
  perform pg_advisory_xact_lock(hashtextextended(c.resource_code,0));
  select * into c from staff_early_starts where id=p_claim_id for update;
  if c.state='completed' then select * into r from reservations where id=c.reservation_id; return r; end if;
  started_at := p_expires_at-make_interval(mins=>c.duration_minutes);
  day := ((c.created_at at time zone 'America/New_York')-interval '2 hours')::date;
  closing := (day + case when extract(isodow from day) in (5,6) then interval '1 day 30 minutes' else interval '22 hours 30 minutes' end) at time zone 'America/New_York';
  if c.id is null or c.state not in ('claimed','recovery_required') or nullif(trim(p_remote_session_id),'') is null
    or c.remote_session_id is distinct from p_remote_session_id or p_expires_at is null
    or p_expires_at<=now() or p_expires_at>c.original_ends_at or p_expires_at>closing or started_at<c.created_at-interval '5 seconds' then
    raise exception 'early_start_not_confirmed';
  end if;
  select * into r from reservations where id=c.reservation_id for update;
  if r.resource_code<>c.resource_code or r.starts_at<>c.original_starts_at or r.ends_at<>c.original_ends_at
    or r.status<>'confirmed' or r.payment_status<>'paid' then raise exception 'reservation_changed'; end if;
  update staff_early_starts set state='completed',finished_at=now() where id=c.id;
  update reservations set starts_at=started_at,ends_at=p_expires_at,status='checked_in'
    where id=r.id returning * into r;
  insert into singa_sessions(reservation_id,session_code,duration_minutes,activated_at,expires_at)
    values(r.id,'STAFF:'||p_remote_session_id,c.duration_minutes,started_at,p_expires_at);
  return r;
end $$;
revoke all on function public.guard_staff_early_start() from public,anon,authenticated;
revoke all on function public.claim_staff_early_start(uuid,timestamptz,text) from public,anon,authenticated;
revoke all on function public.finish_staff_early_start(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.claim_staff_early_start(uuid,timestamptz,text) to service_role;
grant execute on function public.finish_staff_early_start(uuid,text,timestamptz) to service_role;
