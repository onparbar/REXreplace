begin;

alter table public.reservations add column if not exists staff_notes text
  check (char_length(staff_notes) <= 2000);
comment on column public.reservations.staff_notes is
  'Internal staff notes, separate from payment/check-in metadata; not returned by customer APIs.';

-- Keep creation and its optional notes in the same transaction/room lock.
create or replace function public.create_reservation_with_staff_notes(
  p_reservation jsonb, p_exclude_reservation_id uuid default null
)
returns public.reservations language plpgsql security definer
set search_path = public, pg_temp as $$
declare r public.reservations;
begin
  r := public.create_reservation_if_available(p_reservation, p_exclude_reservation_id);
  update public.reservations set staff_notes = nullif(trim(p_reservation->>'staff_notes'), '')
    where id = r.id returning * into r;
  return r;
end $$;
revoke all on function public.create_reservation_with_staff_notes(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_reservation_with_staff_notes(jsonb, uuid) to service_role;

-- A paid customer replacement must not discard internal notes on the old block.
create or replace function public.finalize_paid_reservation_replacement(
  p_replacement_id uuid, p_previous_id uuid, p_note text
)
returns public.reservations language plpgsql security definer
set search_path = public, pg_temp as $$
declare r public.reservations; previous_notes text;
begin
  select staff_notes into previous_notes from public.reservations where id = p_previous_id for update;
  delete from public.reservations where id = p_previous_id;
  update public.reservations set notes = p_note, gotab_sync_status = 'modification_paid',
    staff_notes = coalesce(staff_notes, previous_notes)
    where id = p_replacement_id returning * into r;
  if r.id is null then
    raise exception using errcode = 'P0002', message = 'replacement_not_found';
  end if;
  return r;
end $$;

notify pgrst, 'reload schema';
commit;
