import { useState } from 'react'
import { Activity, ArrowLeft, ChevronRight, Clock3, Film, ListFilter, TriangleAlert } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Protocol, Question } from '../core/types'
import { count, inspect, rows, sessionResultTables, type Entry, type Participant, type Study, type StudySession, type Trial } from './data'
import { displayReason, duration, eventNames, finite, percent, qualityRule, sumField, trialTitle } from './resultView'
import { Empty, Loading, Pager, RawTable, Stamp, date, useLoad } from './ui'

const sessionColumns='id,participant_id,protocol_id,status,current_index,started_at,ended_at,app_version,last_checkpoint_at'
type SessionData=Awaited<ReturnType<typeof inspect>>
const labels:Record<(typeof sessionResultTables)[number],string>={
  timing_segments:'计时片段',video_playbacks:'播放访问',survey_responses:'问卷',quality_flags:'质量标记',
  calibration_results:'时间校验',estimation_results:'回顾性估时',prediction_results:'任务预测',
  intervention_results:'停止与干预',reading_results:'阅读行为',
}
const qualityAttention=['needs_review','flagged','invalid','excluded']

export function SessionDetail({study,id}:{study:Study;id:string}) {
  const query=useLoad(async()=>{
    const [session]=await rows<StudySession>('sessions',sessionColumns,{equals:{id,study_id:study.id},limit:1})
    if(!session)return null
    const [results,participants,protocols,assignments,eventCount]=await Promise.all([
      inspect(id),
      rows<Participant>('participants','id,participant_code,grade_band',{equals:{id:session.participant_id,study_id:study.id},limit:1}),
      rows<Protocol>('protocols','id,version,name,definition',{equals:{id:session.protocol_id,study_id:study.id},limit:1}),
      rows<Entry>('assignments','id,main_group,activity_order,intervention_order,playlist_order',{equals:{participant_id:session.participant_id,protocol_id:session.protocol_id},limit:1}),
      count('events','id',{session_id:id}),
    ])
    return {session,results,participant:participants[0],protocol:protocols[0],assignment:assignments[0],eventCount}
  },study.id+':'+id)
  return <section className="stack">
    <Link to="/admin/sessions" className="text-action"><ArrowLeft size={16}/>会话列表</Link>
    <Loading what={query}/>
    {query.data===null&&<Empty title="找不到当前研究会话"/>}
    {query.data&&<SessionView key={id} {...query.data}/>}
  </section>
}

