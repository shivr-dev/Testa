import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Definition, Session, StudyEvent, TrialSubmission, Video } from '../core/types'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const appVersion = import.meta.env.VITE_APP_VERSION?.trim() || '1.0.0'
function isPublicKey(value: string) {
  if (value.startsWith('sb_publishable_')) return true
  try {
    return JSON.parse(atob(value.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role === 'anon'
  } catch { return false }
}
const researcherStorage = 'timegap-auth-v1'
const participantStorage = 'timegap-participant-auth-v1'

function migrateParticipantSession() {
  try {
    const raw = localStorage.getItem(researcherStorage)
    if (!raw) return
    const session = JSON.parse(raw)
    if (session?.user?.is_anonymous !== true || !session.access_token || !session.refresh_token) return
    if (!localStorage.getItem(participantStorage)) localStorage.setItem(participantStorage, raw)
    localStorage.removeItem(researcherStorage)
  } catch {
    // A blocked store or unreadable session is handled by the auth client.
  }
}

const connected = url && key && isPublicKey(key)
if (connected) migrateParticipantSession()
export const supabase = connected ? createClient(url, key, { auth:{ storageKey:researcherStorage } }) : null
const participant = connected ? createClient(url, key, {
  auth:{ storageKey:participantStorage, detectSessionInUrl:false },
}) : null

export function backend() {
  if (!supabase) throw new Error('此站点还未连接研究数据库。')
  return supabase
}

function participantBackend() {
  if (!participant) throw new Error('此站点还未连接研究数据库。')
  return participant
}

async function callRpc<T>(client: SupabaseClient, name: string, args?: Record<string, unknown>): Promise<T> {
  const result = await client.rpc(name, args).abortSignal(AbortSignal.timeout(14000))
  if (result.error) throw result.error
  return result.data as T
}
export const rpc = <T>(name: string, args?: Record<string, unknown>) => callRpc<T>(backend(), name, args)
const participantRpc = <T>(name: string, args?: Record<string, unknown>) => callRpc<T>(participantBackend(), name, args)
export type StudyInfo = Pick<Definition,'summary'|'contact'|'consent_copy'|'consent_version'|'retention'|'withdrawal'|'maximum_session_ms'> & {
  name:string
  environment:'pilot'|'formal'
  protocol_id:string
  version:number
}
export const studyInfo = (slug: string) => participantRpc<StudyInfo | null>('tg_study_info', {slug_input:slug})

export async function joinStudy(slug: string, invite: string, info: StudyInfo, grade: string, captchaToken?: string) {
  const client = participantBackend()
  const { data, error } = await client.auth.getSession()
  if (error) throw error
  if (!data.session?.user.is_anonymous) {
    const auth = await client.auth.signInAnonymously({ options: { captchaToken } })
    if (auth.error) throw auth.error
  }
  return participantRpc<Session>('tg_join', { slug_input:slug, invite:invite.trim(), expected_protocol:info.protocol_id,
    consent_version_input:info.consent_version, grade:grade || null, app:appVersion })
}
export async function mySessions() {
  if (!participant) return []
  const result = await participant.auth.getSession()
  if (result.error) throw result.error
  if (!result.data.session?.user.is_anonymous) return []
  return participantRpc<Session[]>('tg_my_sessions')
}
export const beginTrial = (s: Session, trial: string) => participantRpc<{trial_id:string; started_at:string}>('tg_begin',
  { session_input:s.id, trial_input:trial, step_input:s.steps[s.index].id, position_input:s.index })
export const sendEvents = (id: string, items: StudyEvent[]) => participantRpc<number>('tg_events', { session_input:id, items })
export const sendTrial = (body: TrialSubmission) => participantRpc<Session>('tg_submit', { body })
export const withdraw = (id: string, request: boolean) => participantRpc<Session>('tg_withdraw', { session_input:id, request_data:request })

export async function mediaSource(item: Video, local: boolean, role: 'participant' | 'researcher') {
  if (item.provider === 'development' && local && item.url?.startsWith(import.meta.env.BASE_URL + 'media/')) return item.url
  if (item.provider === 'direct' && item.url?.startsWith('https://')) return item.url
  if (item.provider === 'hosted' && item.path) {
    const client = role === 'participant' ? participantBackend() : backend()
    const { data, error } = await client.storage.from('timegap-media').createSignedUrl(item.path, 4 * 60 * 60)
    if (error || !data) throw error ?? new Error('无法取得视频访问链接。')
    return data.signedUrl
  }
  throw new Error('此来源无法用于可测量的研究播放。')
}
export function errorText(error: unknown) {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : ''
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  const known: Record<string,string> = {
    invalid_or_used_invite:'邀请码无效、已使用或已过期。请联系研究团队。',
    study_consent_changed:'研究协议已有更新。请重新打开参与说明。',
    session_closed:'此会话已关闭或已过期。请联系研究团队。',
    researcher_required:'此账号没有该项目的编辑权限。',
    protocol_locked:'该版本已锁定，请创建新版本。',
    media_unapproved_or_snapshot_mismatch:'素材的版本或审核状态已变化。请刷新素材集合。',
    adapter_not_approved:'活动适配器尚未获准发布。',
    session_forbidden:'当前身份无法访问此会话。',
    anonymous_provider_disabled:'此研究暂未启用匿名参与。请联系研究团队。',
  }
  if (/fetch|network|timeout|aborted|offline/i.test(message)) return '连接暂时中断。请检查网络后重试。'
  return known[code] ?? known[message] ?? (message || '操作未完成，请重试。')
}
