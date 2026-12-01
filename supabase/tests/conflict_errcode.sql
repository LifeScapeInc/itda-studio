-- Application conflicts must not use SQLSTATE 40001, which PostgREST retries forever.
begin;
do $$
begin
  if exists(
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'studio_private') and p.prosrc like '%40001%'
  ) then
    raise exception 'A studio function still raises SQLSTATE 40001';
  end if;
end $$;
rollback;
