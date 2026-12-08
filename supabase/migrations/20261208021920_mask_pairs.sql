-- Mask collection of reference super-resolution: one image + mask pair per row.
-- Both files are assets (the mask is a grayscale PNG at the editor's mask resolution).
begin;
create table public.mask_pairs (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id),
 created_by uuid not null references public.users(id),
 name text not null check(length(trim(name)) between 1 and 300),
 side text not null check(side in ('target','reference')),
 image_asset_id uuid not null,
 mask_asset_id uuid not null,
 mask_width integer not null check(mask_width>0),
 mask_height integer not null check(mask_height>0),
 created_at timestamptz not null default now(),
 deleted_at timestamptz,
 unique(workspace_id,id),
 foreign key(workspace_id,image_asset_id) references public.assets(workspace_id,id),
 foreign key(workspace_id,mask_asset_id) references public.assets(workspace_id,id)
);
create index mask_pairs_workspace_created_idx on public.mask_pairs(workspace_id,created_at desc) where deleted_at is null;
alter table public.mask_pairs enable row level security;
revoke all on public.mask_pairs from anon,authenticated;
grant select on public.mask_pairs to authenticated;
grant all on public.mask_pairs to service_role;
create policy read_workspace on public.mask_pairs for select to authenticated using(studio_private.is_member(workspace_id));
commit;