function SessionView({session,results,participant,protocol,assignment,eventCount}:{
  session:StudySession;results:SessionData;participant?:Participant;protocol?:Protocol;assignment?:Entry;eventCount:number
}) {
  const [params,setParams]=useSearchParams()
  const [view,setView]=useState<'metrics'|'events'|'raw'>('metrics')
  const chosen=results.trials.find(trial=>trial.id===params.get('trial'))
  const ordered=[...results.trials].sort((a,b)=>a.step_index-b.step_index||a.started_at.localeCompare(b.started_at))
  const selected=chosen?[chosen]:ordered
  const titles=new Map(ordered.map(trial=>[trial.id,trialTitle(trial)]))
  const spotlight=(value:string)=>{
    const next=new URLSearchParams(params)
    if(value)next.set('trial',value)
    else next.delete('trial')
    setParams(next,{replace:true})
  }
  const completed=ordered.filter(row=>row.status==='completed').length
  const needsReview=ordered.filter(row=>qualityAttention.includes(row.quality_status)).length
  const group=protocol?.definition.groups.find(item=>item.id===assignment?.main_group)
  const groupIndex=group?protocol!.definition.groups.indexOf(group)+1:null
  const tiles=[
    {label:'完成阶段',value:completed,icon:Activity},
    {label:'需关注的试次',value:needsReview,icon:TriangleAlert},
    {label:'有效视频播放',value:duration(sumField(results.result.video_playbacks,'effective_playback_ms')),icon:Film},
    {label:'会话事件',value:eventCount,icon:Clock3},
  ]
  return <>
    <section className="result-banner">
      <div className="section-head"><div><p>匿名参与者</p><h2>{participant?.participant_code??'会话详情'}</h2></div><Stamp value={session.status}/></div>
      <dl className="result-meta">
        <div><dt>协议</dt><dd>{protocol?'v'+protocol.version+' · '+protocol.name:'—'}</dd></div>
        <div><dt>开始时间</dt><dd>{date(session.started_at)}</dd></div>
        <div><dt>结束时间</dt><dd>{date(session.ended_at)}</dd></div>
        <div><dt>组别</dt><dd>{groupIndex?'第 '+groupIndex+' 组':assignment?.main_group?String(assignment.main_group):'未分组'}</dd></div>
        <div><dt>活动 / 干预 / 素材顺序</dt><dd>{['activity_order','intervention_order','playlist_order'].map(key=>assignment?.[key]??'—').join(' / ')}</dd></div>
        <div><dt>最近同步</dt><dd>{date(session.last_checkpoint_at)}</dd></div>
      </dl>
    </section>
    <div className="kpi-grid">{tiles.map(({label,value,icon:Icon})=><div className="dash-card kpi" key={label}>
      <div className="dash-icon"><Icon size={20}/></div><div><span>{label}</span><strong>{value}</strong></div>
    </div>)}</div>
    <section className="dash-card admin-form">
      <div className="section-head"><h2>实验阶段</h2><button className="button secondary small" aria-pressed={!chosen} onClick={()=>spotlight('')}>全部阶段</button></div>
      {!ordered.length&&<Empty title="会话还没有记录阶段"/>}
      <div className="result-stages">{ordered.map(trial=><button type="button" key={trial.id}
        className="result-stage" aria-pressed={chosen?.id===trial.id} onClick={()=>spotlight(trial.id)}>
        <span className="stage-number">{trial.step_index+1}</span>
        <span><strong>{trialTitle(trial)}</strong><small>{trial.completion_reason?displayReason(trial.completion_reason):date(trial.started_at)}</small></span>
        <span className="stage-values"><strong>{duration(trial.reference_duration_ms)}</strong><Stamp value={trial.quality_status}/></span>
        <ChevronRight size={17}/>
      </button>)}</div>
    </section>
    <div className="result-tabs" role="group" aria-label="会话详情视图">
      {([['metrics','阶段结果'],['events','事件记录'],['raw','原始记录']] as const).map(([key,title])=>
        <button key={key} aria-pressed={view===key} onClick={()=>setView(key)}>{title}</button>)}
    </div>
    {view==='metrics'&&selected.map(trial=><TrialResult key={trial.id} trial={trial} titles={titles} results={results.result} protocol={protocol}/>)}
    {view==='events'&&<EventTimeline key={chosen?.id??'all'} session={session.id} trial={chosen} titles={titles}/>}
    {view==='raw'&&<section className="dash-card admin-form">
      <div className="section-head"><h2>{chosen?trialTitle(chosen):'本会话'}的原始记录</h2><Link to="/admin/exports" className="text-action">前往数据导出</Link></div>
      <details className="result-disclosure"><summary>试次原始字段（{selected.length}）</summary><RawTable data={selected as unknown as Entry[]}/></details>
      {sessionResultTables.map(table=>{
        const data=results.result[table].filter(row=>!chosen||row.trial_id===chosen.id)
        return data.length>0&&<details className="result-disclosure" key={table}><summary>{labels[table]}（{data.length}）</summary><RawTable data={data}/></details>
      })}
    </section>}
  </>
}

