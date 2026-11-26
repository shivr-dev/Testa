import { createClient } from '@supabase/supabase-js'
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
export const supabase = url && key && isPublicKey(key) ? createClient(url, key, { auth:{ storageKey:'timegap-auth-v1' } }) : null

export function backend() {
  if (!supabase) throw new Error('此站点还未连接研究数据库。')
  return supabase
}
export async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const result = await backend().rpc(name, args).abortSignal(AbortSignal.timeout(14000))
  if (result.error) throw result.error
  return result.data as T
}
export type StudyInfo = Pick<Definition,'summary'|'contact'|'consent_copy'|'consent_version'|'retention'|'withdrawal'|'maximum_session_ms'> & {
  name:string
  environment:'pilot'|'formal'
  protocol_id:string
  version:number
}
export async function joinStudy(slug: string, invite: string, info: StudyInfo, grade: string, captchaToken?: string) {
  const client = backend()
  const { data } = await client.auth.getSession()
  if (data.session && !data.session.user.is_anonymous) throw new Error('请使用独立浏览器窗口参与研究。')
  if (!data.session) {
    const auth = await client.auth.signInAnonymously({ options: { captchaToken } })
    if (auth.error) throw auth.error
  }
  return rpc<Session>('tg_join', { slug_input:slug, invite:invite.trim(), expected_protocol:info.protocol_id,
    consent_version_input:info.consent_version, grade:grade || null, app:appVersion })
}
export async function mySessions() {
  if (!supabase) return []
  const result = await supabase.auth.getSession()
  if (!result.data.session?.user.is_anonymous) return []
  return rpc<Session[]>('tg_my_sessions')
}
export const beginTrial = (s: Session, trial: string) => rpc<{trial_id:string; started_at:string}>('tg_begin',
  { session_input:s.id, trial_input:trial, step_input:s.steps[s.index].id, position_input:s.index })
export const sendEvents = (id: string, items: StudyEvent[]) => rpc<number>('tg_events', { session_input:id, items })
export const sendTrial = (body: TrialSubmission) => rpc<Session>('tg_submit', { body })
export const withdraw = (id: string, request: boolean) => rpc<Session>('tg_withdraw', { session_input:id, request_data:request })

export async function mediaSource(item: Video, local: boolean) {
  if (item.provider === 'development' && local && item.url?.startsWith(import.meta.env.BASE_URL + 'media/')) return item.url
  if (item.provider === 'direct' && item.url?.startsWith('https://')) return item.url
  if (item.provider === 'hosted' && item.path) {
    const { data, error } = await backend().storage.from('timegap-media').createSignedUrl(item.path, 4 * 60 * 60)
    if (error || !data) throw error ?? new Error('无法取得视频访问链接。')
    return data.signedUrl
  }
  throw new Error('此来源无法用于可测量的研究播放。')
}
export function errorText(error: unknown) {
  const code = error && typeof error === 'object' && 'message' in error ? String(error.message) : ''
  const known: Record<string,string> = {
    invalid_or_used_invite:'邀请码无效、已使用或已过期。请联系研究团队。',
    study_consent_changed:'研究协议已有更新。请重新打开参与说明。',
    session_closed:'此会话已关闭或已过期。请联系研究团队。',
    researcher_required:'此账号没有该项目的编辑权限。',
    protocol_locked:'该版本已锁定，请创建新版本。',
    media_unapproved_or_snapshot_mismatch:'素材的版本或审核状态已变化。请刷新素材集合。',
    adapter_not_approved:'活动适配器尚未获准发布。',
    session_forbidden:'当前身份无法访问此会话。',
  }
  if (/fetch|network|timeout|aborted|offline/i.test(code)) return '连接暂时中断。请检查网络后重试。'
  return known[code] ?? (code || '操作未完成，请重试。')
}
