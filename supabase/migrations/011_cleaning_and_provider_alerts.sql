create table public.room_cleaning_log (
  id uuid primary key default gen_random_uuid(),
  source_alert_id uuid not null,
  resource_code text not null,
  employee_name text not null check (length(employee_name) between 2 and 100),
  ended_at timestamptz not null,
  guest_ready_at timestamptz,
  cleaned_at timestamptz not null default now(),
  resolved_alert_ids uuid[] not null,
  unique(source_alert_id, ended_at),
  check (cleaned_at >= ended_at),
  check (guest_ready_at is null or guest_ready_at <= cleaned_at)
);
create index room_cleaning_log_cleaned_idx on public.room_cleaning_log(cleaned_at desc);
alter table public.room_cleaning_log enable row level security;
revoke all on public.room_cleaning_log from public, anon, authenticated;
grant select on public.room_cleaning_log to service_role;

create or replace function public.complete_room_cleaning(p_alert_id uuid, p_employee_name text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.gotab_webhook_events; current_end timestamptz; ids uuid[];
begin
  if length(trim(p_employee_name)) not between 2 and 100 then
    raise exception 'employee_identity_required';
  end if;
  select * into a from gotab_webhook_events where id=p_alert_id and event_type='karaoke_room_cleaning_required';
  if a.id is null then raise exception 'cleaning_alert_not_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(a.target_id,0));
  select * into a from gotab_webhook_events where id=p_alert_id for update;
  if a.processed_at is not null then return false; end if;
  if (a.payload->>'endedAt')::timestamptz > now() then raise exception 'room_not_finished'; end if;
  perform 1 from gotab_webhook_events where event_type='karaoke_room_cleaning_required'
    and target_id=a.target_id and processed_at is null for update;
  select max((payload->>'endedAt')::timestamptz),array_agg(id) into current_end,ids
    from gotab_webhook_events where event_type='karaoke_room_cleaning_required' and target_id=a.target_id and processed_at is null;
  if current_end > (a.payload->>'endedAt')::timestamptz then raise exception 'room_cleaning_alert_changed'; end if;
  insert into room_cleaning_log(source_alert_id,resource_code,employee_name,ended_at,guest_ready_at,cleaned_at,resolved_alert_ids)
    values(a.id,a.target_id,trim(p_employee_name),(a.payload->>'endedAt')::timestamptz,
      (a.payload->>'guestReadyAt')::timestamptz,now(),ids);
  update gotab_webhook_events set processed_at=now(),processing_error=null where id=any(ids) and processed_at is null;
  return true;
end $$;
revoke all on function public.complete_room_cleaning(uuid,text) from public,anon,authenticated;
grant execute on function public.complete_room_cleaning(uuid,text) to service_role;

create table public.provider_incident_alerts (
  service text primary key,
  claim_id uuid not null,
  issue text not null,
  claimed_at timestamptz not null,
  next_alert_at timestamptz not null,
  sms_sent boolean not null default false
);
alter table public.provider_incident_alerts enable row level security;
revoke all on public.provider_incident_alerts from public,anon,authenticated;
grant select,update on public.provider_incident_alerts to service_role;

create or replace function public.claim_singa_incident_alert(p_issue text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare claimed uuid;
begin
  insert into provider_incident_alerts(service,claim_id,issue,claimed_at,next_alert_at)
    values('singa',gen_random_uuid(),left(p_issue,100),now(),now()+interval '1 hour')
    on conflict(service) do update set claim_id=excluded.claim_id,issue=excluded.issue,
      claimed_at=excluded.claimed_at,next_alert_at=excluded.next_alert_at,sms_sent=false
    where provider_incident_alerts.next_alert_at<=now()
    returning claim_id into claimed;
  return claimed;
end $$;
revoke all on function public.claim_singa_incident_alert(text) from public,anon,authenticated;
grant execute on function public.claim_singa_incident_alert(text) to service_role;