function TrialResult({trial,titles,results,protocol}:{
  trial:Trial;titles:Map<string,string>;results:SessionData['result'];protocol?:Protocol
}) {
  const of=(key:keyof SessionData['result'])=>results[key].filter(row=>row.trial_id===trial.id)
  const timing=of('timing_segments'), playback=of('video_playbacks'), articles=of('reading_results')
  const estimates=of('estimation_results').sort((a,b)=>Number(a.estimation_question_order??0)-Number(b.estimation_question_order??0))
  const surveys=of('survey_responses'), flags=of('quality_flags')
  const controls=[...of('calibration_results'),...of('prediction_results'),...of('intervention_results')]
  const videoTitles=new Map(protocol?.definition.playlists.flatMap(list=>list.videos.map(video=>[video.id,video.title] as const))??[])
  const snapshot=trial.configuration_snapshot??protocol?.definition.steps.find(step=>step.id===trial.step_id)
  const articleTitles=new Map(snapshot?.reading_articles?.map(article=>[article.id,article.title])??[])
  const questions=snapshot?.questions??[]
  const questionById=new Map(questions.map(question=>[question.id,question]))
  const total=sumField(timing,'elapsed_ms'), hidden=sumField(timing,'hidden_ms')
  const inactive=total&&hidden!==null?Math.max(0,Math.min(1,hidden/total)):0
  const timings=[
    ['累计经过时间',total],['前台有效活动',sumField(timing,'active_ms')],['有效播放',sumField(timing,'effective_ms')],
    ['在后台',hidden],['暂停',sumField(timing,'paused_ms')],['缓冲',sumField(timing,'buffering_ms')],
    ['加载',sumField(timing,'loading_ms')],['干预提示',sumField(timing,'intervention_ms')],
  ] as const
  return <section className="dash-card admin-form result-trial">
    <div className="section-head"><div><h2>{trialTitle(trial)}</h2><p>第 {trial.step_index+1} 阶段 · {date(trial.started_at)}</p></div>
      <div className="result-tags"><Stamp value={trial.status}/><Stamp value={trial.quality_status}/></div></div>
    <div className="result-reference"><span>协议参考时长{snapshot?.reference?' · '+displayReason(snapshot.reference):''}</span><strong>{duration(trial.reference_duration_ms)}</strong><span>{displayReason(trial.completion_reason)}</span></div>
    {timing.length>0&&<div className="result-block">
      <h3>计时明细</h3>
      {total!==null&&total>0&&<div>
        <div className="result-timebar" aria-label={'前台 '+percent(1-inactive)+'，后台 '+percent(inactive)}>
          <span style={{width:percent(1-inactive)}}/><span style={{width:percent(inactive)}}/>
        </div>
        <p className="result-legend"><span>前台 {duration(sumField(timing,'foreground_ms'))}</span><span>后台 {duration(hidden)}</span></p>
      </div>}
      <dl className="result-meta">{timings.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{duration(value)}</dd></div>)}</dl>
    </div>}
    {estimates.length>0&&<div className="result-block"><h3>回顾性估时</h3><RawTable data={estimates.map(row=>({
      activity:titles.get(String(row.exposure_trial_id))??'活动',range:finite(row.estimated_min_ms)&&finite(row.estimated_max_ms)
        ?duration(row.estimated_min_ms)+' – '+duration(row.estimated_max_ms):'—',
      estimated:duration(row.estimated_duration_ms),actual:duration(row.reference_actual_duration_ms),
      bias:duration(row.signed_estimation_error_ms,true),covered:row.actual_within_estimated_range===true?'是':row.actual_within_estimated_range===false?'否':'—',
      ratio:percent(row.estimation_ratio),answerTime:duration(row.estimation_response_duration_ms),missing:displayReason(row.missing_reason),
    }))} fields={ [['activity','活动'],['range','估时区间'],['estimated','估计值'],['actual','实际参考'],['bias','估计 − 实际'],
      ['covered','区间覆盖实际'],['ratio','估时比例'],['answerTime','作答用时'],['missing','缺失原因']] }/></div>}
    {playback.length>0&&<div className="result-block"><h3>视频浏览</h3><RawTable data={playback.map(row=>({
      title:videoTitles.get(String(row.media_id))??String(row.media_id),sequence:finite(row.feed_position)?row.feed_position+1:null,
      visit:row.visit_index,effective:duration(row.effective_playback_ms),visible:duration(row.visible_ms),
      buffering:duration(row.buffering_ms),paused:duration(row.paused_ms),stop:displayReason(row.leave_reason),error:row.error_code,
    }))} fields={ [['title','视频'],['sequence','流中位置'],['visit','第几次观看'],['effective','有效播放'],['visible','可见时间'],
      ['buffering','缓冲'],['paused','暂停'],['stop','离开原因'],['error','错误码']] }/></div>}
    {articles.length>0&&<div className="result-block"><h3>阅读记录</h3><RawTable data={articles.map(row=>({
      title:articleTitles.get(String(row.article_id))??String(row.article_id),version:row.article_version,position:row.article_position,
      depth:percent(row.maximum_scroll_depth),end:row.reached_article_end===true?'已抵达':'未抵达',scrolls:row.scroll_count,
    }))} fields={ [['title','文章'],['version','版本'],['position','次序'],['depth','最大滚动深度'],['end','篇尾'],['scrolls','滚动次数']] }/></div>}
    {controls.length>0&&<div className="result-block"><h3>目标与实际</h3><RawTable data={controls.map(row=>({
      condition:displayReason(row.condition),expected:duration(row.target_duration_ms??row.predicted_duration_ms??row.planned_duration_ms),
      actual:duration(row.actual_stop_duration_ms??row.actual_completion_duration_ms),
      delta:duration(row.signed_error_ms??row.planning_gap_ms??row.signed_stop_gap_ms,true),
      trigger:duration(row.anchor_trigger_ms),response:displayReason(row.anchor_response),stop:displayReason(row.stop_reason),
    }))} fields={ [['condition','条件'],['expected','目标或预计'],['actual','实际'],['delta','实际 − 目标'],['trigger','提示触发'],
      ['response','提示回应'],['stop','结束原因']] }/></div>}
    {surveys.length>0&&<div className="result-block"><h3>问卷回答</h3><RawTable data={surveys.map(row=>{
      const question=questionById.get(String(row.question_id))
      return {question:question?.text??row.question_id,answer:surveyAnswer(row,question),time:duration(row.response_duration_ms),missing:displayReason(row.skipped_reason)}
    })} fields={ [['question','题目'],['answer','回答'],['time','作答用时'],['missing','跳过原因']] }/></div>}
    {flags.length>0&&<div className="result-block"><h3>质量标记</h3>{flags.map(flag=><details key={String(flag.id)} className="result-disclosure">
      <summary><TriangleAlert size={15}/>{qualityRule(flag.rule_id)} <small>{flag.reviewed_at?'已复核':'待复核'}</small></summary>
      {flag.reviewed_at!=null&&<p>{date(flag.reviewed_at)} · {String(flag.resolution??'')}</p>}
      <code className="payload">{JSON.stringify(flag.evidence)}</code>
    </details>)}</div>}
  </section>
}

