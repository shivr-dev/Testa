create table public.reading_articles (
 id uuid primary key default gen_random_uuid(),
 study_id uuid not null references public.studies on delete cascade,
 series_id uuid not null default gen_random_uuid(),
 version integer not null default 1 check(version>0),
 title text not null check(length(title) between 1 and 120),
 content text not null check(length(content) between 1 and 16000),
 language text not null check(language in ('zh','en','other')),
 source text not null check(length(source) between 1 and 500),
 license text not null check(length(license) between 1 and 500),
 length_count integer not null check(length_count>0),
 length_method text not null,
 content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
 review_status text not null default 'draft' check(review_status in ('draft','approved')),
 created_at timestamptz not null default now(),
 created_by uuid default auth.uid(),
 unique(study_id,series_id,version)
);
alter table public.reading_articles enable row level security;
revoke all on public.reading_articles from anon,authenticated;
grant select on public.reading_articles to authenticated;
create policy reading_articles_researchers on public.reading_articles for select to authenticated
 using (public.tg_can(study_id,array['administrator','researcher','reviewer']));

create table public.reading_results (
 trial_id uuid not null references public.trials on delete cascade,
 article_id uuid not null references public.reading_articles,
 article_version integer not null check(article_version>0),
 article_position integer not null check(article_position between 1 and 12),
 maximum_scroll_depth double precision not null check(maximum_scroll_depth between 0 and 1),
 reached_article_end boolean not null,
 scroll_count integer not null check(scroll_count between 0 and 100000),
 primary key(trial_id,article_position)
);
alter table public.reading_results enable row level security;
revoke all on public.reading_results from anon,authenticated;
grant select on public.reading_results to authenticated;
create policy reading_results_researchers on public.reading_results for select to authenticated
 using (timegap_private.can_trial(trial_id));

alter table public.estimation_results
 add column estimation_method_version text not null default 'legacy_point_v1',
 add column estimated_min_ms double precision,
 add column estimated_max_ms double precision,
 add column estimated_midpoint_ms double precision generated always as
   (case when estimated_min_ms is not null and estimated_max_ms is not null then (estimated_min_ms+estimated_max_ms)/2 end) stored,
 add column estimate_range_width_ms double precision generated always as (estimated_max_ms-estimated_min_ms) stored,
 add column actual_within_estimated_range boolean generated always as
   (case when reference_actual_duration_ms>0 then reference_actual_duration_ms between estimated_min_ms and estimated_max_ms end) stored,
 add column actual_duration_reference text,
 add column estimation_question_order integer check(estimation_question_order>0),
 add column estimation_response_duration_ms double precision check(estimation_response_duration_ms between 0 and 14400000),
 add column raw_input jsonb,
 add column missing_reason text check(missing_reason in ('unable','unsure','declined')),
 add constraint estimation_version_shape check(
   estimation_method_version='legacy_point_v1' and estimated_min_ms is null and estimated_max_ms is null and missing_reason is null
   or estimation_method_version='interval_v1' and
     (missing_reason is null and estimated_min_ms is not null and estimated_max_ms is not null
       and estimated_min_ms>=0 and estimated_max_ms between estimated_min_ms and 14400000
       and estimated_duration_ms=(estimated_min_ms+estimated_max_ms)/2
      or missing_reason is not null and estimated_min_ms is null and estimated_max_ms is null and estimated_duration_ms is null)
 );

