-- Saves, lists and soft-deletes a mask pair; every write is rolled back.
begin;
do $$
declare ws uuid; owner_id uuid; image_id uuid:=gen_random_uuid(); mask_id uuid:=gen_random_uuid(); pair_id uuid;
begin
 select workspace_id,user_id into ws,owner_id from public.workspace_members where role='owner' limit 1;
 if ws is null then raise exception 'Test requires a workspace owner'; end if;
 insert into public.assets(id,workspace_id,created_by,bucket,object_key,filename,mime_type,status) values
  (image_id,ws,owner_id,'test','mask-pair-test/'||image_id,'image.png','image/png','ready'),
  (mask_id,ws,owner_id,'test','mask-pair-test/'||mask_id,'mask.png','image/png','ready');
 insert into public.mask_pairs(workspace_id,created_by,name,side,image_asset_id,mask_asset_id,mask_width,mask_height)
 values(ws,owner_id,'검증 마스크','reference',image_id,mask_id,1024,768) returning id into pair_id;
 if not exists(select 1 from public.mask_pairs where workspace_id=ws and id=pair_id and deleted_at is null) then raise exception 'Pair was not saved'; end if;
 begin
   insert into public.mask_pairs(workspace_id,created_by,name,side,image_asset_id,mask_asset_id,mask_width,mask_height)
   values(ws,owner_id,'잘못된 쪽','other',image_id,mask_id,1,1);
   raise exception 'Invalid side was accepted';
 exception when check_violation then null;
 end;
 begin
   insert into public.mask_pairs(workspace_id,created_by,name,side,image_asset_id,mask_asset_id,mask_width,mask_height)
   values(ws,owner_id,'없는 파일','target',gen_random_uuid(),mask_id,1,1);
   raise exception 'Missing asset was accepted';
 exception when foreign_key_violation then null;
 end;
 update public.mask_pairs set deleted_at=now() where id=pair_id;
 if exists(select 1 from public.mask_pairs where id=pair_id and deleted_at is null) then raise exception 'Pair was not deleted'; end if;
 if has_table_privilege('authenticated','public.mask_pairs','INSERT') then raise exception 'Unsafe client permission'; end if;
end $$;
rollback;
