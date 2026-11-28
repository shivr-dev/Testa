import { strToU8, zipSync } from 'fflate'
import { rpc } from '../services/backend'
import { allRows, participantFields, type Entry, type Study, type Trial, type StudySession } from './data'
import { retrospectivePairs } from './paired'
import type { Protocol } from '../core/types'

const outputFields: Record<string,string[]> = {
  participants: participantFields.split(','),
  assignments: ['id','participant_id','protocol_id','main_group','activity_order','intervention_order','playlist_order','algorithm_version','assigned_at'],
  sessions: ['id','participant_id','protocol_id','session_number','app_version','status','current_index','deadline','started_at','ended_at','last_checkpoint_at'],
  trials: ['id','session_id','step_id','step_index','experiment_type','status','completion_reason','started_at','ended_at','client_ended_at','quality_status','reference_duration_ms','configuration_snapshot'],
  calibration_results: ['trial_id','target_duration_ms','actual_stop_duration_ms','signed_error_ms','signed_relative_error','absolute_relative_error'],
  estimation_results: ['trial_id','exposure_trial_id','estimated_duration_ms','estimated_min_ms','estimated_max_ms','estimated_midpoint_ms','estimate_range_width_ms','reference_actual_duration_ms','actual_duration_reference','actual_within_estimated_range','estimation_method_version','estimation_question_order','estimation_response_duration_ms','raw_input','missing_reason','estimation_ratio','signed_estimation_error_ms','signed_relative_estimation_error','absolute_relative_estimation_error','passage','interest','engagement','expected'],
  reading_results:['trial_id','article_id','article_version','article_position','maximum_scroll_depth','reached_article_end','scroll_count'],
  prediction_results: ['trial_id','execution_trial_id','predicted_duration_ms','actual_completion_duration_ms','planning_gap_ms','planning_relative_error'],
  intervention_results: ['trial_id','condition','planned_duration_ms','actual_stop_duration_ms','stop_reason','tolerance_ms','signed_stop_gap_ms','absolute_stop_gap_ms','overrun_ms','on_plan_stop','anchor_eligible_ms','anchor_trigger_ms','anchor_boundary','anchor_response','anchor_response_ms'],
  video_playbacks:['id','trial_id','media_id','media_version','playlist_id','feed_position','visit_index','entered_at','left_at','start_position_ms','end_position_ms','effective_playback_ms','buffering_ms','paused_ms','visible_ms','loop_count','muted','leave_reason','error_code'],
  survey_responses:['trial_id','question_id','question_version','option_ids','numeric_value','text_value','shown_at','answered_at','response_duration_ms','skipped','skipped_reason'],
  events:['id','session_id','trial_id','step_id','sequence_number','event_type','client_timestamp','monotonic_elapsed_ms','server_received_at','protocol_version','app_version','schema_version','payload'],
  quality_flags:['id','trial_id','rule_id','severity','evidence','automatic','reviewed_at','resolution'],
  timing_segments:['id','trial_id','segment_index','local_time_origin','monotonic_start','monotonic_end','elapsed_ms','foreground_ms','active_ms','effective_ms','buffering_ms','paused_ms','hidden_ms','loading_ms','intervention_ms','unknown_gap','end_reason'],
}
const formulas:Record<string,string> = {
  signed_error_ms:'actual_stop_duration_ms - target_duration_ms',
  signed_relative_error:'signed_error_ms / target_duration_ms',
  absolute_relative_error:'ABS(signed_relative_error)',
  estimated_midpoint_ms:'(estimated_min_ms + estimated_max_ms) / 2',
  estimate_range_width_ms:'estimated_max_ms - estimated_min_ms',
  paired_ratio_difference:'video estimation ratio - reading estimation ratio',
  paired_absolute_error_difference:'video absolute relative estimation error - reading absolute relative estimation error',
  paired_range_width_difference_ms:'video interval width - reading interval width',
  estimation_ratio:'estimated_duration_ms / reference_actual_duration_ms',
  signed_estimation_error_ms:'estimated_duration_ms - reference_actual_duration_ms',
  signed_relative_estimation_error:'signed_estimation_error_ms / reference_actual_duration_ms',
  absolute_relative_estimation_error:'ABS(signed_relative_estimation_error)',
  planning_gap_ms:'actual_completion_duration_ms - predicted_duration_ms',
  planning_relative_error:'planning_gap_ms / predicted_duration_ms',
  signed_stop_gap_ms:'actual_stop_duration_ms - planned_duration_ms',
  absolute_stop_gap_ms:'ABS(signed_stop_gap_ms)',
  overrun_ms:'MAX(0, signed_stop_gap_ms), only with a reliable stop measurement',
  on_plan_stop:'voluntary or anchor stop AND ABS(signed_stop_gap_ms) <= tolerance_ms',
}
const labels:Record<string,string> = {
  id:'记录主键',participant_id:'参与者内部编号',participant_code:'参与者匿名展示号',trial_id:'试次主键',exposure_trial_id:'原暴露试次主键',
  session_id:'会话主键',protocol_id:'不可变协议版本主键',status:'状态',environment:'研究环境',main_group:'主要随机组别',
  activity_order:'估时活动顺序',intervention_order:'干预条件顺序',playlist_order:'视频集合顺序',anchor_trigger_ms:'提示实际触发时间',
  response_duration_ms:'题目回答时长',actual_stop_duration_ms:'实际停止时长',planned_duration_ms:'计划时长',estimated_duration_ms:'回顾估计时长',
  estimated_min_ms:'估时区间下界',estimated_max_ms:'估时区间上界',
  estimated_midpoint_ms:'估时区间中点',estimate_range_width_ms:'估时区间宽度',
  missing_reason:'估时缺失原因',actual_within_estimated_range:'实际时长是否落在估时区间内',
  reference_actual_duration_ms:'协议指定的实际时长',effective_playback_ms:'有效媒体播放时长',overrun_ms:'超时量',
  signed_stop_gap_ms:'带方向停止偏差',estimation_ratio:'估时比例',passage:'主观时间流逝感',interest:'趣味性',engagement:'投入程度',
  elapsed_ms:'连续经过时间',foreground_ms:'前台时间',active_ms:'有效运行时间',effective_ms:'有效媒体播放时间',hidden_ms:'页面隐藏时间',
  predicted_duration_ms:'预计任务时长',actual_completion_duration_ms:'实际任务完成时长',skipped:'是否主动跳过',quality_status:'试次质量判定',
}
export function csv(columns:string[], values:Entry[]) {
  const cell=(value:unknown)=>{
    const raw=value===null||value===undefined?'':typeof value==='object'?JSON.stringify(value):String(value)
    // Control characters before a formula can be ignored by spreadsheet parsers.
    // eslint-disable-next-line no-control-regex
    const sanitized=typeof value==='string'&&/^(?:[\s\u0000-\u001f]*[=+\-@＝＋－＠]|[\t\r\n])/.test(raw)?"'"+raw:raw
    return '"'+sanitized.replace(/"/g,'""')+'"'
  }
  return '\uFEFF'+[columns.map(cell).join(','),...values.map(row=>columns.map(c=>cell(row[c])).join(','))].join('\r\n')+'\r\n'
}
export function download(name:string, data:BlobPart, type:string) {
  const href=URL.createObjectURL(new Blob([data],{type}))
  const a=document.createElement('a')
  a.href=href;a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(href),30000)
}
export async function extract(study:Study,protocolId:string,includeEvents:boolean,selectedTables?:string[]) {
  const sessions=await allRows<StudySession>('sessions',outputFields.sessions.join(','),{
    equals:{study_id:study.id,...(protocolId?{protocol_id:protocolId}:{})},order:'started_at'})
  const unique=[...new Set(sessions.map(s=>s.participant_id))]
  const participantIds={column:'id',values:unique}
  const sessionIds={column:'session_id',values:sessions.map(s=>s.id)}
  const [participants,assignments,trials]=await Promise.all([
    allRows<Entry>('participants',outputFields.participants.join(','),{equals:{study_id:study.id},ids:participantIds}),
    allRows<Entry>('assignments',outputFields.assignments.join(','),{ids:{column:'participant_id',values:unique}}),
    allRows<Trial>('trials',outputFields.trials.join(','),{ids:sessionIds}),
  ])
  const trialIds={column:'trial_id',values:trials.map(t=>t.id)}
  const keys=selectedTables??Object.keys(outputFields).filter(name=>!['sessions','participants','assignments','trials','events'].includes(name))
  const collected=await Promise.all(keys.map(async name=>[name,await allRows<Entry>(name,outputFields[name].join(','),{
    ids:trialIds,order:outputFields[name][0],
  })] as const))
  const tables:Record<string,Entry[]>={participants,assignments,trials:trials as unknown as Entry[],sessions:sessions as unknown as Entry[],...Object.fromEntries(collected)}
  if(includeEvents)tables.events=await allRows<Entry>('events',outputFields.events.join(','),{ids:sessionIds,order:'id'})
  return {tables,trials,sessions}
}
function wide(tables:Record<string,Entry[]>, versions:Map<string,number>) {
  const values=tables.participants.map(participant=>{
    const session=tables.sessions.find(s=>s.participant_id===participant.id)
    const assignment=tables.assignments.find(a=>a.participant_id===participant.id&&a.protocol_id===session?.protocol_id)
    const rows=tables.trials.filter(t=>t.session_id===session?.id&&t.status==='completed').sort((a,b)=>Number(a.step_index)-Number(b.step_index))
    const result:Entry={participant_code:participant.participant_code,protocol_id:session?.protocol_id,protocol_version:versions.get(String(session?.protocol_id)),main_group:assignment?.main_group,
      activity_order:assignment?.activity_order,intervention_order:assignment?.intervention_order,playlist_order:assignment?.playlist_order}
    for(const table of ['calibration_results','estimation_results','intervention_results','prediction_results']) {
      const relevant=tables[table].filter(r=>rows.some(t=>t.id===r.trial_id))
      for (const observation of relevant) {
        const basis=observation.exposure_trial_id??observation.trial_id
        const trial=rows.find(t=>t.id===basis)
        if(!trial)continue
        for(const field of outputFields[table].slice(1).filter(v=>!v.endsWith('_id')))result[table+'__'+trial.step_id+'__'+field]=observation[field]
      }
    }
    return result
  })
  const columns=[...new Set(['participant_code','protocol_id','protocol_version','main_group','activity_order','intervention_order','playlist_order',...values.flatMap(Object.keys)])]
  return {columns,values}
}
export async function exportData(study:Study,protocol:Protocol|undefined,file:string) {
  const exportId=await rpc<string>('tg_record_export',{study:study.id,filters:{protocol_id:protocol?.id??null,environment:study.environment,file}})
  const {tables}=await extract(study,protocol?.id??'',file==='zip'||file==='events')
  if(file!=='zip'){
    download(file+'.csv',csv(outputFields[file],tables[file]),'text/csv;charset=utf-8')
    return
  }
  const snapshots=protocol?[protocol]:(await allRows<Protocol>('protocols','*',{equals:{study_id:study.id},order:'version'}))
    .filter(version=>tables.sessions.some(session=>session.protocol_id===version.id))
  const expanded=wide(tables,new Map(snapshots.map(row=>[row.id,row.version])))
  const resultTables=['calibration_results','estimation_results','intervention_results','prediction_results']
  const resultFields=[...new Set(resultTables.flatMap(name=>outputFields[name].slice(1)))]
  const long=tables.trials.flatMap(trial=>{
    const participant_id=tables.sessions.find(s=>s.id===trial.session_id)?.participant_id
    const observations=resultTables.flatMap(name=>tables[name].filter(row=>row.trial_id===trial.id))
    return observations.length ? observations.map(observation=>({...trial, participant_id, ...observation})) : [{...trial,participant_id}]
  })
  const longColumns=['participant_id',...outputFields.trials,...resultFields.filter(field=>!outputFields.trials.includes(field))]
  const fileMap:Record<string,Uint8Array>=Object.fromEntries(Object.entries(tables).map(([name,data])=>[name+'.csv',strToU8(csv(outputFields[name],data))]))
  fileMap['analysis_long.csv']=strToU8(csv(longColumns,long))
  fileMap['analysis_wide.csv']=strToU8(csv(expanded.columns,expanded.values))
  const pairColumns=['retrospective_pair_id','participant_id','session_id','protocol_id','video_trial_id','reading_trial_id',
    'video_estimation_ratio','reading_estimation_ratio','paired_ratio_difference','paired_absolute_error_difference','paired_range_width_difference_ms']
  fileMap['retrospective_pairs.csv']=strToU8(csv(pairColumns,retrospectivePairs(tables.estimation_results,tables.trials,tables.sessions)))
  const sources={...outputFields,analysis_long:longColumns,analysis_wide:expanded.columns,retrospective_pairs:pairColumns}
  fileMap['data_dictionary.csv']=strToU8(csv(['table','field','meaning_zh','meaning_en','type','unit','range','missing','source','formula','protocol_version'],
    Object.entries(sources).flatMap(([table,fields])=>fields.map(field=>{
      const key=field.split('__').at(-1)!
      const ratio=/ratio|relative_error/.test(key)
      const time=key.endsWith('_ms')
      const rating=['passage','interest','engagement'].includes(key)
      const bool=['muted','skipped','unknown_gap','automatic','on_plan_stop'].includes(key)
      return {table,field,meaning_zh:labels[key]??key.replaceAll('_',' '),meaning_en:key.replaceAll('_',' '),
        type:time||ratio||rating?'number':bool?'boolean':key.endsWith('_at')?'datetime':key.endsWith('id')?'identifier':'see schema',
        unit:time?'ms':ratio?'ratio':rating?'ordinal':'',range:rating?'1–5':time&&!key.startsWith('signed')&&!key.includes('gap')?'≥0':'see schema',
        missing:'未测量、未作答或不适用；保留为空',source:table,formula:formulas[key]??'',protocol_version:protocol?.version??'see protocol_snapshot.json'}
    }))))
  const safeSnapshots=snapshots.map(row=>({...row,definition:{...row.definition,approval_reference:undefined}}))
  const jsons={
    'protocol_snapshot.json':safeSnapshots,
    'survey_snapshot.json':safeSnapshots.map(row=>({version:row.version,questions:row.definition.steps.filter(s=>s.questions).map(s=>({step:s.id,questions:s.questions}))})),
    'analysis_rules.json':{version:1,formulas,empty:'missing or not applicable',population:'separated by environment; raw includes all statuses',wide:'per participant and step',quality:'see trials and quality_flags'},
    'export_manifest.json':{id:exportId,environment:study.environment,generated_at:new Date().toISOString(),protocol_versions:snapshots.map(s=>s.version),
      rows:Object.fromEntries(Object.entries(tables).map(([name,values])=>[name,values.length]))},
  }
  for (const [name,value] of Object.entries(jsons)) fileMap[name]=strToU8(JSON.stringify(value,null,2))
  const zip=zipSync(fileMap,{level:3})
  download(`testa-${study.slug}-${study.environment}.zip`,new Uint8Array(zip).buffer,'application/zip')
}
export const exportTables=Object.keys(outputFields)
