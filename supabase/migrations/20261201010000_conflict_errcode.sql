-- PostgREST retries a whole transaction when it fails with SQLSTATE 40001
-- (serialization_failure). Our optimistic-version checks raised 40001 for
-- application conflicts ("Workspace changed", "Brand changed", ...), which can
-- never succeed on retry, so PostgREST looped forever on the same request,
-- held pool connections and advisory locks, and starved every other API call.
-- Raise a PostgREST custom code instead: PT409 is returned as HTTP 409 once.
do $$
declare
  fn regprocedure;
  definition text;
begin
  for fn in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'studio_private')
      and p.prokind = 'f'
      and p.prosrc like '%errcode=''40001''%'
  loop
    definition := replace(pg_get_functiondef(fn), 'errcode=''40001''', 'errcode=''PT409''');
    execute definition;
  end loop;
  if exists(
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'studio_private') and p.prosrc like '%40001%'
  ) then
    raise exception 'A function still raises SQLSTATE 40001';
  end if;
end $$;
