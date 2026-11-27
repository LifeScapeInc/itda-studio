-- Persist the latest technical quality result with history, preserving other metrics.
begin;
do $patch$
declare definition text;
 marker text := $old$      if item->>'asset_id' is not null then$old$;
 replacement text := $new$      if item->'technical_evaluation' is not null and item->'technical_evaluation'<>'null'::jsonb then
        input:=item->'technical_evaluation';
        insert into public.image_evaluations(workspace_id,asset_id,tq_status,tq,tq_version,tq_reason)
        values(p_workspace,(item->>'asset_id')::uuid,input->>'status',
          (input->>'score')::numeric,input->>'model_version',input->>'reason')
        on conflict(workspace_id,asset_id) do update set tq_status=excluded.tq_status,
          tq=excluded.tq,tq_version=excluded.tq_version,tq_reason=excluded.tq_reason,evaluated_at=now()
        where (public.image_evaluations.tq_status,public.image_evaluations.tq,public.image_evaluations.tq_version,public.image_evaluations.tq_reason)
          is distinct from (excluded.tq_status,excluded.tq,excluded.tq_version,excluded.tq_reason);
      end if;
      if item->>'asset_id' is not null then$new$;
begin
 select replace(pg_get_functiondef('studio_private.studio_commit_20261125(uuid,uuid,text,jsonb)'::regprocedure),chr(13),'') into definition;
 if position(marker in definition)=0 then raise exception 'History RPC definition differs; refusing partial upgrade'; end if;
 if position('technical_evaluation' in definition)>0 then raise exception 'Technical evaluation already installed'; end if;
 execute replace(definition,marker,replacement);
end $patch$;
commit;
