import type { Definition, Question, Step, Video } from './types'

const options = (entries: [string, string][]) => entries.map(([id, label]) => ({ id, label }))
const choices = (id: string, text: string, entries: [string, string][], dimension: string): Question => ({
  id, version: 1, text, type: 'single', phase: 'final_survey', options: options([...entries, ['na','不适用'], ['unsure','记不清／不确定'], ['decline','不愿回答']]), dimension,
})
const scale = (id: string, text: string, left: string, right: string, dimension: string): Question => ({
  ...choices(id,text,Array.from({ length: 5 }, (_, i) => [String(i+1), i === 0 ? `1 · ${left}` : i === 4 ? `5 · ${right}` : String(i+1)]),dimension),
  type: 'scale5',
})
export const surveyDraft: Question[] = [
  choices('q1','最近一周，有几次娱乐活动实际比你计划的时间更久？', [['0','0 次'],['1','1–2 次'],['2','3–4 次'],['3','5 次或更多']], '计划超时经历'),
  choices('q2','这些情况最常发生在哪类活动中？', [['video','短视频'],['games','游戏'],['social','聊天或社交媒体'],['other','其他']], '娱乐类型'),
  choices('q3','你通常怎样决定什么时候结束刷视频？', [['plan','达到计划时间'],['content','当前内容看完'],['notice','收到提醒'],['other','其他']], '停止策略'),
  choices('q4','如果曾推迟结束娱乐，最常见的原因是什么？', [['next','想继续看看接下来的内容'],['lost','没留意时间'],['friends','在等朋友或一起玩'],['other','其他']], '数字内容环境'),
  choices('q5','最近一周，作业实际用时通常比你预计的更长还是更短？', [['long','更长'],['similar','差不多'],['short','更短']], '学习时间预估'),
  scale('q6','作业截止时间和老师安排在多大程度上决定你的任务顺序？','影响很小','影响很大','学校时间压力'),
  scale('q7','朋友发消息时，你感到需要尽快回复的情况有多频繁？','从不','总是','同伴期待'),
  choices('q8','放学后休闲时间的安排通常主要由谁决定？', [['self','我自己'],['guardian','家人'],['joint','我和家人一起'],['other','其他']], '家庭及外部安排'),
  scale('q9','你觉得自己对休闲时间有多大的自主决定权？','很小','很大','时间自主权'),
  choices('q10','你最希望时间辅助工具提供哪一种帮助？', [['plan','帮助制定计划'],['remind','在合适的时机提醒'],['reflect','回看计划和实际时间'],['none','暂时不需要']], '技术干预需求'),
]
export const calibrationQuestions = [
  choices('counted_seconds','刚才你是否在心里默数秒数？', [['yes','是'],['no','否']], '计时策略'),
  choices('used_external_clock','刚才你是否查看过其他时钟或使用计时工具？', [['yes','是'],['no','否']], '计时策略'),
  choices('reported_strategy','你主要根据什么判断时间？', [['feeling','自己对时间的感觉'],['counting','默数'],['external','外部提示'],['other','其他方式']], '计时策略'),
]
export const stepNames: Record<Step['type'], string> = {
  information:'参与说明', consent:'同意确认', time_calibration:'基础时间校验', video_exposure:'短视频体验',
  interactive_activity:'互动活动', time_estimation:'回顾性时间估计', task_prediction:'预计任务耗时',
  task_execution:'任务执行', subjective_rating:'主观体验', autonomous_stop:'自主停止',
  time_anchor:'TimeAnchor', survey:'研究问卷', break:'阶段过渡', completion:'完成研究',
}
export const newStep = (type: Step['type']): Step => ({
  id: crypto.randomUUID(), type, title: stepNames[type], instruction: '', enabled: true, required: true,
  ...(type === 'survey' ? { questions: structuredClone(surveyDraft) } : {}),
  ...(type === 'time_calibration' ? { questions: structuredClone(calibrationQuestions) } : {}),
})
export const blankDefinition = (): Definition => ({
  summary: '', contact: '', consent_copy: '', consent_version: '', withdrawal: '', retention: '', approval_reference: '',
  verified_devices: false, maximum_session_ms: 0,
  steps: [newStep('completion')], playlists: [],
  groups: ['group-1','group-2','group-3'].map(id => ({ id, condition: '', sequence: [] })),
  pairs: [], randomization: { groups: false, activity: false, intervention: false, playlist: false },
  quality: { hidden_threshold_ms: 0 },
})
const mediaBase = import.meta.env.BASE_URL + 'media/'
export const demoVideos: Video[] = [
  { id:'clouds', title:'飞越云层', url:mediaBase+'clouds.mp4', provider:'development', version:1, attribution:'L. Shyamal · CC0' },
  { id:'water', title:'水面倒影', url:mediaBase+'water.mp4', provider:'development', version:1, attribution:'17davidsons · CC0' },
]
export function demoDefinition(variant: 'standard' | 'pair' = 'standard'): Definition {
  const def = blankDefinition()
  const feed: Step = { id:'feed', type:'video_exposure', title:'短视频体验', instruction:'上下滑动浏览内容。轻触画面可以暂停或继续。', enabled:true, maximum_ms:18000,
    fixed_ms:6500, playlist:'demo-media', reference:'elapsed_ms' }
  def.summary = '体验短视频、回顾刚才的活动，并完成一轮基础时间判断。'
  def.maximum_session_ms = 600000
  def.playlists = [{ id:'demo-media',name:'技术演示素材',version:1,videos:demoVideos,repeat:true,strategy:'fixed' }]
  const adapter: Step = { id:'test-activity', type:'interactive_activity', title:'开发测试节点', instruction:'此节点用于验证活动适配器。', enabled:true, adapter:'development-check', maximum_ms:5000, fixed_ms:1200 }
  def.steps = [
    feed, ...(variant === 'pair' ? [adapter, { id:'separator', type:'break' as const, title:'准备下一个阶段', instruction:'准备好后，点击继续。', enabled:true }] : []),
    { id:'estimate', type:'time_estimation', title:'回顾活动', instruction:'根据刚才的体验回答。', enabled:true,
      measure:variant === 'pair' ? ['feed','test-activity'] : ['feed'], technical_pilot:variant === 'standard', max_answer_ms:3600000 },
    { id:'calibration', type:'time_calibration', title:'基础时间判断', instruction:'请凭感觉判断这段时间。尽量避免默数，也请收起其他计时工具。', enabled:true,
      target_ms:5000, maximum_ms:16000, questions:calibrationQuestions },
    { id:'stop', type:'autonomous_stop', title:'自由浏览', instruction:'先记住计划。在你想结束本轮体验时，选择结束。', enabled:true,
      planned_ms:4500, tolerance_ms:1200, maximum_ms:16000, reference:'elapsed_ms', playlist:'demo-media' },
    { id:'anchor', type:'time_anchor', title:'自由浏览', instruction:'先记住计划。在你想结束本轮体验时，选择结束。', enabled:true,
      planned_ms:4500, tolerance_ms:1200, maximum_ms:16000, reference:'elapsed_ms', playlist:'demo-media',
      anchor:{ start_ms:2500, end_ms:9000, wait_ms:6500, boundaries:['next','ended'], fallback:'none',
        copy:'你之前定下的观看计划已经接近目标。你想结束本轮体验，还是继续观看？' } },
    { id:'survey', type:'survey', title:'日常体验', instruction:'结合自己的日常情况回答。', enabled:true, questions:surveyDraft.slice(4,7) },
    { ...newStep('completion'), id:'done' },
  ]
  if (variant === 'pair') def.pairs = [{ kind:'activity', a:'feed', b:'test-activity' }]
  return def
}