create function public.tg_create_reading_article(study uuid, source_article uuid, item jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare base public.reading_articles; result uuid; words integer; method text; manuscript text:=trim(item->>'content');
begin
 perform timegap_private.write_check(study);
 if item->>'language'='en' then
  select count(*) into words from regexp_matches(manuscript,$word$[[:alnum:]]+(['-][[:alnum:]]+)*$word$,'g');
  method:='english_word_tokens_v1';
 else
  words:=length(regexp_replace(manuscript,'[[:space:]]','','g'));
  method:='non_whitespace_codepoints_v1';
 end if;
 if source_article is not null then
  select * into strict base from public.reading_articles a where a.id=source_article and a.study_id=study;
  perform pg_advisory_xact_lock(hashtextextended(base.series_id::text,0));
 end if;
 insert into public.reading_articles(study_id,series_id,version,title,content,language,source,license,length_count,length_method,content_hash)
 values(study,coalesce(base.series_id,gen_random_uuid()),
  1+coalesce((select max(a.version) from public.reading_articles a where a.study_id=study and a.series_id=base.series_id),0),
  trim(item->>'title'),manuscript,item->>'language',trim(item->>'source'),trim(item->>'license'),words,method,encode(sha256(convert_to(manuscript,'UTF8')),'hex'))
 returning id into result;
 perform timegap_private.audit(study,'reading_article_created',result::text);
 return result;
end $$;

create function public.tg_approve_reading_article(article uuid) returns void
language plpgsql security definer set search_path='' as $$
declare study uuid;
begin
 select study_id into strict study from public.reading_articles where id=article;
 perform timegap_private.write_check(study);
 update public.reading_articles set review_status='approved' where id=article and review_status='draft';
 if found then perform timegap_private.audit(study,'reading_article_approved',article::text); end if;
end $$;
revoke all on function public.tg_create_reading_article(uuid,uuid,jsonb), public.tg_approve_reading_article(uuid) from public,anon,authenticated;
grant execute on function public.tg_create_reading_article(uuid,uuid,jsonb), public.tg_approve_reading_article(uuid) to authenticated;

create or replace function timegap_private.validate_protocol(def jsonb, env text, study uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s jsonb; p jsonb; v jsonb; g jsonb; flow jsonb; pair jsonb; first_step jsonb; second_step jsonb;
 step_type text; group_id text; first_index int; final_index int; ao text; io text; prior text[]; ref text; n int; v_count int; ref_count int;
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
  if coalesce(step_type,'') not in ('information','consent','time_calibration','video_exposure','reading_exposure','time_estimation','task_prediction',
   'subjective_rating','autonomous_stop','time_anchor','survey','break','completion') then raise exception 'adapter_not_approved:%',step_type; end if;
  if step_type in ('video_exposure','reading_exposure','autonomous_stop','time_anchor','time_calibration') and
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
  if step_type='reading_exposure' then
   if coalesce(s->>'reference','') not in ('elapsed_ms','active_ms') or
     coalesce(s->>'reading_policy','') not in ('wait','reread','next','finish') or
     (case when s->>'reading_policy'='finish' then s ? 'fixed_ms'
       else coalesce((s->>'fixed_ms')::numeric,0)<=0 or (s->>'fixed_ms')::numeric>=(s->>'maximum_ms')::numeric end)
   then raise exception 'invalid_reading_configuration'; end if;
   if coalesce(jsonb_array_length(s->'reading_articles'),0) not between 1 and 12 or
      (select count(distinct value->>'id') from jsonb_array_elements(s->'reading_articles'))<>jsonb_array_length(s->'reading_articles')
   then raise exception 'reading_material_required'; end if;
   for v in select value from jsonb_array_elements(s->'reading_articles') loop
    if not exists(select 1 from public.reading_articles ar where ar.id=(v->>'id')::uuid and ar.study_id=study and
      ar.review_status='approved' and ar.version=(v->>'version')::int and ar.content_hash=v->>'content_hash' and
      ar.content=v->>'content' and ar.title=v->>'title' and ar.language=v->>'language')
    then raise exception 'reading_material_unapproved_or_changed'; end if;
   end loop;
  end if;
  if step_type='time_estimation' then
   ref_count:=coalesce(jsonb_array_length(s->'measure'),0);
   if coalesce((s->>'max_answer_ms')::numeric,14400000) not between 1 and 14400000 or
      coalesce(s->>'estimation_order','activity') not in ('activity','video_first','reading_first') or
      (select count(distinct value) from jsonb_array_elements_text(s->'measure'))<>ref_count
   then raise exception 'invalid_estimation_configuration'; end if;
   if not exists(select 1 from jsonb_array_elements(def->'steps') k where k->>'type'='video_exposure' and s->'measure' ? (k->>'id'))
   then raise exception 'video_required_for_estimation'; end if;
   if s->>'estimation_method'='interval_v1' then
    if ref_count<>2 or not exists(select 1 from jsonb_array_elements(def->'steps') k where k->>'type'='reading_exposure' and s->'measure' ? (k->>'id'))
    then raise exception 'reading_and_video_required_for_interval'; end if;
   elsif not (env='pilot' and ref_count=1 and s->>'technical_pilot'='true')
   then raise exception 'interval_method_required'; end if;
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
      where x->>'type' in ('video_exposure','reading_exposure','autonomous_stop','time_anchor','time_calibration','survey')) then raise exception 'formal_measurement_required'; end if;
    prior:=array[]::text[];
    for s in select value from jsonb_array_elements(flow) loop
     for ref in select value from jsonb_array_elements_text(coalesce(s->'prerequisites','[]')||coalesce(s->'measure','[]')) loop
      if not ref=any(prior) then raise exception 'step_prerequisite_missing:%',ref; end if;
     end loop;
     if s->>'type'='time_estimation' and s->>'estimation_method'='interval_v1' then
      select min(ordinality),max(ordinality) into first_index,final_index
      from jsonb_array_elements(flow) with ordinality x(value,ordinality) where s->'measure' ? (value->>'id');
      if exists(select 1 from jsonb_array_elements(flow) with ordinality x(value,ordinality)
        where ordinality>first_index and ordinality<final_index and value->>'type'<>'break')
      then raise exception 'only_neutral_transition_between_exposures'; end if;
     end if;
     if s->>'type'='survey' and exists(select 1 from jsonb_array_elements(s->'questions') q where q->>'phase' is distinct from 'pre_experiment_safe')
      and exists(select 1 from jsonb_array_elements(flow) x where x->>'id'<>s->>'id' and not (x->>'id'=any(prior))
        and x->>'type' in ('video_exposure','reading_exposure','autonomous_stop','time_anchor','time_calibration'))
      then raise exception 'survey_timing_priming_risk'; end if;
     prior:=array_append(prior,s->>'id');
    end loop;
   end loop;
  end loop;
 end loop;
end $$;

create or replace function public.tg_submit(body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.sessions; t public.trials; pr public.protocols; previous public.trials;
 step jsonb; r jsonb; a jsonb; playlist jsonb; reason text; state text; metric double precision; elapsed double precision; hidden double precision;
 threshold double precision; next_status text:='in_progress'; idx int:=0; trial_count int; new_index int;
 interval_method boolean; lower_bound numeric; upper_bound numeric; missing text; response_ms numeric;
 estimate_order int:=0; expected_index int; reading_index int:=0; material jsonb;
begin
 if octet_length(body::text)>1048576 then raise exception 'result_too_large'; end if;
 select * into strict s from public.sessions where id=(body->>'session_id')::uuid for update;
 if not timegap_private.is_owner(s) then raise exception 'session_forbidden' using errcode='42501'; end if;
 select * into strict t from public.trials where id=(body->>'id')::uuid and session_id=s.id;
 select * into strict pr from public.protocols where id=s.protocol_id;
 if t.step_id is distinct from body->>'step_id' or t.step_index is distinct from (body->>'step_index')::int or
    pr.version is distinct from (body->>'protocol_version')::int then raise exception 'wrong_step_or_version'; end if;
 if t.status<>'running' then return timegap_private.session_snapshot(s); end if;
 if s.status<>'in_progress' or s.current_index<>t.step_index then raise exception 'trial_not_current'; end if;
 step:=t.configuration_snapshot;
 reason:=coalesce(body->>'reason','');
 if reason not in ('completed','fixed_exposure','voluntary_stop','anchor_stop','safety_cap','technical_error','interruption','protocol_abort') then raise exception 'invalid_stop_reason'; end if;
 if reason='anchor_stop' and t.experiment_type<>'time_anchor' then raise exception 'anchor_not_assigned'; end if;
 if t.experiment_type='video_exposure' and reason not in ('fixed_exposure','safety_cap','technical_error','interruption','protocol_abort') then raise exception 'invalid_exposure_stop'; end if;
 if t.experiment_type='reading_exposure' and (reason not in ('completed','fixed_exposure','safety_cap','technical_error','interruption','protocol_abort')
   or reason='completed' and step->>'reading_policy'<>'finish'
   or reason='fixed_exposure' and step->>'reading_policy'='finish') then raise exception 'invalid_reading_stop'; end if;
 if (body->>'ended_at')::timestamptz > s.deadline+interval '1 minute' and reason not in ('safety_cap','interruption','technical_error','protocol_abort') then raise exception 'session_deadline_exceeded'; end if;
 if jsonb_array_length(coalesce(body->'segments','[]'))>32 or jsonb_array_length(coalesce(body->'playbacks','[]'))>500 then raise exception 'too_many_measurements'; end if;
 if t.experiment_type in ('video_exposure','reading_exposure','time_calibration','time_anchor','autonomous_stop') and
   reason not in ('technical_error','interruption','protocol_abort','safety_cap') and coalesce(jsonb_array_length(body->'segments'),0)=0 then raise exception 'missing_timing'; end if;
 for r in select value from jsonb_array_elements(body->'segments') loop
  insert into public.timing_segments values((r->>'id')::uuid,t.id,idx,(r->>'local_time_origin')::double precision,
   (r->>'monotonic_start')::double precision,(r->>'monotonic_end')::double precision,
   (r->>'elapsed_ms')::double precision,(r->>'foreground_ms')::double precision,(r->>'active_ms')::double precision,
   (r->>'effective_ms')::double precision,(r->>'buffering_ms')::double precision,(r->>'paused_ms')::double precision,
   (r->>'hidden_ms')::double precision,(r->>'loading_ms')::double precision,(r->>'intervention_ms')::double precision,
   (r->>'unknown_gap')::boolean,r->>'end_reason');
  idx:=idx+1;
 end loop;
 select sum(ts.elapsed_ms),sum(ts.hidden_ms),sum(case step->>'reference' when 'active_ms' then ts.active_ms when 'effective_ms' then ts.effective_ms else ts.elapsed_ms end)
 into elapsed,hidden,metric from public.timing_segments ts where ts.trial_id=t.id;
 if elapsed>coalesce((step->>'maximum_ms')::numeric,14400000)+30000 and reason not in ('safety_cap','interruption','technical_error','protocol_abort') then raise exception 'trial_limit_exceeded'; end if;
 if reason='fixed_exposure' and t.experiment_type in ('video_exposure','reading_exposure') and coalesce(metric,-1)<(step->>'fixed_ms')::numeric then raise exception 'incomplete_exposure'; end if;
 state:=case when reason in ('technical_error','interruption','protocol_abort') then 'interrupted'
   when reason='safety_cap' and t.experiment_type in ('video_exposure','reading_exposure') then 'invalid' else 'completed' end;
 new_index:=s.current_index;
 if state='completed' then
  new_index:=s.current_index+1;
  if t.experiment_type='completion' then next_status:='completed'; end if;
 elsif state='interrupted' and (reason='technical_error' or step->>'interruption'='retry') and clock_timestamp()<s.deadline then
  select count(*) into trial_count from public.trials where session_id=s.id and step_index=t.step_index;
  if trial_count>=3 then state:='invalid'; end if;
 else state:='invalid';
 end if;
 if state='invalid' then
  if step->>'required'='false' and not exists(
    select 1 from jsonb_array_elements(s.steps) item where coalesce(item->'measure','[]') ? t.step_id
      or coalesce(item->'prerequisites','[]') ? t.step_id
  ) then new_index:=s.current_index+1; else next_status:='expired'; end if;
 end if;
 if clock_timestamp()>s.deadline and next_status='in_progress' then next_status:='expired'; end if;
 update public.trials set status=state,completion_reason=reason,ended_at=now(),client_ended_at=(body->>'ended_at')::timestamptz,
  reference_duration_ms=case when state='completed' then metric end where id=t.id;

 if t.experiment_type='reading_exposure' then
  if state='completed' and (coalesce(jsonb_array_length(body->'reading'),0)=0 or coalesce(metric,0)<=0)
  then raise exception 'missing_reading_exposure'; end if;
  for r in select value from jsonb_array_elements(body->'reading') loop
   material:=step->'reading_articles'->reading_index;
   if material is null or r->>'article_id' is distinct from material->>'id' or r->>'article_version' is distinct from material->>'version'
   then raise exception 'reading_outside_snapshot'; end if;
   if reason='completed' and (r->>'reached_article_end')::boolean is distinct from true then raise exception 'reading_end_required'; end if;
   reading_index:=reading_index+1;
   insert into public.reading_results(trial_id,article_id,article_version,article_position,maximum_scroll_depth,reached_article_end,scroll_count)
   values(t.id,(r->>'article_id')::uuid,(r->>'article_version')::int,reading_index,(r->>'maximum_scroll_depth')::numeric,
    (r->>'reached_article_end')::boolean,(r->>'scroll_count')::int);
  end loop;
  if reason='completed' and reading_index is distinct from jsonb_array_length(step->'reading_articles') then raise exception 'reading_articles_incomplete'; end if;
 end if;

 if step ? 'questions' and state='completed' and reason<>'safety_cap' then
  perform timegap_private.validate_responses(step,body);
  for r in select value from jsonb_array_elements(body->'responses') loop
   insert into public.survey_responses values(t.id,r->>'question_id',(r->>'question_version')::int,r->'option_ids',
    (r->>'numeric_value')::double precision,r->>'text_value',(r->>'shown_at')::timestamptz,(r->>'answered_at')::timestamptz,
    (r->>'response_duration_ms')::double precision,(r->>'skipped')::boolean,r->>'skipped_reason');
  end loop;
 end if;
 if t.experiment_type='time_calibration' then
  insert into public.calibration_results(trial_id,target_duration_ms,actual_stop_duration_ms)
   values(t.id,(step->>'target_ms')::numeric,case when reason='voluntary_stop' then elapsed end);
 elsif t.experiment_type in ('time_estimation','subjective_rating') and state='completed' then
  if (select count(distinct value->>'step_id') from jsonb_array_elements(body->'estimates')) is distinct from jsonb_array_length(step->'measure') or
   jsonb_array_length(body->'estimates') is distinct from jsonb_array_length(step->'measure') then raise exception 'missing_estimation'; end if;
  for r in select value from jsonb_array_elements(body->'estimates') loop
   if not coalesce(step->'measure' ? (r->>'step_id'),false) then raise exception 'invalid_estimation_reference'; end if;
   select * into strict previous from public.trials where session_id=s.id and step_id=r->>'step_id' and status='completed' and step_index<t.step_index;
   interval_method:=t.experiment_type='time_estimation' and step->>'estimation_method'='interval_v1';
   estimate_order:=estimate_order+1;
   if interval_method then
    if previous.experiment_type not in ('video_exposure','reading_exposure') then raise exception 'not_a_paired_activity'; end if;
    if coalesce(step->>'estimation_order','activity')='activity' then
     select 1+count(*) into expected_index from public.trials x where x.session_id=s.id and x.status='completed'
       and step->'measure' ? x.step_id and x.step_index<previous.step_index;
    else
     expected_index:=case when step->>'estimation_order'='reading_first' and previous.experiment_type='reading_exposure'
        or step->>'estimation_order'='video_first' and previous.experiment_type='video_exposure' then 1 else 2 end;
    end if;
    if expected_index<>estimate_order then raise exception 'wrong_estimation_order'; end if;
    lower_bound:=(r->>'estimated_min_ms')::numeric;
    upper_bound:=(r->>'estimated_max_ms')::numeric;
    missing:=r->>'missing_reason';
    response_ms:=(r->>'response_duration_ms')::numeric;
    if response_ms is null or response_ms not between 0 and 14400000 or r ? 'raw_input' and
      (jsonb_typeof(r->'raw_input')<>'object' or octet_length((r->'raw_input')::text)>2048)
    then raise exception 'invalid_estimation_metadata'; end if;
    if missing is not null then
     if step->>'allow_missing_estimate' is distinct from 'true' or missing not in ('unable','unsure','declined')
       or lower_bound is not null or upper_bound is not null then raise exception 'invalid_missing_estimation'; end if;
    elsif lower_bound is null or upper_bound is null or lower_bound not between 0 and coalesce((step->>'max_answer_ms')::numeric,14400000)
      or upper_bound not between lower_bound and coalesce((step->>'max_answer_ms')::numeric,14400000)
    then raise exception 'invalid_estimation_range'; end if;
    insert into public.estimation_results(trial_id,exposure_trial_id,estimated_duration_ms,reference_actual_duration_ms,passage,interest,engagement,expected,
      estimation_method_version,estimated_min_ms,estimated_max_ms,actual_duration_reference,estimation_question_order,estimation_response_duration_ms,raw_input,missing_reason)
    values(t.id,previous.id,(lower_bound+upper_bound)/2,previous.reference_duration_ms,(r->>'passage')::int,
      (r->>'interest')::int,(r->>'engagement')::int,r->>'expected','interval_v1',lower_bound,upper_bound,
      previous.configuration_snapshot->>'reference',estimate_order,response_ms,r->'raw_input',missing);
   else
    if t.experiment_type='time_estimation' and coalesce((r->>'estimated_ms')::numeric,-1) not between 0 and coalesce((step->>'max_answer_ms')::numeric,14400000)
    then raise exception 'invalid_estimation_range'; end if;
    insert into public.estimation_results(trial_id,exposure_trial_id,estimated_duration_ms,reference_actual_duration_ms,passage,interest,engagement,expected)
     values(t.id,previous.id,(r->>'estimated_ms')::numeric,previous.reference_duration_ms,(r->>'passage')::int,(r->>'interest')::int,(r->>'engagement')::int,r->>'expected');
   end if;
  end loop;
 elsif t.experiment_type='task_prediction' and state='completed' then
  if coalesce((body->>'prediction_ms')::numeric,-1) not between 0 and coalesce((step->>'max_answer_ms')::numeric,14400000) then raise exception 'invalid_prediction'; end if;
  insert into public.prediction_results(trial_id,predicted_duration_ms) values(t.id,(body->>'prediction_ms')::numeric);
 elsif t.experiment_type in ('time_anchor','autonomous_stop') then
  a:=body->'anchor';
  if (t.experiment_type='autonomous_stop' and a is not null) or
    (reason='anchor_stop' and (a->>'response' is distinct from 'stop' or a->>'trigger_ms' is null))
   then raise exception 'invalid_anchor_result'; end if;
  if a->>'trigger_ms' is not null and (
   (a->>'trigger_ms')::numeric not between (step#>>'{anchor,start_ms}')::numeric and least((step#>>'{anchor,end_ms}')::numeric,
     (step#>>'{anchor,start_ms}')::numeric+(step#>>'{anchor,wait_ms}')::numeric)
   or not coalesce((step#>'{anchor,boundaries}') ? (a->>'boundary'),false)
  ) then raise exception 'invalid_anchor_boundary'; end if;
  insert into public.intervention_results(trial_id,condition,planned_duration_ms,actual_stop_duration_ms,stop_reason,tolerance_ms,
   anchor_eligible_ms,anchor_trigger_ms,anchor_boundary,anchor_response,anchor_response_ms)
   values(t.id,case when t.experiment_type='time_anchor' then 'anchor' else 'ordinary' end,(step->>'planned_ms')::numeric,
   case when reason in ('voluntary_stop','anchor_stop','safety_cap') then metric end,reason,(step->>'tolerance_ms')::numeric,
   (a->>'eligible_ms')::numeric,(a->>'trigger_ms')::numeric,a->>'boundary',a->>'response',(a->>'response_ms')::numeric);
 end if;

 select value into playlist from jsonb_array_elements(pr.definition->'playlists') where value->>'id'=step->>'playlist';
 for r in select value from jsonb_array_elements(body->'playbacks') loop
  if playlist is null or playlist->>'id' is distinct from r->>'playlist_id' or not exists(select 1 from jsonb_array_elements(playlist->'videos') v
    where v->>'id'=r->>'media_id' and v->>'version'=r->>'media_version') then raise exception 'playback_outside_snapshot'; end if;
  insert into public.video_playbacks values((r->>'id')::uuid,t.id,(r->>'media_id')::uuid,(r->>'media_version')::int,
   (r->>'playlist_id')::uuid,(r->>'feed_position')::int,(r->>'visit_index')::int,(r->>'entered_at')::timestamptz,(r->>'left_at')::timestamptz,
   (r->>'start_position_ms')::numeric,(r->>'end_position_ms')::numeric,(r->>'effective_playback_ms')::numeric,
   (r->>'buffering_ms')::numeric,(r->>'paused_ms')::numeric,(r->>'visible_ms')::numeric,(r->>'loop_count')::int,(r->>'muted')::boolean,r->>'leave_reason',(r->>'error_code')::int);
 end loop;
 threshold:=coalesce((pr.definition#>>'{quality,hidden_threshold_ms}')::numeric,0);
 insert into public.quality_flags(trial_id,rule_id,evidence)
  select t.id,entry.rule,entry.evidence from (values
   ('unknown_gap',exists(select 1 from public.timing_segments where trial_id=t.id and unknown_gap),jsonb_build_object('reason',reason)),
   ('trial_interrupted',state<>'completed',jsonb_build_object('reason',reason)),
   ('long_hidden',threshold>0 and hidden>=threshold,jsonb_build_object('hidden_ms',hidden)),
   ('media_without_confirmed_frames',state='completed' and t.experiment_type in ('video_exposure','autonomous_stop','time_anchor') and not exists(select 1 from public.video_playbacks where trial_id=t.id and effective_playback_ms>0),'{}'::jsonb),
   ('media_error',exists(select 1 from public.video_playbacks where trial_id=t.id and error_code is not null),jsonb_build_object('reason',reason)),
   ('safety_cap',reason='safety_cap',jsonb_build_object('reason',reason)),
   ('anchor_not_shown',t.experiment_type='time_anchor' and a->>'trigger_ms' is null,jsonb_build_object('eligible_ms',a->'eligible_ms')),
   ('reported_counting',exists(select 1 from public.survey_responses where trial_id=t.id and question_id='counted_seconds' and option_ids ? 'yes'),'{}'::jsonb),
   ('reported_external_clock',exists(select 1 from public.survey_responses where trial_id=t.id and question_id='used_external_clock' and option_ids ? 'yes'),'{}'::jsonb)
  ) entry(rule,flagged,evidence) where entry.flagged;
 if found then update public.trials set quality_status='needs_review' where id=t.id; end if;
 update public.sessions set current_index=new_index,status=next_status,last_checkpoint_at=now(),
  ended_at=case when next_status<>'in_progress' then now() end where id=s.id returning * into s;
 update public.participants set status=next_status where id=s.participant_id;
 return timegap_private.session_snapshot(s);
end $$;
