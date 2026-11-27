begin;
alter table public.assets add column product_category text not null default '임의 가구'
  check(length(trim(product_category)) between 1 and 80);
comment on column public.assets.product_category is 'Editable product category; defaults to 임의 가구 for unclassified assets.';

-- Preserve known categories from the newest saved workspace or generation settings.
with candidates as (
  select s.workspace_id,i.asset_id,s.settings#>>'{generationSettings,productCategory}' as category,
    coalesce(s.generated_at,h.created_at) as saved_at
  from public.generation_shots s join public.generation_shot_inputs i
    on i.workspace_id=s.workspace_id and i.shot_id=s.id and i.role='product'
  join public.generation_histories h on h.workspace_id=s.workspace_id and h.id=s.history_id
  union all
  select workspace_id,substring(state#>>'{snapshot,productImage}' from '^/api/assets/([0-9a-f-]{36})$')::uuid,
    state#>>'{snapshot,productCategory}',updated_at
  from public.work_revisions where state->>'kind'='workspace'
), latest as (
  select distinct on(workspace_id,asset_id) workspace_id,asset_id,trim(category) as category
  from candidates where asset_id is not null and length(trim(category)) between 1 and 80
  order by workspace_id,asset_id,saved_at desc,category
)
update public.assets a set product_category=l.category from latest l
where a.workspace_id=l.workspace_id and a.id=l.asset_id;

-- Update category in the same transaction as the workspace's version-checked save.
do $patch$
declare definition text;
 marker text := $old$    select id into found_session from public.editor_sessions$old$;
 replacement text := $new$    if p_data->>'kind'='studio_cut'
      and length(trim(p_data#>>'{state,productCategory}')) between 1 and 80 then
      update public.assets set product_category=trim(p_data#>>'{state,productCategory}')
      where workspace_id=p_workspace and status='ready' and deleted_at is null
        and mime_type like 'image/%'
        and id=substring(p_data#>>'{state,productImage}' from '^/api/assets/([0-9a-f-]{36})$')::uuid;
    end if;
    select id into found_session from public.editor_sessions$new$;
begin
 select replace(pg_get_functiondef('studio_private.studio_commit_20261125(uuid,uuid,text,jsonb)'::regprocedure),chr(13),'') into definition;
 if position(marker in definition)=0 or position('set product_category' in definition)>0 then
   raise exception 'Workspace RPC definition differs; refusing partial upgrade';
 end if;
 execute replace(definition,marker,replacement);
end $patch$;
notify pgrst,'reload schema';
commit;
