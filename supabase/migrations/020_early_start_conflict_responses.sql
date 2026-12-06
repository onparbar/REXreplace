begin;
-- Business-rule rejections are not serialization failures. PostgREST may retry
-- SQLSTATE 40001 indefinitely instead of returning the warning to staff.
do $$
declare definition text;
begin
  select pg_get_functiondef('public.claim_staff_early_start_reviewed(uuid,timestamptz,text,jsonb)'::regprocedure) into definition;
  execute replace(definition, '''40001''', '''PT409''');
end $$;
notify pgrst,'reload schema';
commit;