function surveyAnswer(row:Entry,question?:Question) {
  if(row.skipped===true)return '已跳过'
  if(Array.isArray(row.option_ids)&&row.option_ids.length)
    return row.option_ids.map(id=>question?.options?.find(option=>option.id===id)?.label??String(id)).join('、')
  return row.numeric_value??row.text_value
}

function EventTimeline({session,trial,titles}:{session:string;trial?:Trial;titles:Map<string,string>}) {
  const [page,setPage]=useState(0)
  const [event,setEvent]=useState('')
  const filters={session_id:session,...(trial?{trial_id:trial.id}:{}),...(event?{event_type:event}:{})}
  const counts=useLoad(()=>count('events','id',filters),[session,trial?.id,event].join(':'))
  const query=useLoad(()=>rows<Entry>('events','*',{equals:filters,order:trial?'sequence_number':'server_received_at',ascending:true,page}),
    [session,trial?.id,event,page].join(':'))
  return <section className="dash-card admin-form">
    <div className="section-head"><div><h2>事件时间线</h2><p>{trial?trialTitle(trial):'全部阶段'} · {counts.data??'—'} 条事件 · {trial?'按阶段内顺序':'按接收时间排序'}，秒数为阶段内时间</p></div><ListFilter size={19}/></div>
    <form className="inline-edit" onSubmit={e=>{e.preventDefault();setEvent(String(new FormData(e.currentTarget).get('event')??'').trim());setPage(0)}}>
      <label>事件类型<input name="event" list="session-event-codes" placeholder="全部事件"/></label>
      <datalist id="session-event-codes">{Object.entries(eventNames).map(([key,label])=><option value={key} key={key}>{label}</option>)}</datalist>
      <button className="button secondary small">筛选</button>
    </form>
    <Loading what={query}/>
    {query.data?.length===0&&<Empty title="暂无匹配事件"/>}
    {query.data?.map(row=><details className="result-disclosure event-record" key={String(row.id)}>
      <summary><time>{duration(row.monotonic_elapsed_ms)}</time><strong>{eventNames[String(row.event_type)]??String(row.event_type)}</strong>
        <small>{titles.get(String(row.trial_id))??String(row.step_id)}</small></summary>
      <div className="result-block"><p>{String(row.event_type)} · 试次内序号 {String(row.sequence_number)} · {date(row.client_timestamp)}</p>
        <code className="payload">{JSON.stringify(row.payload)}</code></div>
    </details>)}
    <Pager page={page} setPage={setPage} more={counts.data!==undefined?(page+1)*50<counts.data:query.data?.length===50}/>
  </section>
}
