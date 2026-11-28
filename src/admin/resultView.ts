import { stepNames } from '../core/templates'
import type { StepKind } from '../core/types'
import type { Entry, Trial } from './data'

const numeric = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function duration(value: unknown, signed=false) {
  return finite(value) ? (signed && value>0 ? '+' : '') + numeric.format(value/1000) + ' 秒' : '—'
}
export function percent(value: unknown) {
  return finite(value) ? numeric.format(value*100) + '%' : '—'
}
export function sumField(rows: Entry[], key: string) {
  const values=rows.map(row=>row[key]).filter(finite)
  return values.length ? values.reduce((total,value)=>total+value,0) : null
}
export function trialTitle(trial: Trial | undefined) {
  return trial?.configuration_snapshot?.title || stepNames[trial?.experiment_type as StepKind] || trial?.step_id || '阶段'
}

const reasons: Record<string,string> = {
  completed:'按流程完成', fixed_exposure:'达到设定时长', voluntary_stop:'参与者主动结束', anchor_stop:'在提示中选择结束',
  safety_cap:'达到安全时限', technical_error:'技术故障', participant_withdrawal:'参与者退出', interruption:'活动中断',
  protocol_abort:'协议终止', next:'划到下一条', previous:'划回上一条', retry:'重试视频', ended:'播放结束',
  elapsed_ms:'连续经过时间', active_ms:'前台有效活动', effective_ms:'有效播放',
  unable:'无法估计', unsure:'不确定', declined:'不愿回答', participant_skip:'主动跳过', not_applicable:'不适用',
  ordinary:'普通条件', anchor:'TimeAnchor', stop:'选择结束', continue:'选择继续', timeout:'未在时限内回应',
  dismissed:'提示已关闭', yes:'是', no:'否',
}
const qualityRules: Record<string,string> = {
  unknown_gap:'存在无法计量的中断', trial_interrupted:'试次中断或未完成', long_hidden:'后台时间达到复核阈值',
  media_without_confirmed_frames:'未记录到有效播放', media_error:'视频播放故障', safety_cap:'达到安全时限',
  anchor_not_shown:'未触发 TimeAnchor 提示', reported_counting:'参与者报告有默数', reported_external_clock:'参与者报告使用外部计时',
}
export const displayReason = (value: unknown) => typeof value==='string' && value ? reasons[value] ?? value : '—'
export const qualityRule = (value: unknown) => typeof value==='string' ? qualityRules[value] ?? value : '—'

export const eventNames: Record<string,string> = {
  trial_started:'开始阶段', trial_ended:'结束阶段', trial_recovered:'中断后恢复', phase_changed:'流程状态改变', video_playing:'开始播放',
  video_pause:'暂停播放', video_resume:'恢复播放', video_changed:'切换视频', video_waiting:'等待缓冲', video_stalled:'下载停顿',
  video_error:'视频错误', video_ended:'视频播完', video_revisit:'回看视频', video_impression:'视频出现',
  feed_enter:'进入短视频流', feed_exit:'离开短视频流', swipe_next:'向下一条划动', swipe_previous:'向上一条划动',
  reading_timing_started:'阅读开始计时', reading_scroll:'阅读滚动', article_end_reached:'抵达篇尾', article_displayed:'显示文章',
  visibility_change:'页面可见状态改变', page_hidden:'切到后台', page_visible:'回到前台',
  anchor_displayed:'显示 TimeAnchor', anchor_stop:'提示后结束', anchor_continue:'提示后继续',
  exit_dialog_open:'打开退出确认', survey_answered:'提交回答',
}
