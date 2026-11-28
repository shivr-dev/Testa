import type { Assignment, Definition, Environment, Question, Session, Step } from './types'

export const stepKinds: Step['type'][] = ['information','consent','time_calibration','video_exposure','reading_exposure','interactive_activity',
  'time_estimation','task_prediction','task_execution','subjective_rating','autonomous_stop','time_anchor','survey','break','completion']
export const videoKinds = ['video_exposure', 'autonomous_stop', 'time_anchor']
export const timedKinds = [...videoKinds, 'reading_exposure', 'time_calibration', 'interactive_activity', 'task_execution']
export const keyPattern = /^[a-zA-Z0-9_-]{1,64}$/

export function orderedSteps(def: Definition, assignment: Assignment) {
  const group = def.groups.find(row => row.id === assignment.main_group)
  const steps = (group ? group.sequence.map(id => def.steps.find(step => step.id === id)) : def.steps)
    .filter((step): step is Step => Boolean(step?.enabled))
  for (const pair of def.pairs) {
    const order = pair.kind === 'activity' ? assignment.activity_order : assignment.intervention_order
    if (order !== 'BA') continue
    const a = steps.findIndex(s => s.id === pair.a)
    const b = steps.findIndex(s => s.id === pair.b)
    if (a >= 0 && b >= 0) [steps[a], steps[b]] = [steps[b], steps[a]]
  }
  const firstIntervention = def.pairs.find(pair => pair.kind === 'intervention')
  const firstId = firstIntervention ? steps.find(step => step.id === firstIntervention.a || step.id === firstIntervention.b)?.id : null
  return steps.flatMap(step => {
    let result = step
    if (step.playlists) {
      const reverse = assignment.playlist_order === 'BA'
      const offset = firstId && step.id !== firstId ? 1 : 0
      result = { ...step, playlist: step.playlists[reverse ? 1 - offset : offset] }
    }
    if (step.type === 'time_calibration' && step.targets_ms?.length) {
      return step.targets_ms.flatMap((target_ms, index) => {
        const trial: Step = { ...result, target_ms, targets_ms: undefined, id: index ? `${step.id}--${index + 1}` : step.id }
        if (index && step.break_ms) return [{ id: `${trial.id}--rest`, type: 'break', title: '休息片刻', instruction: '', minimum_ms: step.break_ms, enabled: true } as Step, trial]
        return [trial]
      })
    }
    return [result]
  })
}
const emptyAssignment: Assignment = { main_group: null, activity_order: null, intervention_order: null, playlist_order: null, algorithm_version: 'none' }
const positive = (v: number | undefined) => typeof v === 'number' && Number.isFinite(v) && v > 0

