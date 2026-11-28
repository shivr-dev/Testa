create function public.tg_can(study uuid, allowed text[] default array['administrator','researcher'])
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false) and exists (
 select 1 from public.researcher_roles r where r.study_id=study and r.user_id=auth.uid() and r.role=any(allowed)
 )
$$;

create function timegap_private.can_trial(trial uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.trials t join public.sessions s on s.id=t.session_id where t.id=trial and public.tg_can(s.study_id))
$$;

do $$
declare t text;
begin
 foreach t in array array['studies','researcher_roles','protocols','media_items','playlists','playlist_items','survey_versions','participants','consents',
  'assignments','sessions','trials','events','timing_segments','calibration_results','estimation_results','prediction_results',
  'intervention_results','survey_responses','video_playbacks','quality_flags','audit_logs','exports'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on table public.%I from anon, authenticated',t);
  execute format('grant select on table public.%I to authenticated',t);
 end loop;
 foreach t in array array['participants','sessions','audit_logs','exports'] loop
  execute format('create policy researcher_read on public.%I for select to authenticated using (public.tg_can(study_id))',t);
 end loop;
 foreach t in array array['protocols','media_items','playlists','survey_versions'] loop
  execute format('create policy project_config_read on public.%I for select to authenticated using (public.tg_can(study_id,array[''administrator'',''researcher'',''reviewer'']))',t);
 end loop;
 foreach t in array array['timing_segments','calibration_results','estimation_results','prediction_results','intervention_results','survey_responses','video_playbacks','quality_flags'] loop
  execute format('create policy researcher_read on public.%I for select to authenticated using (timegap_private.can_trial(trial_id))',t);
 end loop;
 foreach t in array array['consents','assignments'] loop
  execute format('create policy researcher_read on public.%I for select to authenticated using (exists (select 1 from public.participants p where p.id=participant_id and public.tg_can(p.study_id)))',t);
 end loop;
 foreach t in array array['trials','events'] loop
  execute format('create policy researcher_read on public.%I for select to authenticated using (exists (select 1 from public.sessions s where s.id=session_id and public.tg_can(s.study_id)))',t);
 end loop;
end $$;
alter table timegap_private.invites enable row level security;
create policy study_read on public.studies for select to authenticated using(public.tg_can(id,array['administrator','researcher','reviewer']));
create policy role_read on public.researcher_roles for select to authenticated using(user_id=auth.uid() and public.tg_can(study_id,array['administrator','researcher','reviewer']));
create policy list_read on public.playlist_items for select to authenticated using(exists(select 1 from public.playlists p where p.id=playlist_id and public.tg_can(p.study_id,array['administrator','researcher','reviewer'])));
revoke select on public.participants from authenticated;
grant select(id,study_id,participant_code,grade_band,environment,status,created_at,withdrawn_at) on public.participants to authenticated;
grant usage on schema timegap_private to authenticated;
revoke all on function public.tg_can(uuid,text[]), timegap_private.can_trial(uuid) from public, anon;
grant execute on function public.tg_can(uuid,text[]),timegap_private.can_trial(uuid) to authenticated;

create function timegap_private.write_check(study uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.tg_can(study,array['administrator','researcher']) then raise exception 'researcher_required' using errcode='42501'; end if;
end $$;
create function timegap_private.audit(study uuid, operation text, subject text, data jsonb default '{}')
returns void language sql security definer set search_path='' as $$
 insert into public.audit_logs(study_id,actor,action,entity,details) values(study,auth.uid(),operation,subject,data)
$$;

create function public.tg_invite(study uuid, guardian text, hours int default 48) returns text language plpgsql security definer set search_path='' as $$
declare token text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
begin
 perform timegap_private.write_check(study);
 if guardian not in ('confirmed','approved_waiver') or hours not between 1 and 168 then raise exception 'invalid_invite'; end if;
 insert into timegap_private.invites(study_id,token_hash,issued_by,guardian_status,expires_at) values
 (study,encode(sha256(convert_to(token,'UTF8')),'hex'),auth.uid(),guardian,now()+make_interval(hours=>hours));
 perform timegap_private.audit(study,'invite_issued',study::text,jsonb_build_object('guardian_status',guardian));
 return token;
end $$;

create function public.tg_study_info(slug_input text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('name',s.name,'environment',s.environment,'protocol_id',p.id,'version',p.version,
 'summary',p.definition->>'summary','contact',p.definition->>'contact','consent_copy',p.definition->>'consent_copy',
 'consent_version',p.definition->>'consent_version','withdrawal',p.definition->>'withdrawal','retention',p.definition->>'retention',
 'maximum_session_ms',p.definition->'maximum_session_ms')
 from public.studies s join public.protocols p on p.study_id=s.id and p.status in ('pilot','active') where s.slug=slug_input
$$;

create function public.tg_record_export(study uuid, filters jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare export_id uuid;
begin
 perform timegap_private.write_check(study);
 if jsonb_typeof(filters)<>'object' or octet_length(filters::text)>2000 then raise exception 'invalid_filters'; end if;
 insert into public.exports(study_id,actor,filters) values(study,auth.uid(),filters) returning id into export_id;
 perform timegap_private.audit(study,'data_export',export_id::text,filters);
 return export_id;
end $$;

create function public.tg_review_trial(trial uuid, verdict text, rationale text) returns void language plpgsql security definer set search_path='' as $$
declare study uuid;
begin
 select s.study_id into strict study from public.trials t join public.sessions s on s.id=t.session_id where t.id=trial;
 perform timegap_private.write_check(study);
 if verdict not in ('valid','flagged','invalid','excluded','needs_review') or length(trim(rationale)) not between 3 and 1000 then raise exception 'invalid_review'; end if;
 update public.trials set quality_status=verdict where id=trial;
 update public.quality_flags set reviewed_by=auth.uid(), reviewed_at=now(),resolution=verdict where trial_id=trial;
 perform timegap_private.audit(study,'trial_review',trial::text,jsonb_build_object('verdict',verdict,'rationale',rationale));
end $$;

create function public.tg_resolve_withdrawal(participant uuid, rationale text) returns void language plpgsql security definer set search_path='' as $$
declare study uuid;
begin
 select p.study_id into strict study from public.participants p where p.id=participant;
 perform timegap_private.write_check(study);
 if length(trim(rationale)) not between 3 and 1000 then raise exception 'invalid_rationale'; end if;
 update public.consents c set withdrawal_resolution=rationale where c.participant_id=participant and c.withdrawal_requested;
 if not found then raise exception 'withdrawal_not_requested'; end if;
 perform timegap_private.audit(study,'withdrawal_resolution_recorded',participant::text);
end $$;

revoke all on all functions in schema timegap_private from public, anon, authenticated;
grant execute on function timegap_private.can_trial(uuid) to authenticated;
revoke all on function public.tg_invite(uuid,text,int),public.tg_study_info(text),public.tg_record_export(uuid,jsonb),
 public.tg_review_trial(uuid,text,text),public.tg_resolve_withdrawal(uuid,text) from public, anon, authenticated;
grant execute on function public.tg_invite(uuid,text,int),public.tg_record_export(uuid,jsonb),
 public.tg_review_trial(uuid,text,text),public.tg_resolve_withdrawal(uuid,text) to authenticated;
grant execute on function public.tg_study_info(text) to anon,authenticated;
