-- Confirms the evaluation lookup can use the partial asset index; read-only.
begin;
do $$
begin
  if not exists(
    select 1 from pg_indexes
    where schemaname='public' and tablename='generation_shots'
      and indexname='generation_shots_workspace_asset_idx'
      and indexdef like '%(workspace_id, asset_id)%'
      and indexdef like '%deleted_at IS NULL%'
  ) then
    raise exception 'generation_shots_workspace_asset_idx is missing';
  end if;
end $$;
rollback;
