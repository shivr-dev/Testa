import type { Entry } from './data'

const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)

export function retrospectivePairs(estimates:Entry[],trials:Entry[],sessions:Entry[]) {
  const trialsById=new Map(trials.map(trial=>[trial.id,trial]))
  const sessionsById=new Map(sessions.map(session=>[session.id,session]))
  const byEstimateTrial=new Map<unknown,Entry[]>()
  for(const row of estimates){
    if(row.estimation_method_version!=='interval_v1')continue
    const rows=byEstimateTrial.get(row.trial_id)??[]
    rows.push(row)
    byEstimateTrial.set(row.trial_id,rows)
  }
  return Array.from(byEstimateTrial.entries()).flatMap(([trialId,rows])=>{
    const estimate=trialsById.get(trialId)
    const session=sessionsById.get(estimate?.session_id)
    const find=(kind:string)=>rows.find(row=>{
      const activity=trialsById.get(row.exposure_trial_id)
      return activity?.experiment_type===kind&&activity.session_id===estimate?.session_id&&activity.status==='completed'
    })
    const video=find('video_exposure'), reading=find('reading_exposure')
    if(!estimate||!session||estimate.status!=='completed'||rows.length!==2||!video||!reading)return []
    const compare=(key:string)=>{
      const a=video[key], b=reading[key]
      return finite(a)&&finite(b)?a-b:null
    }
    return [{
      retrospective_pair_id:trialId, participant_id:session.participant_id, session_id:session.id, protocol_id:session.protocol_id,
      video_trial_id:video.exposure_trial_id, reading_trial_id:reading.exposure_trial_id,
      video_estimation_ratio:video.estimation_ratio, reading_estimation_ratio:reading.estimation_ratio,
      paired_ratio_difference:compare('estimation_ratio'),
      paired_absolute_error_difference:compare('absolute_relative_estimation_error'),
      paired_range_width_difference_ms:compare('estimate_range_width_ms'),
    }]
  })
}
