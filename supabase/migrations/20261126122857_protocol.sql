create function timegap_private.resolve_steps(def jsonb, group_id text, activity_order text, anchor_order text, media_order text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 result jsonb; seq jsonb; pair jsonb; a_pos int; b_pos int; a_step jsonb; b_step jsonb;
 step jsonb; targets jsonb; target jsonb; ordinal int; expanded jsonb:='[]'; base_id text; media_slot int:=0;
begin
 if group_id is not null then
  select g->'sequence' into strict seq from jsonb_array_elements(def->'groups') g where g->>'id'=group_id;
  select jsonb_agg(x.step order by o.ordinal) into result
  from jsonb_array_elements_text(seq) with ordinality o(id,ordinal)
  join jsonb_array_elements(def->'steps') x(step) on x.step->>'id'=o.id and x.step->>'enabled'='true';
 else
  select jsonb_agg(x.step order by x.ordinal) into result
  from jsonb_array_elements(def->'steps') with ordinality x(step,ordinal) where x.step->>'enabled'='true';
 end if;
 for pair in select value from jsonb_array_elements(def->'pairs') loop
  if (case when pair->>'kind'='activity' then activity_order else anchor_order end)='BA' then
   select (ordinal-1)::int, value into a_pos,a_step from jsonb_array_elements(result) with ordinality j(value,ordinal) where value->>'id'=pair->>'a';
   select (ordinal-1)::int, value into b_pos,b_step from jsonb_array_elements(result) with ordinality j(value,ordinal) where value->>'id'=pair->>'b';
   if a_pos is not null and b_pos is not null then result:=jsonb_set(jsonb_set(result,array[a_pos::text],b_step),array[b_pos::text],a_step); end if;
  end if;
 end loop;
 for step in select value from jsonb_array_elements(result) loop
  if step ? 'playlists' then
   step:=step||jsonb_build_object('playlist',step->'playlists'->(case when media_order='BA' then 1-media_slot else media_slot end));
   media_slot:=1-media_slot;
  end if;
  if step->>'type'='time_calibration' and jsonb_array_length(coalesce(step->'targets_ms','[]'))>0 then
   targets:=step->'targets_ms'; base_id:=step->>'id';
   for target,ordinal in select value, ordinality::int from jsonb_array_elements(targets) with ordinality loop
    if ordinal>1 and coalesce((step->>'break_ms')::int,0)>0 then
     expanded:=expanded||jsonb_build_array(jsonb_build_object('id',base_id||'--'||ordinal||'--rest','title','休息片刻',
       'instruction','','enabled',true,'type','break','minimum_ms',step->'break_ms'));
    end if;
    expanded:=expanded||jsonb_build_array((step-'targets_ms')||jsonb_build_object('target_ms',target,'id',case when ordinal=1 then base_id else base_id||'--'||ordinal end));
   end loop;
  else expanded:=expanded||jsonb_build_array(step);
  end if;
 end loop;
 return expanded;
end $$;

create function timegap_private.validate_questions(items jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare q jsonb; previous jsonb:='[]'; opt jsonb; kind text;
begin
 if coalesce(jsonb_typeof(items),'')<>'array' or jsonb_array_length(items) not between 1 and 60 then raise exception 'invalid_questions'; end if;
 for q in select value from jsonb_array_elements(items) loop
  kind:=coalesce(q->>'type','');
  if coalesce(q->>'id','') !~ '^[a-zA-Z0-9_-]{1,64}$' or length(trim(coalesce(q->>'text',''))) not between 1 and 500
   or coalesce((q->>'version')::int,0)<1 or kind not in ('single','multiple','scale5','scale7','number','time','text')
   or exists(select 1 from jsonb_array_elements(previous) k where k->>'id'=q->>'id')
  then raise exception 'invalid_question_definition'; end if;
  if kind in ('single','multiple','scale5','scale7') then
   if coalesce(jsonb_array_length(q->'options'),0) not between 2 and 25 or
    (select count(distinct value->>'id') from jsonb_array_elements(q->'options'))<>jsonb_array_length(q->'options')
   then raise exception 'invalid_question_options'; end if;
   for opt in select value from jsonb_array_elements(q->'options') loop
    if coalesce(opt->>'id','') !~ '^[a-zA-Z0-9_-]{1,64}$' or length(trim(coalesce(opt->>'label',''))) not between 1 and 200
    then raise exception 'invalid_question_option'; end if;
   end loop;
  end if;
  if q ? 'when' and not exists(
   select 1 from jsonb_array_elements(previous) k cross join lateral jsonb_array_elements(k->'options') o
   where k->>'id'=q#>>'{when,question}' and o->>'id'=q#>>'{when,equals}'
  ) then raise exception 'invalid_question_branch'; end if;
  previous:=previous||jsonb_build_array(q);
 end loop;
end $$;

create function timegap_private.validate_protocol(def jsonb, env text, study uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s jsonb; p jsonb; v jsonb; g jsonb; flow jsonb; pair jsonb; first_step jsonb; second_step jsonb;
 step_type text; group_id text; ao text; io text; prior text[]; ref text; n int; v_count int; ref_count int;
 groups boolean:=coalesce((def#>>'{randomization,groups}')::boolean,false);
 session_max numeric:=coalesce((def->>'maximum_session_ms')::numeric,0);
begin
 foreach ref in array array['summary','contact','consent_copy','consent_version','withdrawal','retention','approval_reference'] loop
  if length(trim(coalesce(def->>ref,''))) not between 1 and 12000 then raise exception 'missing_protocol_field:%',ref; end if;
 end loop;
 if session_max not between 1000 and 14400000 or jsonb_array_length(def->'steps') not between 1 and 60 then raise exception 'invalid_protocol_limit'; end if;
 if env='formal' and (not groups or def->>'verified_devices' is distinct from 'true') then raise exception 'formal_gate'; end if;
 if groups and (jsonb_array_length(def->'groups')<>3 or (select count(distinct value->>'id') from jsonb_array_elements(def->'groups'))<>3) then raise exception 'three_groups_required'; end if;
 for g in select value from jsonb_array_elements(def->'groups') where groups loop
  if coalesce(g->>'id','') !~ '^[a-zA-Z0-9_-]{1,64}$' or trim(coalesce(g->>'condition',''))='' or
     jsonb_array_length(g->'sequence')=0 or exists(
      select 1 from jsonb_array_elements_text(g->'sequence') ids(id)
      where not exists(select 1 from jsonb_array_elements(def->'steps') js where js->>'id'=ids.id and js->>'enabled'='true')
     ) or (select count(distinct value) from jsonb_array_elements_text(g->'sequence'))<>jsonb_array_length(g->'sequence')
  then raise exception 'invalid_group'; end if;
 end loop;
 if (select count(distinct value->>'id') from jsonb_array_elements(def->'steps'))<>jsonb_array_length(def->'steps') then raise exception 'duplicate_step'; end if;
 for s in select value from jsonb_array_elements(def->'steps') where value->>'enabled'='true' loop
  step_type:=s->>'type';
  if coalesce(s->>'id','') !~ '^[a-zA-Z0-9_-]{1,64}$' or trim(coalesce(s->>'title',''))='' then raise exception 'invalid_step'; end if;
  if coalesce(step_type,'') not in ('information','consent','time_calibration','video_exposure','time_estimation','task_prediction',
   'subjective_rating','autonomous_stop','time_anchor','survey','break','completion') then raise exception 'adapter_not_approved:%',step_type; end if;
  if step_type in ('video_exposure','autonomous_stop','time_anchor','time_calibration') and
    coalesce((s->>'maximum_ms')::numeric,0) not between 1 and session_max then raise exception 'missing_safety_cap'; end if;
  if step_type='time_calibration' then
   if jsonb_array_length(coalesce(s->'targets_ms',jsonb_build_array(s->'target_ms'))) not between 1 and 25 or exists(
     select 1 from jsonb_array_elements_text(coalesce(s->'targets_ms',jsonb_build_array(s->'target_ms'))) as j(value)
     where coalesce(value::numeric,0)<=0 or value::numeric >= (s->>'maximum_ms')::numeric
   ) then raise exception 'invalid_calibration_targets'; end if;
  end if;
  if step_type='video_exposure' and (coalesce((s->>'fixed_ms')::numeric,0)<1 or (s->>'fixed_ms')::numeric>=(s->>'maximum_ms')::numeric)
    then raise exception 'invalid_exposure'; end if;
  if step_type in ('autonomous_stop','time_anchor') and
     (coalesce((s->>'planned_ms')::numeric,0)<=0 or (s->>'planned_ms')::numeric>=(s->>'maximum_ms')::numeric or
      coalesce((s->>'tolerance_ms')::numeric,-1)<0) then raise exception 'invalid_stop_plan'; end if;
  if step_type='time_anchor' and (
     coalesce((s#>>'{anchor,start_ms}')::numeric,-1)<0 or coalesce((s#>>'{anchor,wait_ms}')::numeric,0)<=0 or
     coalesce((s#>>'{anchor,end_ms}')::numeric,-1)<(s#>>'{anchor,start_ms}')::numeric or
     (s#>>'{anchor,end_ms}')::numeric>=(s->>'maximum_ms')::numeric or
     coalesce(s#>>'{anchor,fallback}','')<>'none' or trim(coalesce(s#>>'{anchor,copy}',''))='' or
     coalesce(jsonb_array_length(s#>'{anchor,boundaries}'),0)=0 or
     exists(select 1 from jsonb_array_elements_text(s#>'{anchor,boundaries}') b where b not in ('next','ended'))
   ) then raise exception 'invalid_anchor'; end if;
  if step_type='time_estimation' then
   ref_count:=coalesce(jsonb_array_length(s->'measure'),0);
   if not (ref_count=2 or (env='pilot' and ref_count=1 and s->>'technical_pilot'='true')) or
      (select count(distinct value) from jsonb_array_elements_text(s->'measure'))<>ref_count then raise exception 'estimation_requires_two_activities'; end if;
   if exists(select 1 from jsonb_array_elements_text(s->'measure') j(id) where
    not exists(select 1 from jsonb_array_elements(def->'steps') k where k->>'id'=j.id and k->>'type' in ('video_exposure','interactive_activity')))
   then raise exception 'invalid_estimation_reference'; end if;
   if not exists(select 1 from jsonb_array_elements(def->'steps') k where k->>'type'='video_exposure' and s->'measure' ? (k->>'id'))
     or (ref_count=2 and not exists(select 1 from jsonb_array_elements(def->'steps') k where k->>'type'='interactive_activity'
         and s->'measure' ? (k->>'id'))) then raise exception 'requires_video_and_registered_activity'; end if;
  end if;
  if env='formal' and step_type='time_anchor' and (def#>>'{randomization,intervention}' is distinct from 'true' or not exists(
   select 1 from jsonb_array_elements(def->'pairs') k where k->>'kind'='intervention' and s->>'id' in (k->>'a',k->>'b')
  )) then raise exception 'formal_intervention_pair_required'; end if;
  if step_type='survey' or s ? 'questions' then
   perform timegap_private.validate_questions(s->'questions');
  end if;
  if step_type='subjective_rating' and coalesce(jsonb_array_length(s->'measure'),0) not between 1 and 2 then raise exception 'missing_rating_reference'; end if;
  if step_type='break' and coalesce((s->>'minimum_ms')::numeric,0) not between 0 and session_max then raise exception 'invalid_break'; end if;
  if step_type in ('video_exposure','autonomous_stop','time_anchor') then
   if coalesce(s->>'reference','') not in ('elapsed_ms','effective_ms','active_ms') then raise exception 'missing_time_reference'; end if;
   for ref in select value from jsonb_array_elements_text(coalesce(s->'playlists',jsonb_build_array(s->'playlist'))) loop
    select x into p from jsonb_array_elements(def->'playlists') x where x->>'id'=ref;
    if coalesce(jsonb_array_length(p->'videos'),0) not between 1 and 100 then raise exception 'playlist_empty'; end if;
    if not exists(select 1 from public.playlists pl where pl.id=(p->>'id')::uuid and pl.study_id=study and pl.version=(p->>'version')::int) then raise exception 'playlist_version_invalid'; end if;
    v_count:=0;
    for v in select value from jsonb_array_elements(p->'videos') loop
     v_count:=v_count+1;
     if not exists(select 1 from public.media_items m join public.playlist_items mi on mi.media_id=m.id and mi.playlist_id=(p->>'id')::uuid and mi.position=v_count-1
        where m.id=(v->>'id')::uuid and m.study_id=study and m.version=(v->>'version')::int and m.review_status='approved'
        and m.age_approved and m.playback_verified and trim(coalesce(m.license,''))<>'' and trim(coalesce(m.evidence,''))<>''
        and m.provider=v->>'provider' and m.url is not distinct from v->>'url' and m.path is not distinct from v->>'path'
        and m.sha256 is not distinct from v->>'sha256'
        and ((m.provider='hosted' and m.sha256 is not null and exists(select 1 from storage.objects o where o.bucket_id='timegap-media' and o.name=m.path))
        or (env='pilot' and m.provider='direct')))
     then raise exception 'media_unapproved_or_snapshot_mismatch'; end if;
    end loop;
   end loop;
  end if;
 end loop;
 for pair in select value from jsonb_array_elements(def->'pairs') loop
  select j into first_step from jsonb_array_elements(def->'steps') j where j->>'id'=pair->>'a' and j->>'enabled'='true';
  select j into second_step from jsonb_array_elements(def->'steps') j where j->>'id'=pair->>'b' and j->>'enabled'='true';
  if first_step is null or second_step is null or first_step=second_step then raise exception 'invalid_pair'; end if;
  if pair->>'kind'='intervention' and
    (not (array[first_step->>'type',second_step->>'type'] @> array['autonomous_stop','time_anchor']) or
    first_step->>'planned_ms' is distinct from second_step->>'planned_ms' or first_step->>'maximum_ms' is distinct from second_step->>'maximum_ms' or
    first_step->>'reference' is distinct from second_step->>'reference' or first_step->>'tolerance_ms' is distinct from second_step->>'tolerance_ms' or
    first_step->'playlists' is distinct from second_step->'playlists' or coalesce(jsonb_array_length(first_step->'playlists'),0)<>2 or
    first_step#>>'{playlists,0}' is not distinct from first_step#>>'{playlists,1}') then raise exception 'intervention_pair_mismatch'; end if;
 end loop;
 for group_id in select value->>'id' from jsonb_array_elements(def->'groups') where groups union all select null where not groups loop
  foreach ao in array array['AB','BA'] loop
   foreach io in array array['AB','BA'] loop
    flow:=timegap_private.resolve_steps(def,group_id,
     case when def#>>'{randomization,activity}'='true' then ao end,case when def#>>'{randomization,intervention}'='true' then io end,'AB');
    n:=jsonb_array_length(flow);
    if n<1 or flow->(n-1)->>'type' is distinct from 'completion' or
     (select count(*) from jsonb_array_elements(flow) x where x->>'type'='completion')<>1 or
     (select count(distinct x->>'id') from jsonb_array_elements(flow) x)<>n then raise exception 'flow_needs_final_completion'; end if;
    if env='formal' and not exists(select 1 from jsonb_array_elements(flow) x
      where x->>'type' in ('video_exposure','autonomous_stop','time_anchor','time_calibration','survey')) then raise exception 'formal_measurement_required'; end if;
    prior:=array[]::text[];
    for s in select value from jsonb_array_elements(flow) loop
     for ref in select value from jsonb_array_elements_text(coalesce(s->'prerequisites','[]')||coalesce(s->'measure','[]')) loop
      if not ref=any(prior) then raise exception 'step_prerequisite_missing:%',ref; end if;
     end loop;
     if s->>'type'='survey' and exists(select 1 from jsonb_array_elements(s->'questions') q where q->>'phase' is distinct from 'pre_experiment_safe')
      and exists(select 1 from jsonb_array_elements(flow) x where x->>'id'<>s->>'id' and not (x->>'id'=any(prior))
        and x->>'type' in ('video_exposure','autonomous_stop','time_anchor','time_calibration'))
      then raise exception 'survey_timing_priming_risk'; end if;
     prior:=array_append(prior,s->>'id');
    end loop;
   end loop;
  end loop;
 end loop;
end $$;

create function public.tg_save_protocol(study uuid, draft uuid, label text, def jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 perform timegap_private.write_check(study);
 if trim(label)='' or length(label)>150 or octet_length(def::text)>524288 or jsonb_typeof(def)<>'object' then raise exception 'invalid_draft'; end if;
 perform pg_advisory_xact_lock(hashtextextended(study::text,0));
 if draft is null then
  insert into public.protocols(study_id,version,name,definition,created_by)
  select study,coalesce(max(version),0)+1,label,def,auth.uid() from public.protocols where study_id=study returning id into result;
 else
  update public.protocols set name=label,definition=def where id=draft and study_id=study and status='draft' returning id into result;
  if not found then raise exception 'protocol_locked'; end if;
 end if;
 perform timegap_private.audit(study,'draft_saved',result::text);
 return result;
end $$;

create function public.tg_protocol_action(protocol uuid, operation text) returns void language plpgsql security definer set search_path='' as $$
declare p public.protocols; env text;
begin
 select study_id into strict p.study_id from public.protocols where id=protocol;
 perform timegap_private.write_check(p.study_id);
 perform pg_advisory_xact_lock(hashtextextended(p.study_id::text,0));
 select * into strict p from public.protocols where id=protocol for update;
 select environment into env from public.studies where id=p.study_id;
 if operation='archive' and p.status in ('approved','active','pilot') then
  update public.protocols set status='archived' where id=protocol;
 elsif operation='approve' and p.status='draft' then
  perform timegap_private.validate_protocol(p.definition,env,p.study_id);
  update public.protocols set status='approved',approved_at=now(),approved_by=auth.uid(),
    configuration_hash=encode(sha256(convert_to(definition::text,'UTF8')),'hex') where id=protocol;
 elsif operation='publish' and p.status='approved' then
  perform timegap_private.validate_protocol(p.definition,env,p.study_id);
  update public.protocols set status='archived' where study_id=p.study_id and status in ('active','pilot');
  update public.protocols set status=case when env='formal' then 'active' else 'pilot' end where id=protocol;
 else raise exception 'invalid_protocol_transition';
 end if;
 perform timegap_private.audit(p.study_id,'protocol_'||operation,protocol::text,jsonb_build_object('version',p.version));
end $$;

create function public.tg_create_media(study uuid, data jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 perform timegap_private.write_check(study);
 if trim(coalesce(data->>'title',''))='' or octet_length(data::text)>16000 then raise exception 'invalid_media'; end if;
 insert into public.media_items(study_id,title,provider,url,path,source,attribution,license,evidence,category,duration_ms,width,height,bytes,mime_type,sha256)
 values(study,data->>'title',data->>'provider',nullif(data->>'url',''),nullif(data->>'path',''),data->>'source',data->>'attribution',
  data->>'license',data->>'evidence',data->>'category',(data->>'duration_ms')::bigint,(data->>'width')::int,(data->>'height')::int,
  (data->>'bytes')::bigint,data->>'mime_type',data->>'sha256') returning id into result;
 perform timegap_private.audit(study,'media_created',result::text);
 return result;
end $$;

create function public.tg_review_media(media uuid, verdict text, age_ok boolean, playback_ok boolean) returns void
language plpgsql security definer set search_path='' as $$
declare m public.media_items;
begin
 select * into strict m from public.media_items where id=media for update;
 perform timegap_private.write_check(m.study_id);
 if verdict not in ('pending_review','approved','rejected','disabled') or
  (verdict='approved' and (not age_ok or not playback_ok or m.provider='official_embed' or
    trim(coalesce(m.license,''))='' or trim(coalesce(m.evidence,''))='')) then raise exception 'media_review_incomplete'; end if;
 update public.media_items set review_status=verdict,age_approved=age_ok,playback_verified=playback_ok where id=media;
 perform timegap_private.audit(m.study_id,'media_review',media::text,jsonb_build_object('verdict',verdict));
end $$;

create function public.tg_create_playlist(study uuid, label text, items uuid[], repeat_media boolean, order_strategy text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 perform timegap_private.write_check(study);
 if length(trim(label)) not between 1 and 150 or cardinality(items) not between 1 and 100 or exists(
 select 1 from unnest(items) u(id) where not exists(select 1 from public.media_items m where m.id=u.id and m.study_id=study))
 then raise exception 'invalid_playlist'; end if;
 insert into public.playlists(study_id,name,repeat,strategy) values(study,label,repeat_media,order_strategy) returning id into result;
 insert into public.playlist_items(playlist_id,media_id,position) select result,id,ordinal-1 from unnest(items) with ordinality u(id,ordinal);
 perform timegap_private.audit(study,'playlist_created',result::text);
 return result;
end $$;

create function public.tg_save_survey(study uuid,label text,items jsonb,publish boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 perform timegap_private.write_check(study);
 if length(trim(label)) not between 1 and 150 or jsonb_array_length(items) not between 1 and 60 or octet_length(items::text)>131072 then raise exception 'invalid_survey'; end if;
 perform timegap_private.validate_questions(items);
 perform pg_advisory_xact_lock(hashtextextended(study::text,0));
 insert into public.survey_versions(study_id,name,version,status,questions)
 select study,label,coalesce(max(version),0)+1,case when publish then 'published' else 'draft' end,items
 from public.survey_versions where study_id=study and name=label returning id into result;
 perform timegap_private.audit(study,'survey_saved',result::text,jsonb_build_object('published',publish));
 return result;
end $$;

revoke all on all functions in schema timegap_private from public, anon, authenticated;
grant execute on function timegap_private.can_trial(uuid) to authenticated;
revoke all on function public.tg_save_protocol(uuid,uuid,text,jsonb),public.tg_protocol_action(uuid,text),public.tg_create_media(uuid,jsonb),
 public.tg_review_media(uuid,text,boolean,boolean),public.tg_create_playlist(uuid,text,uuid[],boolean,text),public.tg_save_survey(uuid,text,jsonb,boolean)
 from public,anon,authenticated;
grant execute on function public.tg_save_protocol(uuid,uuid,text,jsonb),public.tg_protocol_action(uuid,text),public.tg_create_media(uuid,jsonb),
 public.tg_review_media(uuid,text,boolean,boolean),public.tg_create_playlist(uuid,text,uuid[],boolean,text),public.tg_save_survey(uuid,text,jsonb,boolean) to authenticated;
