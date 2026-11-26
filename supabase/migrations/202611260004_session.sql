create function timegap_private.anonymous_user() returns boolean language sql stable set search_path='' as $$
 select auth.uid() is not null and coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
$$;
create function timegap_private.session_snapshot(s public.sessions) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.id,'study_id',s.study_id,'participant_code',p.participant_code,'protocol_id',s.protocol_id,
 'protocol_version',pr.version,'environment',p.environment,'status',s.status,'index',s.current_index,'steps',s.steps,
 'definition',pr.definition - 'groups' - 'approval_reference','deadline',s.deadline,'withdrawal_requested',c.withdrawal_requested,
 'assignment',jsonb_build_object('main_group',a.main_group,'activity_order',a.activity_order,'intervention_order',a.intervention_order,
 'playlist_order',a.playlist_order,'algorithm_version',a.algorithm_version))
 from public.participants p join public.protocols pr on pr.id=s.protocol_id
 join public.assignments a on a.participant_id=p.id and a.protocol_id=s.protocol_id join public.consents c on c.participant_id=p.id
 where p.id=s.participant_id and p.auth_user_id=auth.uid()
$$;
create function timegap_private.is_owner(s public.sessions) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.participants p where p.id=s.participant_id and p.auth_user_id=auth.uid())
$$;
create function timegap_private.pick(protocol uuid, dimension text, candidates text[]) returns text language plpgsql stable set search_path='' as $$
declare result text;
begin
 select option into result from unnest(candidates) as options(option)
 order by (select count(*) from public.assignments a where a.protocol_id=protocol and
   case dimension when 'group' then a.main_group when 'activity' then a.activity_order when 'intervention' then a.intervention_order else a.playlist_order end=option),
 random() limit 1;
 return result;
end $$;
create function public.tg_join(slug_input text, invite text, expected_protocol uuid, consent_version_input text, grade text, app text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare study public.studies; p public.participants; c timegap_private.invites; pr public.protocols; s public.sessions;
 seq int; grp text; act text; anc text; med text; def jsonb;
begin
 if not timegap_private.anonymous_user() then raise exception 'anonymous_identity_required' using errcode='42501'; end if;
 select * into strict study from public.studies where slug=slug_input;
 perform pg_advisory_xact_lock(hashtextextended(study.id::text,0));
 select * into p from public.participants where study_id=study.id and auth_user_id=auth.uid();
 if found then
  select * into strict s from public.sessions where participant_id=p.id and session_number=1;
  return timegap_private.session_snapshot(s);
 end if;
 if coalesce(length(invite),0)<>64 or invite !~ '^[a-fA-F0-9]+$' then raise exception 'invalid_or_used_invite'; end if;
 if grade is not null and grade not in ('6','7','8','9','10','11','12','declined') then raise exception 'invalid_grade'; end if;
 select * into c from timegap_private.invites where study_id=study.id and token_hash=encode(sha256(convert_to(lower(invite),'UTF8')),'hex')
  and used_by is null and expires_at>now() for update;
 if not found then raise exception 'invalid_or_used_invite'; end if;
 select * into pr from public.protocols where study_id=study.id and status in ('active','pilot');
 if not found or pr.id is distinct from expected_protocol or consent_version_input is distinct from pr.definition->>'consent_version' then raise exception 'study_consent_changed'; end if;
 def:=pr.definition;
 select count(*)+1 into seq from public.participants where study_id=study.id;
 insert into public.participants(study_id,auth_user_id,participant_code,grade_band,environment)
 values(study.id,auth.uid(),'P'||lpad(seq::text,greatest(length(seq::text),3),'0'),grade,study.environment) returning * into p;
 update timegap_private.invites set used_by=p.id where id=c.id;
 insert into public.consents(participant_id,consent_version,guardian_permission_status) values(p.id,consent_version_input,c.guardian_status);
 if def#>>'{randomization,groups}'='true' then
  grp:=timegap_private.pick(pr.id,'group',array(select value->>'id' from jsonb_array_elements(def->'groups')));
 end if;
 if def#>>'{randomization,activity}'='true' then act:=timegap_private.pick(pr.id,'activity',array['AB','BA']); end if;
 if def#>>'{randomization,intervention}'='true' then anc:=timegap_private.pick(pr.id,'intervention',array['AB','BA']); end if;
 if def#>>'{randomization,playlist}'='true' then med:=timegap_private.pick(pr.id,'playlist',array['AB','BA']); end if;
 insert into public.assignments(participant_id,protocol_id,main_group,activity_order,intervention_order,playlist_order)
 values(p.id,pr.id,grp,act,anc,med);
 insert into public.sessions(study_id,participant_id,protocol_id,app_version,steps,deadline)
 values(study.id,p.id,pr.id,left(coalesce(app,'unknown'),60),timegap_private.resolve_steps(def,grp,act,anc,med),
  now()+make_interval(secs=>(def->>'maximum_session_ms')::double precision/1000)) returning * into s;
 return timegap_private.session_snapshot(s);
end $$;

create function public.tg_my_sessions() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(timegap_private.session_snapshot(s) order by s.started_at desc),'[]') from public.sessions s
 join public.participants p on p.id=s.participant_id where p.auth_user_id=auth.uid() and timegap_private.anonymous_user()
