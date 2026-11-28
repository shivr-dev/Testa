create schema if not exists timegap_private;

create table public.studies (
 id uuid primary key default gen_random_uuid(), slug text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
 name text not null, description text not null default '', environment text not null check(environment in ('pilot','formal')),
 created_at timestamptz not null default now()
);
create table public.researcher_roles (
 study_id uuid references public.studies on delete cascade, user_id uuid references auth.users on delete cascade,
 role text not null check(role in ('administrator','researcher','reviewer')), primary key(study_id,user_id)
);
create table public.protocols (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies,
 version int not null check(version > 0), name text not null, status text not null default 'draft'
 check(status in ('draft','approved','active','pilot','archived')), definition jsonb not null,
 configuration_hash text, created_at timestamptz not null default now(), created_by uuid references auth.users,
 approved_at timestamptz, approved_by uuid references auth.users, unique(study_id, version), unique(id,study_id)
);
create unique index one_live_protocol on public.protocols(study_id) where status in ('active','pilot');
create table public.media_items (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies,
 title text not null, provider text not null check(provider in ('hosted','direct','official_embed')),
 url text check(url is null or url like 'https://%'), path text unique, source text, attribution text, license text, evidence text, category text,
 duration_ms bigint check(duration_ms > 0), width int, height int, bytes bigint, mime_type text, sha256 text,
 version int not null default 1, review_status text not null default 'pending_review' check(review_status in ('pending_review','approved','rejected','disabled')),
 age_approved boolean not null default false, playback_verified boolean not null default false,
 uploaded_by uuid references auth.users default auth.uid(), created_at timestamptz not null default now(),
 check((provider = 'hosted' and path like study_id::text || '/%' and sha256 ~ '^[a-f0-9]{64}$') or (provider <> 'hosted' and url is not null))
);
create table public.playlists (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies, name text not null,
 version int not null default 1, repeat boolean not null default false, strategy text not null default 'fixed'
 check(strategy in ('fixed','balanced','shuffled')), created_at timestamptz not null default now()
);
create table public.playlist_items (
 playlist_id uuid references public.playlists on delete cascade, media_id uuid references public.media_items,
 position int check(position >= 0), primary key(playlist_id,position), unique(playlist_id,media_id)
);
create table public.survey_versions (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies, name text not null,
 version int not null default 1, status text not null default 'draft' check(status in ('draft','published')),
 questions jsonb not null check(jsonb_typeof(questions)='array'), created_at timestamptz not null default now(),
 unique(study_id,name,version)
);
create table public.participants (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies,
 auth_user_id uuid not null references auth.users, participant_code text not null,
 grade_band text check (grade_band in ('6','7','8','9','10','11','12','declined')),
 status text not null default 'in_progress' check(status in ('in_progress','completed','withdrawn','expired')),
 environment text not null check(environment in ('pilot','formal')), created_at timestamptz not null default now(), withdrawn_at timestamptz,
 unique(study_id,auth_user_id), unique(study_id,participant_code), unique(id,study_id)
);
create table timegap_private.invites (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies, token_hash text unique not null,
 issued_by uuid not null references auth.users, guardian_status text not null check(guardian_status in ('confirmed','approved_waiver')),
 issued_at timestamptz not null default now(), expires_at timestamptz not null, used_by uuid references public.participants
);
create table public.consents (
 participant_id uuid primary key references public.participants, consent_version text not null, accepted_at timestamptz default now(),
 guardian_permission_status text not null, eligibility_status text not null default 'confirmed', withdrawn_at timestamptz,
 withdrawal_requested boolean not null default false, withdrawal_resolution text
);
create table public.assignments (
 id uuid primary key default gen_random_uuid(), participant_id uuid not null references public.participants,
 protocol_id uuid not null references public.protocols, main_group text, activity_order text check(activity_order in ('AB','BA')),
 intervention_order text check(intervention_order in ('AB','BA')), playlist_order text check(playlist_order in ('AB','BA')),
 algorithm_version text not null default 'balance-min-random-v1', assigned_at timestamptz not null default now(),
 unique(participant_id,protocol_id)
);
create table public.sessions (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies,
 participant_id uuid not null, protocol_id uuid not null, session_number int not null default 1, app_version text not null,
 status text not null default 'in_progress' check(status in ('in_progress','completed','withdrawn','expired')),
 current_index int not null default 0 check(current_index >= 0), steps jsonb not null,
 deadline timestamptz not null, started_at timestamptz not null default now(), ended_at timestamptz,
 last_checkpoint_at timestamptz not null default now(), unique(participant_id,session_number),
 foreign key(participant_id, study_id) references public.participants(id,study_id),
 foreign key(protocol_id, study_id) references public.protocols(id,study_id)
);
create table public.trials (
 id uuid primary key, session_id uuid not null references public.sessions, step_id text not null,
 step_index int not null, experiment_type text not null, status text not null check(status in ('running','completed','interrupted','invalid')),
 completion_reason text, started_at timestamptz not null default now(), ended_at timestamptz, client_ended_at timestamptz,
 quality_status text not null default 'unreviewed' check (quality_status in ('unreviewed','valid','flagged','invalid','excluded','needs_review')),
 configuration_snapshot jsonb not null, reference_duration_ms double precision check(reference_duration_ms >= 0)
);
create unique index one_final_trial on public.trials(session_id,step_index) where status in ('running','completed','invalid');
create index trials_session on public.trials(session_id,step_index,started_at);
create table public.events (
 id uuid primary key, session_id uuid not null references public.sessions, trial_id uuid not null references public.trials,
 step_id text not null, sequence_number bigint not null check(sequence_number > 0), event_type text not null,
 client_timestamp timestamptz not null, monotonic_elapsed_ms double precision not null check(monotonic_elapsed_ms between 0 and 14400000),
 server_received_at timestamptz not null default now(), payload jsonb not null default '{}',
 protocol_version int not null, app_version text not null, schema_version int not null check(schema_version=1),
 unique(trial_id,sequence_number)
);
create index events_session on public.events(session_id,server_received_at);
create table public.timing_segments (
 id uuid primary key, trial_id uuid not null references public.trials, segment_index int not null, local_time_origin double precision not null,
 monotonic_start double precision not null, monotonic_end double precision not null,
 elapsed_ms double precision not null, foreground_ms double precision not null, active_ms double precision not null,
 effective_ms double precision not null, buffering_ms double precision not null, paused_ms double precision not null,
 hidden_ms double precision not null, loading_ms double precision not null, intervention_ms double precision not null,
 unknown_gap boolean not null, end_reason text not null, unique(trial_id,segment_index),
 check(monotonic_start>=0 and monotonic_end>=monotonic_start and elapsed_ms between 0 and 14400000
 and abs(elapsed_ms - (foreground_ms + hidden_ms)) < 2 and foreground_ms >= 0 and hidden_ms >= 0
 and active_ms between 0 and foreground_ms + 1 and effective_ms between 0 and active_ms + 1
 and buffering_ms between 0 and elapsed_ms + 1 and paused_ms between 0 and elapsed_ms + 1
 and loading_ms between 0 and elapsed_ms + 1 and intervention_ms between 0 and elapsed_ms + 1)
);
create table public.calibration_results (
 trial_id uuid primary key references public.trials, target_duration_ms double precision not null check(target_duration_ms > 0),
 actual_stop_duration_ms double precision check(actual_stop_duration_ms >= 0),
 signed_error_ms double precision generated always as (actual_stop_duration_ms-target_duration_ms) stored,
 signed_relative_error double precision generated always as ((actual_stop_duration_ms-target_duration_ms)/target_duration_ms) stored,
 absolute_relative_error double precision generated always as (abs(actual_stop_duration_ms-target_duration_ms)/target_duration_ms) stored
);
create table public.estimation_results (
 trial_id uuid references public.trials, exposure_trial_id uuid references public.trials, primary key(trial_id,exposure_trial_id),
 estimated_duration_ms double precision check(estimated_duration_ms >= 0), reference_actual_duration_ms double precision check(reference_actual_duration_ms >= 0),
 estimation_ratio double precision generated always as (estimated_duration_ms/nullif(reference_actual_duration_ms,0)) stored,
 signed_estimation_error_ms double precision generated always as (estimated_duration_ms-reference_actual_duration_ms) stored,
 signed_relative_estimation_error double precision generated always as ((estimated_duration_ms-reference_actual_duration_ms)/nullif(reference_actual_duration_ms,0)) stored,
 absolute_relative_estimation_error double precision generated always as (abs(estimated_duration_ms-reference_actual_duration_ms)/nullif(reference_actual_duration_ms,0)) stored,
 passage smallint check(passage between 1 and 5), interest smallint check(interest between 1 and 5),
 engagement smallint check(engagement between 1 and 5), expected text check(expected in ('yes','no','unsure','declined'))
);
create table public.prediction_results (
 trial_id uuid primary key references public.trials, execution_trial_id uuid unique references public.trials,
 predicted_duration_ms double precision not null check(predicted_duration_ms >= 0),
 actual_completion_duration_ms double precision check(actual_completion_duration_ms >= 0),
 planning_gap_ms double precision generated always as (actual_completion_duration_ms-predicted_duration_ms) stored,
 planning_relative_error double precision generated always as ((actual_completion_duration_ms-predicted_duration_ms)/nullif(predicted_duration_ms,0)) stored
);
create table public.intervention_results (
 trial_id uuid primary key references public.trials, condition text not null check(condition in ('ordinary','anchor')),
 planned_duration_ms double precision not null check(planned_duration_ms > 0), actual_stop_duration_ms double precision check(actual_stop_duration_ms >= 0),
 stop_reason text not null, tolerance_ms double precision not null check(tolerance_ms >= 0),
 signed_stop_gap_ms double precision generated always as (actual_stop_duration_ms-planned_duration_ms) stored,
 absolute_stop_gap_ms double precision generated always as (abs(actual_stop_duration_ms-planned_duration_ms)) stored,
 overrun_ms double precision generated always as (case when actual_stop_duration_ms is not null then greatest(0, actual_stop_duration_ms-planned_duration_ms) end) stored,
 on_plan_stop boolean generated always as (case when actual_stop_duration_ms is not null then stop_reason in ('voluntary_stop','anchor_stop') and abs(actual_stop_duration_ms-planned_duration_ms) <= tolerance_ms end) stored,
 anchor_eligible_ms double precision check(anchor_eligible_ms >= 0), anchor_trigger_ms double precision check(anchor_trigger_ms >= 0),
 anchor_boundary text check(anchor_boundary in ('next','ended')), anchor_response text, anchor_response_ms double precision check(anchor_response_ms >= 0)
);
create table public.survey_responses (
 trial_id uuid references public.trials, question_id text not null, question_version int not null check(question_version > 0),
 option_ids jsonb, numeric_value double precision, text_value text check(length(text_value)<=500),
 shown_at timestamptz not null, answered_at timestamptz not null, response_duration_ms double precision not null check(response_duration_ms between 0 and 14400000),
 skipped boolean not null, skipped_reason text, primary key(trial_id,question_id)
);
create table public.video_playbacks (
 id uuid primary key, trial_id uuid not null references public.trials, media_id uuid not null references public.media_items,
 media_version int not null, playlist_id uuid not null references public.playlists, feed_position int not null check(feed_position>=0),
 visit_index int not null check(visit_index>0), entered_at timestamptz not null, left_at timestamptz not null,
 start_position_ms double precision not null check(start_position_ms>=0), end_position_ms double precision not null check(end_position_ms>=0),
 effective_playback_ms double precision not null check(effective_playback_ms>=0), buffering_ms double precision not null check(buffering_ms>=0),
 paused_ms double precision not null check(paused_ms>=0), visible_ms double precision not null check(visible_ms>=0),
 loop_count int not null check(loop_count>=0), muted boolean not null, leave_reason text not null, error_code int
);
create table public.quality_flags (
 id uuid primary key default gen_random_uuid(), trial_id uuid not null references public.trials,
 rule_id text not null, severity text not null default 'review', evidence jsonb not null default '{}',
 automatic boolean not null default true, reviewed_by uuid references auth.users, reviewed_at timestamptz,
 resolution text, unique(trial_id,rule_id)
);
create table public.audit_logs (
 id bigint generated always as identity primary key, study_id uuid not null references public.studies,
 actor uuid references auth.users, action text not null, entity text not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.exports (
 id uuid primary key default gen_random_uuid(), study_id uuid not null references public.studies, actor uuid not null references auth.users,
 filters jsonb not null, created_at timestamptz not null default now()
);
create index participants_study_created on public.participants(study_id, created_at desc);
create index assignments_protocol on public.assignments(protocol_id);
create index sessions_study on public.sessions(study_id, started_at desc);
create index playbacks_trial on public.video_playbacks(trial_id);
create index audits_study on public.audit_logs(study_id,created_at desc);
