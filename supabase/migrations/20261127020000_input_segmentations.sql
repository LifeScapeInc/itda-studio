begin;
create table public.input_segmentations (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id),
 original_asset_id uuid not null,
 category text not null check(length(trim(category)) between 1 and 80),
 method text not null check(method in ('mobile_sam','rembg')),
 pipeline_version text not null,
 status text not null check(status in ('processing','ready','failed')),
 segmented_asset_id uuid,
 run_id uuid not null default gen_random_uuid(),
 lease_until timestamptz,
 error text,
 updated_at timestamptz not null default now(),
 unique(workspace_id,id),
 unique(workspace_id,original_asset_id,category,method,pipeline_version),
 foreign key(workspace_id,original_asset_id) references public.assets(workspace_id,id),
 foreign key(workspace_id,segmented_asset_id) references public.assets(workspace_id,id),
 check(status<>'ready' or segmented_asset_id is not null)
);
alter table public.assets add column input_segmentation_asset_id uuid,
 add foreign key(workspace_id,input_segmentation_asset_id) references public.assets(workspace_id,id);
alter table public.input_segmentations enable row level security;
revoke all on public.input_segmentations from anon,authenticated;
grant select on public.input_segmentations to authenticated;
grant all on public.input_segmentations to service_role;
create policy read_workspace on public.input_segmentations for select to authenticated using(studio_private.is_member(workspace_id));

create function public.studio_claim_input_segmentation(p_workspace uuid,p_owner uuid,p_original uuid,p_category text,p_method text,p_version text)
returns jsonb language plpgsql set search_path='' as $$
declare c public.input_segmentations;
begin
 perform studio_private.require_brandfit_scope(p_workspace,p_owner);
 if p_category is null or length(trim(p_category)) not between 1 and 80 or p_method not in ('mobile_sam','rembg') or p_method is null or nullif(trim(p_version),'') is null then
   raise exception 'Invalid segmentation configuration' using errcode='22023';
 end if;
 if not exists(select 1 from public.assets where workspace_id=p_workspace and id=p_original and status='ready' and deleted_at is null and mime_type like 'image/%') then
   raise exception 'Original image not found' using errcode='23503';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||p_original::text||trim(p_category)||p_method||p_version,0));
 select * into c from public.input_segmentations where workspace_id=p_workspace and original_asset_id=p_original and category=trim(p_category) and method=p_method and pipeline_version=p_version for update;
 if found then
   if (c.status='ready' and exists(select 1 from public.assets where workspace_id=p_workspace and id=c.segmented_asset_id and status='ready' and deleted_at is null))
      or (c.status='processing' and c.lease_until>now()) then
     return to_jsonb(c)||jsonb_build_object('started',false);
   end if;
   update public.input_segmentations set status='processing',segmented_asset_id=null,run_id=gen_random_uuid(),lease_until=now()+interval '4 minutes',error=null,updated_at=now() where id=c.id returning * into c;
 else
   insert into public.input_segmentations(workspace_id,original_asset_id,category,method,pipeline_version,status,lease_until)
   values(p_workspace,p_original,trim(p_category),p_method,p_version,'processing',now()+interval '4 minutes') returning * into c;
 end if;
 return to_jsonb(c)||jsonb_build_object('started',true);
end $$;

create function public.studio_finish_input_segmentation(p_workspace uuid,p_owner uuid,p_id uuid,p_run uuid,p_asset uuid,p_error text default null)
returns boolean language plpgsql set search_path='' as $$
begin
 perform studio_private.require_brandfit_scope(p_workspace,p_owner);
 if p_asset is not null and not exists(select 1 from public.assets where workspace_id=p_workspace and id=p_asset and status='ready' and deleted_at is null and mime_type='image/png') then
   raise exception 'Segmented PNG not found' using errcode='23503';
 end if;
 update public.input_segmentations set status=case when p_asset is null then 'failed' else 'ready' end,
   segmented_asset_id=p_asset,error=case when p_asset is null then coalesce(p_error,'Segmentation failed') else null end,lease_until=null,updated_at=now()
 where workspace_id=p_workspace and id=p_id and run_id=p_run and status='processing';
 return found;
end $$;

create function public.studio_link_input_segmentation(p_workspace uuid,p_owner uuid,p_generated uuid,p_cache uuid)
returns void language plpgsql set search_path='' as $$
declare c public.input_segmentations;
begin
 perform studio_private.require_brandfit_scope(p_workspace,p_owner);
 select * into c from public.input_segmentations where workspace_id=p_workspace and id=p_cache and status='ready';
 if not found or not exists(
   select 1 from public.generation_shots s join public.generation_shot_inputs i on i.workspace_id=s.workspace_id and i.shot_id=s.id
   where s.workspace_id=p_workspace and s.asset_id=p_generated and s.deleted_at is null and i.role='product' and i.asset_id=c.original_asset_id
 ) then raise exception 'Saved generation input does not match' using errcode='23503'; end if;
 update public.assets set input_segmentation_asset_id=c.segmented_asset_id
 where workspace_id=p_workspace and id=p_generated and status='ready' and deleted_at is null;
 if not found then raise exception 'Generated image not found' using errcode='23503'; end if;
end $$;
revoke all on function public.studio_claim_input_segmentation(uuid,uuid,uuid,text,text,text),public.studio_finish_input_segmentation(uuid,uuid,uuid,uuid,uuid,text),public.studio_link_input_segmentation(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.studio_claim_input_segmentation(uuid,uuid,uuid,text,text,text),public.studio_finish_input_segmentation(uuid,uuid,uuid,uuid,uuid,text),public.studio_link_input_segmentation(uuid,uuid,uuid,uuid) to service_role;
comment on column public.assets.input_segmentation_asset_id is 'Generated result points to the shared alpha-preserving PNG of its original product.';
notify pgrst,'reload schema';
commit;
