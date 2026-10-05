-- Durable claims survive Worker restarts. Uncertain remote outcomes stay locked for review.
create table if not exists public.live_room_transfers (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  source_room text not null references public.resources(code),
  target_room text not null references public.resources(code),
  session_id uuid not null references public.singa_sessions(id) on delete cascade,
  source_session_code text not null,
  target_session_code text,
  ends_at timestamptz not null,
  state text not null default 'claimed' check (state in ('claimed','completed','failed','recovery_required')),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (source_room <> target_room)
);
alter table public.live_room_transfers enable row level security;
revoke all on public.live_room_transfers from public, anon, authenticated;
grant select, insert, update on public.live_room_transfers to service_role;
create unique index if not exists live_room_transfers_active_booking on public.live_room_transfers(reservation_id)
  where state in ('claimed','recovery_required');
create index if not exists live_room_transfers_source_state on public.live_room_transfers(source_room,state,finished_at);
create index if not exists live_room_transfers_target_state on public.live_room_transfers(target_room,state);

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
        and new.starts_at < t.ends_at + interval '20 minutes'
        and new.ends_at > t.created_at - interval '20 minutes') then
        raise exception using errcode='23P01', message='room_transfer_in_progress';
      end if;
      if exists (select 1 from live_room_transfers t where t.state='completed' and t.source_room=v_room
        and new.starts_at < t.finished_at + interval '20 minutes' and new.ends_at > t.finished_at) then
        raise exception using errcode='23P01', message='reservation_conflict';
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger reservations_live_transfer_guard before insert or update or delete on public.reservations
  for each row execute function public.guard_live_room_transfer();
create trigger singa_live_transfer_guard before insert or update or delete on public.singa_sessions
  for each row execute function public.guard_live_room_transfer();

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
    and now() < b.ends_at + interval '20 minutes' and r.ends_at > b.starts_at - interval '20 minutes') then
    raise exception using errcode='23P01',message='reservation_conflict';
  end if;
  if exists(select 1 from gotab_webhook_events e where e.event_type='karaoke_room_cleaning_required'
    and e.target_id=p_target_room and e.processed_at is null) then
    raise exception using errcode='40001',message='destination_room_needs_cleaning';
  end if;
  if exists(select 1 from live_room_transfers where state='completed' and source_room=p_target_room
    and finished_at+interval '20 minutes'>now()) then
    raise exception using errcode='23P01',message='reservation_conflict';
  end if;
  select * into s from singa_sessions where reservation_id=r.id order by created_at desc limit 1 for update;
  if s.id is null or s.session_code not like 'STAFF:%' or s.expires_at<=now() then
    raise exception using errcode='40001',message='live_singa_session_not_confirmed';
  end if;
  insert into live_room_transfers(reservation_id,source_room,target_room,session_id,source_session_code,ends_at)
    values(r.id,source,p_target_room,s.id,s.session_code,r.ends_at) returning * into t;
  return t;
end $$;

create or replace function public.finish_live_room_transfer(p_transfer_id uuid)
returns public.reservations language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.live_room_transfers; r public.reservations; room text;
begin
  select * into t from live_room_transfers where id=p_transfer_id;
  for room in select code from unnest(array[t.source_room,t.target_room]) code order by code loop
    perform pg_advisory_xact_lock(hashtextextended(room,0));
  end loop;
  select * into t from live_room_transfers where id=p_transfer_id for update;
  if t.state='completed' then select * into r from reservations where id=t.reservation_id; return r; end if;
  if t.id is null or t.state<>'claimed' or t.target_session_code is null then
    raise exception using errcode='40001',message='room_transfer_not_confirmed';
  end if;
  select * into r from reservations where id=t.reservation_id for update;
  if r.resource_code<>t.source_room or r.ends_at<>t.ends_at or r.status<>'checked_in' then
    raise exception using errcode='40001',message='reservation_changed';
  end if;
  update live_room_transfers set state='completed',finished_at=now() where id=t.id;
  update singa_sessions set session_code=t.target_session_code,expires_at=t.ends_at where id=t.session_id;
  update reservations set resource_code=t.target_room where id=t.reservation_id returning * into r;
  -- The vacated room still requires its normal staff cleaning acknowledgment.
  insert into gotab_webhook_events(id,event_type,target_uuid,target_id,payload,signature_valid,reservation_id)
    values(t.id,'karaoke_room_cleaning_required',t.reservation_id,t.source_room,
      jsonb_build_object('sourceReservationId',t.reservation_id,'resourceCode',t.source_room,
        'resourceName',(select name from resources where code=t.source_room),'endedAt',now(),
        'deadlineAt',now()+interval '20 minutes','roomTransferId',t.id),true,t.reservation_id);
  return r;
end $$;

revoke all on function public.claim_live_room_transfer(uuid,text,timestamptz) from public,anon,authenticated;
revoke all on function public.finish_live_room_transfer(uuid) from public,anon,authenticated;
grant execute on function public.claim_live_room_transfer(uuid,text,timestamptz) to service_role;
grant execute on function public.finish_live_room_transfer(uuid) to service_role;
