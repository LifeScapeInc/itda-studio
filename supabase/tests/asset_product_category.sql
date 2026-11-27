-- Uses an existing active image, but rolls all test writes back.
begin;
do $$
declare ws uuid; owner_id uuid; image_id uuid; work_id uuid:=gen_random_uuid(); revision_id uuid:=gen_random_uuid(); payload jsonb;
begin
 select a.workspace_id,m.user_id,a.id into ws,owner_id,image_id
 from public.assets a join public.workspace_members m on m.workspace_id=a.workspace_id
 join public.workspaces w on w.id=a.workspace_id
 where a.status='ready' and a.deleted_at is null and a.mime_type like 'image/%'
   and m.role='owner' and w.deleted_at is null limit 1;
 if image_id is null then raise exception 'Test requires an active image'; end if;
 payload:=jsonb_build_object('id',work_id,'work_id',work_id,'revision_id',revision_id,
   'kind','studio_cut','title','category transaction test','expected_version',0,
   'state',jsonb_build_object('productImage','/api/assets/'||image_id,'productCategory','검증 범주'),
   'assets',jsonb_build_array(image_id));
 perform public.studio_commit(ws,owner_id,'workspace',payload);
 if (select product_category from public.assets where id=image_id)<>'검증 범주' then
   raise exception 'Workspace save did not update asset category';
 end if;
 begin
   perform public.studio_commit(ws,owner_id,'workspace',jsonb_set(payload,'{state,productCategory}','"오래된 범주"'));
   raise exception 'Stale save was accepted';
 exception when serialization_failure then null;
 end;
 if (select product_category from public.assets where id=image_id)<>'검증 범주' then
   raise exception 'Stale save changed category';
 end if;
end $$;
rollback;
select 'PASS: category save and stale-write rejection; test data rolled back' as result;
