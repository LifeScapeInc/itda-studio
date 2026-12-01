-- Evaluation checks look up the live shot of a generated asset
-- (workspace_id, asset_id, deleted_at is null) on every prepare request.
-- Without this index each lookup scans every shot in the workspace.
create index if not exists generation_shots_workspace_asset_idx
  on public.generation_shots (workspace_id, asset_id)
  where deleted_at is null;