$$;

create function public.tg_begin(session_input uuid, trial_input uuid, step_input text, position_input int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.sessions; t public.trials; step jsonb;
begin
 select * into strict s from public.sessions where id=session_input for update;
 if not timegap_private.is_owner(s) then raise exception 'session_forbidden' using errcode='42501'; end if;
 if s.status<>'in_progress' or s.deadline <= clock_timestamp() then raise exception 'session_closed'; end if;
 step:=s.steps->s.current_index;
 if step is null or s.current_index<>position_input or step->>'id' is distinct from step_input then raise exception 'wrong_step'; end if;
 if exists(select 1 from jsonb_array_elements_text(coalesce(step->'prerequisites','[]')||coalesce(step->'measure','[]')) needs(id)
  where not exists(select 1 from public.trials p where p.session_id=s.id and p.step_id=needs.id and p.status='completed' and p.step_index<s.current_index))
 then raise exception 'step_prerequisite_not_completed'; end if;
 select * into t from public.trials where session_id=s.id and step_index=position_input and status='running';
 if not found then
  insert into public.trials(id,session_id,step_id,step_index,experiment_type,status,configuration_snapshot)
   values(trial_input,s.id,step_input,position_input,step->>'type','running',step) returning * into t;
 end if;
 return jsonb_build_object('trial_id',t.id,'started_at',t.started_at);
end $$;

create function public.tg_withdraw(session_input uuid, request_data boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.sessions;
begin
 select * into strict s from public.sessions where id=session_input for update;
 if not timegap_private.is_owner(s) then raise exception 'session_forbidden' using errcode='42501'; end if;
 if s.status in ('completed','withdrawn','expired') then
  if request_data then
   update public.consents set withdrawal_requested=true where participant_id=s.participant_id and not withdrawal_requested;
   if found then perform timegap_private.audit(s.study_id,'data_withdrawal_requested',s.id::text); end if;
  end if;
  return timegap_private.session_snapshot(s);
 end if;
 if s.status='in_progress' then
  update public.trials set status='interrupted',completion_reason='participant_withdrawal',ended_at=now(),quality_status='needs_review'
   where session_id=s.id and status='running';
 end if;
 update public.consents set withdrawn_at=coalesce(withdrawn_at,now()), withdrawal_requested=withdrawal_requested or request_data where participant_id=s.participant_id;
 update public.participants set status='withdrawn',withdrawn_at=coalesce(withdrawn_at,now()) where id=s.participant_id;
 update public.sessions set status='withdrawn',ended_at=coalesce(ended_at,now()) where id=session_input returning * into s;
 perform timegap_private.audit(s.study_id,'participation_ended',s.id::text,jsonb_build_object('data_request',request_data));
 return timegap_private.session_snapshot(s);
end $$;

create function public.tg_storage_read(object_path text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.media_items m where m.path=object_path and public.tg_can(m.study_id))
 or exists(select 1 from public.sessions s join public.participants p on p.id=s.participant_id
    join public.protocols pr on pr.id=s.protocol_id
    cross join lateral jsonb_array_elements(pr.definition->'playlists') list
    cross join lateral jsonb_array_elements(list->'videos') v
    join public.media_items m on m.id=(v->>'id')::uuid
    where p.auth_user_id=auth.uid() and s.status='in_progress' and s.deadline>now()
    and s.steps->s.current_index->>'playlist'=list->>'id' and v->>'path'=object_path and m.review_status='approved')
$$;
create function public.tg_storage_write(object_path text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.studies s where s.id::text=split_part(object_path,'/',1)
 and public.tg_can(s.id,array['administrator','researcher']))
$$;
revoke all on all functions in schema timegap_private from public, anon, authenticated;
grant execute on function timegap_private.can_trial(uuid) to authenticated;
revoke all on function public.tg_join(text,text,uuid,text,text,text),public.tg_my_sessions(),public.tg_begin(uuid,uuid,text,int),
 public.tg_withdraw(uuid,boolean),public.tg_storage_read(text),public.tg_storage_write(text) from public,anon,authenticated;
grant execute on function public.tg_join(text,text,uuid,text,text,text),public.tg_my_sessions(),public.tg_begin(uuid,uuid,text,int),
 public.tg_withdraw(uuid,boolean),public.tg_storage_read(text),public.tg_storage_write(text) to authenticated;
