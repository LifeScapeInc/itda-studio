-- Shares a temporary PNG between existing results; every write is rolled back.
begin;
do $$
declare ws uuid; owner_id uuid; original_id uuid; results uuid[]; segmented_id uuid:=gen_random_uuid(); claim jsonb; first_run uuid; again jsonb;
begin
 select s.workspace_id,i.asset_id,array_agg(distinct s.asset_id) into ws,original_id,results
 from public.generation_shots s join public.generation_shot_inputs i on i.workspace_id=s.workspace_id and i.shot_id=s.id and i.role='product'
 join public.assets a on a.workspace_id=s.workspace_id and a.id=i.asset_id
 where s.deleted_at is null and s.asset_id is not null and a.status='ready' and a.deleted_at is null
 group by s.workspace_id,i.asset_id having count(distinct s.asset_id)>=2 limit 1;
 if original_id is null then raise exception 'Test requires two saved results for one original'; end if;
 select user_id into owner_id from public.workspace_members where workspace_id=ws and role='owner' limit 1;
 insert into public.assets(id,workspace_id,created_by,bucket,object_key,filename,mime_type,status)
 values(segmented_id,ws,owner_id,'test','segmentation-test/'||segmented_id,'segmented.png','image/png','ready');
 claim:=public.studio_claim_input_segmentation(ws,owner_id,original_id,'검증 범주','mobile_sam','test-'||segmented_id);
 first_run:=(claim->>'run_id')::uuid;
 if not (claim->>'started')::boolean then raise exception 'Initial job did not start'; end if;
 again:=public.studio_claim_input_segmentation(ws,owner_id,original_id,'검증 범주','mobile_sam','test-'||segmented_id);
 if (again->>'started')::boolean or again->>'id'<>claim->>'id' then raise exception 'Duplicate segmentation started'; end if;
 update public.input_segmentations set lease_until=now()-interval '1 second' where id=(claim->>'id')::uuid;
 again:=public.studio_claim_input_segmentation(ws,owner_id,original_id,'검증 범주','mobile_sam','test-'||segmented_id);
 if not (again->>'started')::boolean or (again->>'run_id')::uuid=first_run then raise exception 'Expired run was not reclaimed'; end if;
 if public.studio_finish_input_segmentation(ws,owner_id,(claim->>'id')::uuid,first_run,segmented_id) then raise exception 'Stale worker overwrote current job'; end if;
 if not public.studio_finish_input_segmentation(ws,owner_id,(again->>'id')::uuid,(again->>'run_id')::uuid,segmented_id) then raise exception 'Completion failed'; end if;
 perform public.studio_link_input_segmentation(ws,owner_id,results[1],(again->>'id')::uuid);
 perform public.studio_link_input_segmentation(ws,owner_id,results[2],(again->>'id')::uuid);
 if (select count(*) from public.assets where id=any(results[1:2]) and input_segmentation_asset_id=segmented_id)<>2 then raise exception 'Results do not share segmented PNG'; end if;
 claim:=public.studio_claim_input_segmentation(ws,owner_id,original_id,'검증 범주','mobile_sam','test-'||segmented_id);
 if (claim->>'started')::boolean or claim->>'status'<>'ready' then raise exception 'Ready PNG was not reused'; end if;
 if has_function_privilege('authenticated','public.studio_link_input_segmentation(uuid,uuid,uuid,uuid)','EXECUTE') then raise exception 'Unsafe client permission'; end if;
end $$;
rollback;
select 'PASS: shared PNG, job deduplication, lease recovery, stale worker rejection and permissions; rolled back' as result;