export function validateDefinition(def: Definition, environment: Environment) {
  const issues: string[] = []
  if (!Array.isArray(def?.steps) || !Array.isArray(def?.groups) || !Array.isArray(def?.playlists) ||
      !Array.isArray(def?.pairs) || !def.randomization || !def.quality) return ['协议结构不完整。']
  const live = ['pilot', 'formal'].includes(environment)
  if (!positive(def.maximum_session_ms) || def.maximum_session_ms > 14_400_000) issues.push('需要有效的会话上限。')
  if (live && [def.summary, def.contact, def.consent_copy, def.consent_version, def.withdrawal, def.retention, def.approval_reference]
    .some(value => !value?.trim())) issues.push('补齐研究说明、联系渠道、同意与审批、撤回及保留政策。')
  if (environment === 'formal' && (!def.verified_devices || !def.randomization.groups)) issues.push('正式研究需完成现场设备验证并启用三组分配。')
  if (def.randomization.groups && (def.groups.length !== 3 || new Set(def.groups.map(group => group.id)).size !== 3 ||
    def.groups.some(group => !keyPattern.test(group.id) || !group.condition.trim() || !group.sequence.length ||
      new Set(group.sequence).size !== group.sequence.length || group.sequence.some(id => !def.steps.some(s => s.id === id && s.enabled)))))
    issues.push('为三个不同组定义条件与有效流程。')
  if (!def.steps.length || new Set(def.steps.map(s => s.id)).size !== def.steps.length ||
      def.steps.some(s => !keyPattern.test(s.id) || !stepKinds.includes(s.type) || !s.title.trim())) issues.push('步骤需要唯一的 ID、类型和名称。')
  for (const step of def.steps.filter(s => s.enabled)) {
    const report = (description: string) => issues.push(`${step.title} · ${description}`)
    if (timedKinds.includes(step.type) && (!positive(step.maximum_ms) || step.maximum_ms! > def.maximum_session_ms)) report('配置安全上限。')
    if (['interactive_activity','task_execution'].includes(step.type) && (live || step.adapter !== 'development-check'))
      report('缺少已验证的现场活动适配器。')
    if (step.type === 'time_calibration' && (!(step.targets_ms?.length ? step.targets_ms : [step.target_ms])
      .every(target => positive(target) && target! < (step.maximum_ms ?? 0)) || (step.targets_ms?.length ?? 0) > 25)) report('配置有效校验目标及试次数。')
    if (step.type === 'video_exposure' && (!positive(step.fixed_ms) || step.fixed_ms! >= (step.maximum_ms ?? 0))) report('配置固定暴露时长。')
    if (step.personalized_feed && (step.type !== 'video_exposure' || environment === 'formal')) report('个性化排序仅用于预试验的短视频体验。')
    if (['autonomous_stop','time_anchor'].includes(step.type)) {
      if (!positive(step.planned_ms) || step.planned_ms! >= (step.maximum_ms ?? 0) || !Number.isFinite(step.tolerance_ms) || step.tolerance_ms! < 0)
        report('配置计划时长及容许区间。')
      if (step.type === 'time_anchor' && (!step.anchor?.copy?.trim() || !step.anchor.boundaries.length || step.anchor.start_ms < 0 ||
          !positive(step.anchor.wait_ms) || step.anchor.start_ms > step.anchor.end_ms || step.anchor.end_ms >= (step.maximum_ms ?? 0) ||
          step.anchor.fallback !== 'none')) report('配置有效的自然断点窗口。')
    }
    if (videoKinds.includes(step.type)) {
      if (!step.reference || !['elapsed_ms','active_ms','effective_ms'].includes(step.reference)) report('明确计时基准。')
      const lists = step.playlists ?? [step.playlist]
      if (lists.some(id => {
        const list = def.playlists.find(p => p.id === id)
        return !list?.videos.length || (live && list.videos.some(v =>
          v.review_status !== 'approved' || !v.age_approved || !v.playback_verified || !v.license || !v.evidence ||
          !(v.provider === 'hosted' && v.path && v.sha256 || v.provider === 'direct' && /^https:\/\//.test(v.url ?? '') && environment === 'pilot')))
      })) report('选择已审核并验证的真实视频集合。')
    }
    if (step.type === 'survey' && (!step.questions?.length || issuesInQuestions(step.questions).length)) report('问卷内容或分支无效。')
    if (step.type === 'reading_exposure') {
      const articles=step.reading_articles??[]
      if (!articles.length||articles.length>12||articles.some(a=>!a.content?.trim()||(live&&a.review_status!=='approved')))
        report('选择已批准的阅读材料。')
      if (!step.reading_policy||!['wait','reread','next','finish'].includes(step.reading_policy)||
          !step.reference||!['elapsed_ms','active_ms'].includes(step.reference)||
          (step.reading_policy==='finish'?step.fixed_ms!==undefined:!positive(step.fixed_ms)||step.fixed_ms!>=step.maximum_ms!))
        report('填写有效的阅读结束规则及计时口径。')
    }
    if (step.type === 'time_estimation') {
      const measures=step.measure ?? []
      const kinds=measures.map(id=>def.steps.find(row=>row.id===id)?.type)
      const validPair=measures.length===2 && kinds.includes('video_exposure') && (step.estimation_method==='interval_v1' ? kinds.includes('reading_exposure') : !live&&kinds.includes('interactive_activity'))
      const pilotSingle=environment!=='formal' && step.technical_pilot && measures.length===1 && kinds[0]==='video_exposure'
      if (!validPair && !pilotSingle) report('区间估时需绑定已完成的短视频和阅读活动。单视频仅用于技术预试验。')
    }
    if (environment==='formal' && step.type==='time_anchor' &&
      (!def.randomization.intervention || !def.pairs.some(pair=>pair.kind==='intervention'&&(pair.a===step.id||pair.b===step.id))))
      report('正式干预需与普通条件配对并平衡顺序。')
  }
  for (const pair of def.pairs) {
    const first = def.steps.find(step => step.id === pair.a && step.enabled)
    const second = def.steps.find(step => step.id === pair.b && step.enabled)
    if (!first || !second || first === second) issues.push('对照节点必须是两个不同的有效步骤。')
    if (pair.kind === 'intervention' && (!first || !second || ![first.type,second.type].includes('autonomous_stop') ||
      ![first.type,second.type].includes('time_anchor') || first.planned_ms !== second.planned_ms ||
      first.maximum_ms !== second.maximum_ms || first.reference !== second.reference || first.tolerance_ms !== second.tolerance_ms ||
      (live && (!first.playlists || JSON.stringify(first.playlists) !== JSON.stringify(second.playlists) || first.playlists[0] === first.playlists[1]))))
      issues.push('普通与 TimeAnchor 需共享停止参数并使用两个独立素材集合。')
  }
  const orders = def.randomization.groups ? def.groups.map(g => g.id) : [null]
  for (const main_group of orders) {
    for (const order of ['AB','BA'] as const) {
      const sequence = orderedSteps(def, { ...emptyAssignment, main_group,
        activity_order: def.randomization.activity ? order : null, intervention_order: def.randomization.intervention ? order : null })
      if (!sequence.length || sequence.at(-1)?.type !== 'completion' || sequence.slice(0,-1).some(s => s.type === 'completion'))
        issues.push('每条流程须以唯一的完成节点结束。')
      sequence.forEach((step, index) => {
        const before = sequence.slice(0, index)
        if ([...(step.prerequisites ?? []), ...(step.measure ?? [])].some(id => !before.some(row => row.id === id)))
          issues.push(`${step.title} 的前置任务尚未完成。`)
        if (step.type === 'task_execution' && !before.some(row => row.type === 'task_prediction'))
          issues.push(`${step.title} 之前需输入预计时长。`)
        if (step.type === 'time_estimation' && step.measure?.some(id => !before.some(row => row.id === id &&
              ['interactive_activity','video_exposure','reading_exposure'].includes(row.type))))
          issues.push('估时的引用必须来自已完成的活动。')
        if (step.type==='time_estimation'&&step.estimation_method==='interval_v1'&&step.measure) {
          const first=sequence.findIndex(row=>step.measure!.includes(row.id))
          const last=sequence.map(row=>step.measure!.includes(row.id)).lastIndexOf(true)
          if(first>=0&&before.slice(first+1,last).some(row=>row.type!=='break'))
            issues.push('视频与阅读之间只允许中性过渡。')
        }
        if (step.type === 'survey' && step.questions?.some(q => q.phase !== 'pre_experiment_safe') &&
          sequence.slice(index + 1).some(row => timedKinds.includes(row.type)))
          issues.push('包含时间提示的问卷需置于相关行为实验之后。')
      })
    }
  }
  return [...new Set(issues)]
}

export function issuesInQuestions(questions: Question[]) {
  return questions.flatMap((q, index) => {
    const options = q.options ?? []
    if (!keyPattern.test(q.id) || !q.text.trim() || !['single','multiple','scale5','scale7','number','time','text'].includes(q.type) || !Number.isInteger(q.version) || q.version < 1 ||
        questions.findIndex(other => other.id === q.id) !== index ||
        (['single','multiple','scale5','scale7'].includes(q.type) && (options.length < 2 ||
          new Set(options.map(o => o.id)).size !== options.length || options.some(o => !keyPattern.test(o.id) || !o.label.trim()))) ||
        (q.when && !questions.slice(0,index).some(other => other.id === q.when?.question && other.options?.some(o => o.id === q.when?.equals))))
      return [q.id]
    return []
  })
}

export function localSession(def: Definition, environment: 'development' | 'demo', assignment: Partial<Assignment> = {}): Session {
  const allocation = { ...emptyAssignment, ...assignment }
  return {
    id: crypto.randomUUID(), study_id: 'local', participant_code: 'LOCAL', protocol_id: 'local', protocol_version: 1,
    environment, status: 'in_progress', index: 0, steps: orderedSteps(def, allocation), definition: def,
    assignment: allocation, deadline: new Date(Date.now() + def.maximum_session_ms).toISOString(),
  }
}
