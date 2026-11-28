export type Environment = 'development' | 'demo' | 'pilot' | 'formal'
export type Status = 'draft' | 'pilot' | 'approved' | 'active' | 'archived'
export type StepKind = 'information' | 'consent' | 'time_calibration' | 'video_exposure' |
  'interactive_activity' | 'reading_exposure' | 'time_estimation' | 'task_prediction' | 'task_execution' |
  'subjective_rating' | 'autonomous_stop' | 'time_anchor' | 'survey' | 'break' | 'completion'
export type StopReason = 'voluntary_stop' | 'anchor_stop' | 'safety_cap' | 'technical_error' |
  'participant_withdrawal' | 'interruption' | 'protocol_abort' | 'fixed_exposure' | 'completed'
export type Reference = 'elapsed_ms' | 'active_ms' | 'effective_ms'
export interface Video {
  id: string
  title: string
  provider: 'hosted' | 'direct' | 'development' | 'official_embed'
  url?: string
  path?: string
  source?: string
  attribution?: string
  license?: string
  evidence?: string
  category?: string
  duration_ms?: number
  version: number
  review_status?: 'pending_review' | 'approved' | 'rejected' | 'disabled'
  age_approved?: boolean
  playback_verified?: boolean
  sha256?: string
}
export interface Playlist {
  id: string
  name: string
  version: number
  videos: Video[]
  repeat: boolean
  strategy: 'fixed' | 'balanced' | 'shuffled'
}
export interface ReadingArticle {
  id: string
  title: string
  content: string
  language: 'zh' | 'en' | 'other'
  source: string
  license: string
  version: number
  content_hash?: string
  length_count?: number
  length_method?: string
  review_status?: 'draft' | 'approved'
}
export interface ReadingVisit {
  article_id: string
  article_version: number
  maximum_scroll_depth: number
  reached_article_end: boolean
  scroll_count: number
}
export type EstimateMissing = 'unable' | 'unsure' | 'declined'
export interface EstimateInterval {
  estimated_min_ms?: number
  estimated_max_ms?: number
  missing_reason?: EstimateMissing
  response_duration_ms?: number
  raw_input?: { unit: 'split' | 'seconds'; minimum: string[]; maximum: string[] }
}
export interface Question {
  id: string
  version: number
  text: string
  type: 'single' | 'multiple' | 'scale5' | 'scale7' | 'number' | 'time' | 'text'
  options?: { id: string; label: string }[]
  required?: boolean
  random?: boolean
  max?: number
  dimension?: string
  phase?: 'pre_experiment_safe' | 'after_activity' | 'after_estimation_pair' | 'after_intervention_pair' | 'final_survey'
  when?: { question: string; equals: string }
}
export interface Response {
  question_id: string
  question_version: number
  option_ids?: string[]
  numeric_value?: number
  text_value?: string
  shown_at: string
  answered_at: string
  response_duration_ms: number
  skipped: boolean
  skipped_reason?: 'participant_skip' | 'not_applicable' | 'declined'
}
export interface AnchorConfig {
  start_ms: number
  end_ms: number
  wait_ms: number
  boundaries: ('next' | 'ended')[]
  fallback: 'none'
  copy: string
}
export interface Step {
  id: string
  type: StepKind
  title: string
  instruction: string
  enabled: boolean
  required?: boolean
  prerequisites?: string[]
  maximum_ms?: number
  target_ms?: number
  targets_ms?: number[]
  break_ms?: number
  minimum_ms?: number
  interruption?: 'invalidate' | 'retry'
  adapter?: string
  fixed_ms?: number
  reference?: Reference
  playlist?: string
  playlists?: [string, string]
  personalized_feed?: boolean
  planned_ms?: number
  tolerance_ms?: number
  anchor?: AnchorConfig
  measure?: string[]
  reading_articles?: ReadingArticle[]
  reading_policy?: 'reread' | 'next' | 'wait' | 'finish'
  estimation_method?: 'interval_v1'
  allow_missing_estimate?: boolean
  estimation_order?: 'activity' | 'video_first' | 'reading_first' 
  technical_pilot?: boolean
  max_answer_ms?: number
  questions?: Question[]
}
export interface Definition {
  summary: string
  contact: string
  consent_copy: string
  consent_version: string
  withdrawal: string
  retention: string
  approval_reference: string
  verified_devices: boolean
  maximum_session_ms: number
  steps: Step[]
  playlists: Playlist[]
  groups: { id: string; condition: string; sequence: string[] }[]
  pairs: { kind: 'activity' | 'intervention'; a: string; b: string }[]
  randomization: { groups: boolean; activity: boolean; intervention: boolean; playlist: boolean }
  quality: { hidden_threshold_ms: number }
}
export interface Protocol {
  id: string
  study_id: string
  version: number
  name: string
  status: Status
  definition: Definition
  configuration_hash?: string
}
export interface Assignment {
  main_group: string | null
  activity_order: 'AB' | 'BA' | null
  intervention_order: 'AB' | 'BA' | null
  playlist_order: 'AB' | 'BA' | null
  algorithm_version: string
}
export interface Session {
  id: string
  study_id: string
  participant_code: string
  protocol_id: string
  protocol_version: number
  environment: Environment
  status: 'in_progress' | 'completed' | 'withdrawn' | 'expired' | 'awaiting_sync'
  index: number
  steps: Step[]
  definition: Definition
  assignment: Assignment
  deadline: string
  withdrawal_requested?: boolean
}
export interface TimingSummary {
  elapsed_ms: number
  foreground_ms: number
  active_ms: number
  effective_ms: number
  buffering_ms: number
  paused_ms: number
  hidden_ms: number
  loading_ms: number
  intervention_ms: number
}
export interface TimingSegment extends TimingSummary {
  id: string
  local_time_origin: number
  monotonic_start: number
  monotonic_end: number
  unknown_gap: boolean
  end_reason: string
}
export interface StudyEvent {
  id: string
  session_id: string
  trial_id: string
  step_id: string
  sequence_number: number
  event_type: string
  client_timestamp: string
  monotonic_elapsed_ms: number
  protocol_version: number
  app_version: string
  schema_version: 1
  payload: Record<string, string | number | boolean | null>
}
export interface Playback {
  id: string
  media_id: string
  media_version: number
  playlist_id: string
  feed_position: number
  visit_index: number
  entered_at: string
  left_at: string
  start_position_ms: number
  end_position_ms: number
  effective_playback_ms: number
  buffering_ms: number
  paused_ms: number
  visible_ms: number
  loop_count: number
  muted: boolean
  leave_reason: string
  error_code: number | null
}
export interface Result {
  reason: StopReason
  segments?: TimingSegment[]
  playbacks?: Playback[]
  responses?: Response[]
  reading?: ReadingVisit[]
  estimates?: (EstimateInterval & { step_id: string; estimated_ms?: number; passage?: number; interest?: number; engagement?: number; expected?: string; reference_ms?: number })[]
  prediction_ms?: number
  anchor?: { eligible_ms: number | null; trigger_ms: number | null; boundary: string | null; response: string | null; response_ms: number | null }
}
export interface TrialSubmission extends Result {
  id: string
  session_id: string
  step_id: string
  step_index: number
  protocol_version: number
  started_at: string
  ended_at: string
}
