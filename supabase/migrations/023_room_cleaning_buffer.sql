begin;
-- Shared by the booking locks, transfer guards and staff override checks.
create or replace function public.room_cleaning_buffer()
returns interval language sql immutable parallel safe set search_path = pg_catalog
as $$ select interval '15 minutes' $$;

revoke all on function public.room_cleaning_buffer() from public, anon, authenticated;
grant execute on function public.room_cleaning_buffer() to service_role;

-- Preserve each installed function's locking, audit and override logic. Replace
-- only known turnover intervals and fail if a function's checks have drifted.
do $migration$
declare
  routine record;
  definition text;
  old_gap constant text := 'interval ''20 minutes''';
  new_gap constant text := 'public.room_cleaning_buffer()';
begin
  for routine in
    select p.oid, p.proname, expected.uses
    from pg_catalog.pg_proc p
    join (values
      ('create_reservation_if_available', 2),
      ('move_reservation_if_available', 2),
      ('move_reservation_if_available_v2', 2),
      ('guard_live_room_transfer', 3),
      ('claim_live_room_transfer', 3),
      ('finish_live_room_transfer', 1),
      ('guard_staff_early_start', 2),
      ('claim_staff_early_start', 3),
      ('apply_reservation_day_extension', 2),
      ('create_staff_reviewed_room_start', 2),
      ('claim_staff_early_start_reviewed', 3),
      ('create_staff_reviewed_block', 2)
    ) expected(name, uses) on p.proname = expected.name
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  loop
    definition := pg_catalog.pg_get_functiondef(routine.oid);
    if array_length(string_to_array(definition, new_gap), 1) = routine.uses + 1
       and strpos(definition, old_gap) = 0 then
      continue;
    end if;
    if array_length(string_to_array(definition, old_gap), 1) <> routine.uses + 1
       or strpos(definition, new_gap) > 0 then
      raise exception 'Unexpected cleaning checks in %', routine.proname;
    end if;
    execute replace(definition, old_gap, new_gap);
  end loop;
end;
$migration$;
commit;
