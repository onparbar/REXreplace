-- A turnover generator can replay an already cleaned event. Preserve the original
-- audit entry and let staff resolve that replay without a duplicate-key failure.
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
      (a.payload->>'guestReadyAt')::timestamptz,now(),ids)
    on conflict(source_alert_id,ended_at) do nothing;
  if not found and not exists(select 1 from room_cleaning_log
    where source_alert_id=a.id and ended_at=(a.payload->>'endedAt')::timestamptz
      and resource_code=a.target_id) then
    raise exception 'room_cleaning_alert_changed';
  end if;
  update gotab_webhook_events set processed_at=now(),processing_error=null where id=any(ids) and processed_at is null;
  return true;
end $$;
revoke all on function public.complete_room_cleaning(uuid,text) from public,anon,authenticated;
grant execute on function public.complete_room_cleaning(uuid,text) to service_role;

-- Protect against stale/overlapping application versions reopening the same
-- turnover. Compare timestamptz values so alternate ISO strings remain equivalent.
create or replace function public.keep_completed_room_cleaning_resolved()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare turnover_end timestamptz; prior_cleaned_at timestamptz;
begin
  if new.event_type <> 'karaoke_room_cleaning_required' or new.processed_at is not null then
    return new;
  end if;
  begin
    turnover_end := (new.payload->>'endedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    return new;
  end;
  select cleaned_at into prior_cleaned_at from room_cleaning_log
    where source_alert_id=new.id and ended_at=turnover_end and resource_code=new.target_id;
  if found then
    new.processed_at := prior_cleaned_at;
    new.processing_error := null;
  end if;
  return new;
end $$;
revoke all on function public.keep_completed_room_cleaning_resolved() from public,anon,authenticated;

create or replace trigger keep_completed_room_cleaning_resolved
  before insert or update on public.gotab_webhook_events
  for each row
  when (new.event_type='karaoke_room_cleaning_required' and new.processed_at is null)
  execute function public.keep_completed_room_cleaning_resolved();

-- Reconcile preexisting replays through the same exact-end/resource guard. New
-- turnovers and malformed payloads stay unresolved; no audit rows are changed.
update public.gotab_webhook_events as event
  set processed_at=event.processed_at
  where event.event_type='karaoke_room_cleaning_required' and event.processed_at is null
    and exists(select 1 from public.room_cleaning_log as log
      where log.source_alert_id=event.id and log.resource_code=event.target_id);
