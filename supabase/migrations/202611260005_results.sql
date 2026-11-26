create function public.tg_events(session_input uuid, items jsonb) returns int
language plpgsql security definer set search_path='' as $$
declare s public.sessions; r jsonb; t public.trials; v int;
begin
 select * into strict s from public.sessions where id=session_input for share;
 if not timegap_private.is_owner(s) then raise exception 'session_forbidden' using errcode='42501'; end if;
 if jsonb_array_length(items)>100 or octet_length(items::text)>524288 then raise exception 'batch_too_large'; end if;
 select version into strict v from public.protocols where id=s.protocol_id;
 for r in select value from jsonb_array_elements(items) loop
  select * into strict t from public.trials where id=(r->>'trial_id')::uuid and session_id=s.id;
  if t.status<>'running' and not exists(select 1 from public.events e
       where e.id=(r->>'id')::uuid and e.trial_id=t.id and e.sequence_number=(r->>'sequence_number')::bigint)
  then raise exception 'event_trial_closed'; end if;
  if r->>'session_id' is distinct from s.id::text or r->>'step_id' is distinct from t.step_id or
   (r->>'protocol_version')::int is distinct from v or coalesce(r->>'event_type','') !~ '^[a-z_]{1,80}$' or
   coalesce(jsonb_typeof(r->'payload'),'object')<>'object' or octet_length((r->'payload')::text)>2048 or length(coalesce(r->>'app_version','')) not between 1 and 60 then raise exception 'event_invalid'; end if;
  insert into public.events(id,session_id,trial_id,step_id,sequence_number,event_type,client_timestamp,monotonic_elapsed_ms,payload,protocol_version,app_version,schema_version)
  values((r->>'id')::uuid,s.id,t.id,t.step_id,(r->>'sequence_number')::bigint,r->>'event_type',(r->>'client_timestamp')::timestamptz,
   (r->>'monotonic_elapsed_ms')::double precision,coalesce(r->'payload','{}'),v,r->>'app_version',(r->>'schema_version')::int)
  on conflict(id) do nothing;
  if not found and not exists(select 1 from public.events e where e.id=(r->>'id')::uuid and e.trial_id=t.id and e.sequence_number=(r->>'sequence_number')::bigint)
  then raise exception 'event_id_collision'; end if;
 end loop;
 return jsonb_array_length(items);
end $$;

create function timegap_private.validate_responses(step jsonb, body jsonb) returns void language plpgsql stable set search_path='' as $$
declare q jsonb; r jsonb; prior jsonb; row_option text; responses jsonb:=coalesce(body->'responses','[]');
 show_question boolean; q_type text; option_count int;
begin
 if jsonb_array_length(responses)>60 or (select count(distinct value->>'question_id') from jsonb_array_elements(responses))<>jsonb_array_length(responses)
 then raise exception 'invalid_responses'; end if;
 for r in select value from jsonb_array_elements(responses) loop
  if not exists(select 1 from jsonb_array_elements(step->'questions') i where i->>'id'=r->>'question_id') then raise exception 'unknown_question'; end if;
 end loop;
 for q in select value from jsonb_array_elements(step->'questions') loop
  select value into r from jsonb_array_elements(responses) where value->>'question_id'=q->>'id';
  show_question:=true;
  if q ? 'when' then
   select value into prior from jsonb_array_elements(responses) where value->>'question_id'=q#>>'{when,question}';
   show_question:=coalesce(prior->'option_ids' ? (q#>>'{when,equals}'),false);
  end if;
  if not show_question and r is not null then raise exception 'hidden_question_response'; end if;
  if show_question and q->>'required'='true' and (r is null or r->>'skipped' is distinct from 'false') then raise exception 'required_question_missing'; end if;
  if r is null then continue; end if;
  if r->>'question_version' is distinct from q->>'version' then raise exception 'question_version_mismatch'; end if;
  if r->>'skipped'='true' then
   if r ?| array['option_ids','numeric_value','text_value'] or coalesce(r->>'skipped_reason','') not in ('participant_skip','not_applicable','declined') then raise exception 'invalid_skip'; end if;
   continue;
  end if;
  q_type:=q->>'type';
  if q_type in ('single','multiple','scale5','scale7') then
   option_count:=coalesce(jsonb_array_length(r->'option_ids'),0);
   if option_count=0 or (q_type<>'multiple' and option_count<>1) or r ?| array['numeric_value','text_value'] then raise exception 'invalid_choices'; end if;
   for row_option in select value from jsonb_array_elements_text(r->'option_ids') loop
    if not exists(select 1 from jsonb_array_elements(q->'options') o where o->>'id'=row_option) then raise exception 'unknown_option'; end if;
   end loop;
  elsif q_type in ('number','time') then
   if coalesce((r->>'numeric_value')::numeric,-1) not between 0 and coalesce((q->>'max')::numeric,14400000) or
    r ?| array['option_ids','text_value'] then raise exception 'invalid_number'; end if;
  elsif q_type='text' then
   if length(trim(coalesce(r->>'text_value',''))) not between 1 and 500 or r ?| array['option_ids','numeric_value'] then raise exception 'invalid_text'; end if;
  else raise exception 'unknown_question_type';
  end if;
 end loop;
end $$;

create function public.tg_submit(body jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.sessions; t public.trials; pr public.protocols; previous public.trials;
 step jsonb; r jsonb; a jsonb; playlist jsonb; reason text; state text; metric double precision; elapsed double precision; hidden double precision;
 threshold double precision; next_status text:='in_progress'; idx int:=0; trial_count int; new_index int;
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
 if (body->>'ended_at')::timestamptz > s.deadline+interval '1 minute' and reason not in ('safety_cap','interruption','technical_error','protocol_abort') then raise exception 'session_deadline_exceeded'; end if;
 if jsonb_array_length(coalesce(body->'segments','[]'))>32 or jsonb_array_length(coalesce(body->'playbacks','[]'))>500 then raise exception 'too_many_measurements'; end if;
 if t.experiment_type in ('video_exposure','time_calibration','time_anchor','autonomous_stop') and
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
 if reason='fixed_exposure' and t.experiment_type='video_exposure' and coalesce(metric,-1)<(step->>'fixed_ms')::numeric then raise exception 'incomplete_exposure'; end if;
 state:=case when reason in ('technical_error','interruption','protocol_abort') then 'interrupted'
   when reason='safety_cap' and t.experiment_type='video_exposure' then 'invalid' else 'completed' end;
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
   if t.experiment_type='time_estimation' and coalesce((r->>'estimated_ms')::numeric,-1) not between 0 and coalesce((step->>'max_answer_ms')::numeric,14400000)
   then raise exception 'invalid_estimation_range'; end if;
   insert into public.estimation_results(trial_id,exposure_trial_id,estimated_duration_ms,reference_actual_duration_ms,passage,interest,engagement,expected)
    values(t.id,previous.id,(r->>'estimated_ms')::numeric,previous.reference_duration_ms,(r->>'passage')::int,(r->>'interest')::int,(r->>'engagement')::int,r->>'expected');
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
revoke all on all functions in schema timegap_private from public,anon,authenticated;
grant execute on function timegap_private.can_trial(uuid) to authenticated;
revoke all on function public.tg_events(uuid,jsonb),public.tg_submit(jsonb) from public,anon,authenticated;
grant execute on function public.tg_events(uuid,jsonb),public.tg_submit(jsonb) to authenticated;
