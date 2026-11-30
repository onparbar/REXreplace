-- Native staff device tokens and delivery receipts are server-only.
create table public.staff_push_devices (
  id uuid primary key default gen_random_uuid(),
  token text not null check (token ~ '^[0-9a-f]+$' and length(token) between 64 and 512 and length(token) % 2 = 0),
  environment text not null check (environment in ('sandbox', 'production')),
  employee_name text not null check (length(employee_name) between 2 and 100),
  session_hash text not null check (session_hash ~ '^[0-9a-f]{64}$'),
  session_proof text not null check (session_proof ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (token, environment)
);
create index staff_push_devices_session_idx on public.staff_push_devices(session_hash);
create index staff_push_devices_expiry_idx on public.staff_push_devices(expires_at);

create table public.staff_push_revoked_sessions (
  session_hash text primary key check (session_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz not null default now()
);

create table public.staff_push_deliveries (
  device_id uuid not null references public.staff_push_devices(id) on delete cascade,
  event_key text not null check (event_key ~ '^[0-9a-f]{64}$'),
  session_hash text not null check (session_hash ~ '^[0-9a-f]{64}$'),
  claim_id uuid not null,
  lease_until timestamptz not null,
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 1,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (device_id, event_key, session_hash)
);

alter table public.staff_push_devices enable row level security;
alter table public.staff_push_deliveries enable row level security;
alter table public.staff_push_revoked_sessions enable row level security;
revoke all on public.staff_push_devices, public.staff_push_deliveries, public.staff_push_revoked_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.staff_push_devices, public.staff_push_deliveries, public.staff_push_revoked_sessions to service_role;

create function public.register_staff_push_device(
  p_token text,p_environment text,p_employee_name text,p_session_hash text,p_expires_at timestamptz,p_session_proof text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_session_hash,0));
  if p_expires_at<=now() or exists(select 1 from staff_push_revoked_sessions where session_hash=p_session_hash) then return null; end if;
  insert into staff_push_devices(token,environment,employee_name,session_hash,expires_at,session_proof)
    values(p_token,p_environment,p_employee_name,p_session_hash,p_expires_at,p_session_proof)
    on conflict(token,environment) do update set employee_name=excluded.employee_name,
      session_hash=excluded.session_hash,session_proof=excluded.session_proof,expires_at=excluded.expires_at,updated_at=now()
    returning id into v_id;
  return v_id;
end $$;

create function public.revoke_staff_push_session(p_session_hash text,p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_session_hash,0));
  insert into staff_push_revoked_sessions(session_hash,expires_at) values(p_session_hash,p_expires_at)
    on conflict(session_hash) do update set expires_at=greatest(staff_push_revoked_sessions.expires_at,excluded.expires_at);
  delete from staff_push_devices where session_hash=p_session_hash;
end $$;

create function public.claim_staff_push_delivery(
  p_device_id uuid, p_event_key text, p_session_hash text,
  p_alert_id uuid, p_ended_at text, p_guest_ready_at text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_claim uuid := gen_random_uuid(); v_result uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_session_hash,0));
  if exists(select 1 from staff_push_revoked_sessions where session_hash=p_session_hash) then return null; end if;
  -- Do not send to an expired/rebound session or a cleaned/superseded room.
  if not exists (select 1 from staff_push_devices where id=p_device_id
    and session_hash=p_session_hash and expires_at>now()) then return null; end if;
  if not exists (select 1 from gotab_webhook_events e where e.id=p_alert_id
    and e.event_type='karaoke_room_cleaning_required' and e.processed_at is null
    and e.payload->>'endedAt'=p_ended_at
    and coalesce(e.payload->>'guestReadyAt','')=coalesce(p_guest_ready_at,'')
    and not exists (select 1 from gotab_webhook_events newer
      where newer.event_type=e.event_type and newer.target_id=e.target_id
      and newer.processed_at is null and newer.payload->>'endedAt'>p_ended_at)
  ) then return null; end if;
  insert into staff_push_deliveries(device_id,event_key,session_hash,claim_id,lease_until)
    values(p_device_id,p_event_key,p_session_hash,v_claim,now()+interval '2 minutes')
    on conflict(device_id,event_key,session_hash) do update
      set claim_id=v_claim,lease_until=now()+interval '2 minutes',attempts=staff_push_deliveries.attempts+1
      where staff_push_deliveries.sent_at is null and staff_push_deliveries.lease_until<=now()
        and staff_push_deliveries.next_attempt_at<=now()
    returning claim_id into v_result;
  return v_result;
end $$;

create function public.finish_staff_push_delivery(
  p_device_id uuid,p_event_key text,p_session_hash text,p_claim_id uuid,p_sent boolean
) returns void language sql security definer set search_path = public as $$
  update staff_push_deliveries set
    sent_at=case when p_sent then now() else null end,
    lease_until=now(),next_attempt_at=now()+interval '1 minute'
  where device_id=p_device_id and event_key=p_event_key and session_hash=p_session_hash
    and claim_id=p_claim_id and sent_at is null;
$$;
revoke all on function public.claim_staff_push_delivery(uuid,text,text,uuid,text,text) from public,anon,authenticated;
revoke all on function public.finish_staff_push_delivery(uuid,text,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_staff_push_delivery(uuid,text,text,uuid,text,text) to service_role;
grant execute on function public.finish_staff_push_delivery(uuid,text,text,uuid,boolean) to service_role;
revoke all on function public.register_staff_push_device(text,text,text,text,timestamptz,text) from public,anon,authenticated;
revoke all on function public.revoke_staff_push_session(text,timestamptz) from public,anon,authenticated;
grant execute on function public.register_staff_push_device(text,text,text,text,timestamptz,text) to service_role;
grant execute on function public.revoke_staff_push_session(text,timestamptz) to service_role;
