import { retrospectivePairs } from './paired'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { describe, pearson } from '../core/metrics'
import { errorText } from '../services/backend'
import { protocols, type Entry, type Study } from './data'
import { download, exportData, exportTables, extract } from './export'
import { VersionSelect } from './Records'
import { Empty, Loading, Pager, RawTable, useLoad } from './ui'
import { displayReason, duration, finite as number, percent, trialTitle } from './resultView'

const metrics = {
  calibration:{title:'基础时间校验',table:'calibration_results',field:'signed_error_ms', x:'target_duration_ms', y:'actual_stop_duration_ms'},
  estimation:{title:'回顾性时间估计',table:'estimation_results',field:'signed_estimation_error_ms',x:'reference_actual_duration_ms',y:'estimated_duration_ms'},
  prediction:{title:'任务完成时间预测',table:'prediction_results',field:'planning_gap_ms',x:'predicted_duration_ms',y:'actual_completion_duration_ms'},
  stopping:{title:'自主停止与 TimeAnchor',table:'intervention_results',field:'signed_stop_gap_ms',x:'planned_duration_ms',y:'actual_stop_duration_ms'},
} as const
type Metric=keyof typeof metrics
type Point={x:number;y:number;id:string;label?:string}
const seconds=(ms:number)=>ms/1000

export function Analytics({study}:{study:Study}){
  const [versionChoice,setVersion]=useState('')
  const [type,setType]=useState<Metric>('estimation')
  const [include,setInclude]=useState(false)
  const [group,setGroup]=useState('')
  const [showTable,setShowTable]=useState(false)
  const [question,setQuestion]=useState('')
  const [activity,setActivity]=useState('')
  const [page,setPage]=useState(0)
  const protocolsList=useLoad(()=>protocols(study.id),study.id)
  const published=protocolsList.data?.filter(row=>!['draft','approved'].includes(row.status))??[]
  const version=versionChoice||(published.find(row=>row.status==='active'||row.status==='pilot')??published[0])?.id||''
  const data=useLoad(()=>version?extract(study,version,false,[...Object.values(metrics).map(metric=>metric.table),'survey_responses']):Promise.resolve(undefined),
    [study.id,version].join(':'))
  const spec=metrics[type]
  const selectedProtocol=protocolsList.data?.find(row=>row.id===version)
  const collection=data.data?.tables
  const groupIds=new Set(collection?.assignments.filter(a=>a.protocol_id===version&&a.main_group===group).map(a=>a.participant_id))
  const subjects=collection?.participants.filter(p=>!group||groupIds.has(p.id))??[]
  const subjectById=new Map(subjects.map(subject=>[subject.id,subject]))
  const trialById=new Map(data.data?.trials.map(row=>[row.id,row]))
  const sessionById=new Map(data.data?.sessions.map(row=>[row.id,row]))
  const allObservations=collection?.[spec.table].flatMap(r=>{
    const trial=trialById.get(String(r.trial_id))
    const exposure=r.exposure_trial_id?trialById.get(String(r.exposure_trial_id)):undefined
    const session=trial&&sessionById.get(trial.session_id)
    const subject=subjectById.get(session?.participant_id)
    if(!trial||!session||!subject)return []
    const poorQuality=['excluded','invalid'].some(flag=>trial.quality_status===flag||exposure?.quality_status===flag)
    const exclusion=trial.status!=='completed'?'试次未完成':
      r.exposure_trial_id&&exposure?.status!=='completed'?'原活动未完成':!include&&poorQuality?'质量排除':''
    return [{...r, participant:String(subject.participant_code),subject_id:String(subject.id),session_id:session.id,
      activity_kind:exposure?.experiment_type,stage:trialTitle(exposure??trial),eligible:!exclusion,exclusion} as Entry]
  })??[]
  const obs=activity&&type==='estimation'?allObservations.filter(r=>r.activity_kind===activity):allObservations
  const eligible=obs.filter(r=>r.eligible===true)
  const measured=eligible.filter(r=>number(r[spec.field]))
  const grouped=new Map<string,Entry[]>()
  for(const row of measured){
    const person=String(row.participant)
    const own=grouped.get(person)??[]
    own.push(row)
    grouped.set(person,own)
  }
  const byPerson=Array.from(grouped,([id,records])=>{
    const pairs=records.filter(row=>number(row[spec.x])&&number(row[spec.y]))
    const mean=(key:string, selected:Entry[])=>selected.reduce((sum,r)=>sum+Number(r[key]),0)/selected.length
    return {id,value:mean(spec.field,records),
      absolute:records.reduce((sum,row)=>sum+Math.abs(Number(row[spec.field])),0)/records.length,
      x:pairs.length?seconds(mean(spec.x,pairs)):NaN,y:pairs.length?seconds(mean(spec.y,pairs)):NaN}
  })
  const summary=describe(byPerson.map(row=>seconds(row.value)))
  const meanAbsolute=describe(byPerson.map(row=>row.absolute))?.average
  const validAnchor=eligible.filter(row=>row.condition==='anchor')
  const intervalPairs=retrospectivePairs(allObservations.filter(row=>row.eligible===true),collection?.trials??[],collection?.sessions??[])
  const activityStats=['video_exposure','reading_exposure'].map((kind,index)=>{
    const records=allObservations.filter(row=>row.activity_kind===kind&&row.eligible===true&&number(row[spec.field]))
    const covered=records.filter(row=>typeof row.actual_within_estimated_range==='boolean')
    return {activity:index===0?'短视频':'阅读',participants:new Set(records.map(row=>row.subject_id)).size,total:records.length,
      median:duration(describe(records.map(row=>Number(row[spec.field])))?.median,true),
      covered:covered.length?covered.filter(row=>row.actual_within_estimated_range===true).length+' / '+covered.length:'—'}
  })
  const pairPoints:Point[]=type==='stopping'?subjects.flatMap(p=>{
    const own=eligible.filter(r=>r.subject_id===p.id)
    const ordinary=own.find(r=>r.condition==='ordinary')
    const anchor=own.find(r=>r.condition==='anchor')
    return number(ordinary?.overrun_ms)&&number(anchor?.overrun_ms)?
      [{id:String(p.participant_code),x:seconds(ordinary.overrun_ms),y:seconds(anchor.overrun_ms)}]:[]
  }):type==='estimation'?intervalPairs.flatMap(row=>
    number(row.video_estimation_ratio)&&number(row.reading_estimation_ratio)?
      [{id:String(row.retrospective_pair_id),label:String(subjectById.get(row.participant_id)?.participant_code??'配对'),
        x:row.reading_estimation_ratio,y:row.video_estimation_ratio}]:[]):[]
  const pairSummary=describe(pairPoints.map(p=>p.y-p.x))
  const surveyDefinitions=selectedProtocol?.definition.steps.flatMap(s=>(s.questions??[]).filter(q=>['scale5','scale7','number','time'].includes(q.type)))??[]
  const chosenQuestion=surveyDefinitions.find(q=>q.id===question)
  const joinedQuestion=byPerson.flatMap(person=>{
    const subject=subjects.find(p=>p.participant_code===person.id)
    const studySessions=data.data?.sessions.filter(s=>s.participant_id===subject?.id).map(s=>s.id)??[]
    const row=collection?.survey_responses.find(r=>r.question_id===question&&r.question_version===chosenQuestion?.version&&r.skipped===false&&
      data.data?.trials.some(t=>t.id===r.trial_id&&studySessions.includes(t.session_id)&&t.status==='completed'&&!['invalid','excluded'].includes(t.quality_status)))
    if(!row)return []
    const options=Array.isArray(row.option_ids)?row.option_ids:[]
    const value=number(row.numeric_value)?row.numeric_value:(/^([1-7])$/.test(String(options[0]))?Number(options[0]):NaN)
    return Number.isFinite(value)?[[value,seconds(person.value)] as [number,number]]:[]
  })
  const correlation=pearson(joinedQuestion)
  const direction=[
    {label:type==='estimation'?'低估':'偏差为负',value:byPerson.filter(row=>row.value<0).length},
    {label:'偏差为零',value:byPerson.filter(row=>row.value===0).length},
    {label:type==='estimation'?'高估':'偏差为正',value:byPerson.filter(row=>row.value>0).length},
  ]
  return <section className="stack">
    <div className="dash-card admin-form">
      <div className="section-head"><h2>分析范围</h2><button className="button secondary small" disabled={!version||data.loading} onClick={data.refresh}>刷新数据</button></div>
      <Loading what={protocolsList}/>
      <div className="result-filters">
        <label>协议版本<select value={version} onChange={e=>{setVersion(e.target.value);setGroup('');setQuestion('');setPage(0)}}>
          {!published.length&&<option value="">暂无已发布版本</option>}
          {published.map(row=><option key={row.id} value={row.id}>v{row.version} · {row.name}</option>)}</select></label>
        <label>分析模块<select value={type} onChange={e=>{setType(e.target.value as Metric);setPage(0)}}>{Object.entries(metrics).map(([key,m])=><option key={key} value={key}>{m.title}</option>)}</select></label>
        {selectedProtocol?.definition.randomization.groups&&<label>随机组别<select value={group} onChange={e=>{setGroup(e.target.value);setPage(0)}}><option value="">全部组别</option>
          {selectedProtocol.definition.groups.map((g,i)=><option key={g.id} value={g.id}>第 {i+1} 组</option>)}</select></label>}
        {type==='estimation'&&<label>活动<select value={activity} onChange={e=>{setActivity(e.target.value);setPage(0)}}><option value="">全部活动</option>
          <option value="video_exposure">短视频</option><option value="reading_exposure">阅读</option></select></label>}
      </div>
      <label className="checkbox"><input type="checkbox" checked={include} onChange={e=>{setInclude(e.target.checked);setPage(0)}}/>纳入人工标记无效或排除的已完成试次</label>
    </div>
    {version?<Loading what={data}/>:!protocolsList.loading&&!protocolsList.error&&<Empty title="还没有已发布的协议版本"/>}
    {data.data&&<>
      <div className="result-metrics">
        {[
          ['有测量的参与者',(summary?.n??0)+' / '+subjects.length,'当前版本与分组'],
          ['有效测量',measured.length+' / '+obs.length,'已记录结果条数'],
          ['偏差中位数',duration(summary?summary.median*1000:null,true),type==='estimation'?'估计时长 − 实际时长':'正负号表示方向'],
          ['平均绝对偏差',duration(meanAbsolute),'每人先取试次绝对偏差的平均'],
        ].map(([title,value,caption])=><div className="dash-card result-stat" key={title}><span>{title}</span><strong>{value}</strong><small>{caption}</small></div>)}
      </div>
      <div className="dash-card admin-form"><div className="section-head"><h2>{spec.title}</h2><Link to="/admin/exports" className="text-action">导出数据</Link></div>
        <p>{obs.length-eligible.length} 条结果未纳入分析，{eligible.length-measured.length} 条已纳入结果缺少偏差值。各参与者的重复试次先按人平均。</p>
        {summary?<div className="result-split">
          <Scatter id={'metric-'+type} points={byPerson.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))}
            x={type==='estimation'?'实际时长（秒）':'目标或预计时长（秒）'} y={type==='estimation'?'估计时长（秒）':'实际时长（秒）'}/>
          <div className="result-block">
            <h3>偏差方向</h3>
            {direction.map(({label,value},index)=><div className="result-bar-row" key={label}>
              <span>{label}</span><progress className={'result-progress direction-'+index} max={summary.n} value={value} aria-label={label}/><strong>{value} 人</strong>
            </div>)}
            <dl className="result-meta result-summary-meta">
              {[['均值',summary.average],['标准差',summary.sd],['第 25 百分位',summary.q1],['第 75 百分位',summary.q3]].map(([label,value])=>
                <div key={String(label)}><dt>{String(label)}</dt><dd>{duration(number(value)?value*1000:null,true)}</dd></div>)}
            </dl>
          </div>
        </div>:<Empty title="暂无可分析的测量">有完成的活动和对应记录后，这里会显示参与者的测量结果。</Empty>}
        <button className="button secondary small" onClick={()=>setShowTable(!showTable)}>{showTable?'收起试次表':'查看试次数据表'}</button>
        {showTable&&<>
          <RawTable data={obs.slice(page*25,(page+1)*25).map(row=>({...row,
            reference:duration(row[spec.x]),measured:duration(row[spec.y]),bias:duration(row[spec.field],true),
            range:number(row.estimated_min_ms)&&number(row.estimated_max_ms)?duration(row.estimated_min_ms)+' – '+duration(row.estimated_max_ms):'—',
            ratio:percent(row.estimation_ratio),missing:displayReason(row.missing_reason),
            inclusion:row.eligible?(number(row[spec.field])?'已纳入':'结果缺失'):String(row.exclusion),
          }))} fields={ [['participant','匿名编号'],['stage','阶段'],['reference','参考'],['measured','结果'],['bias','偏差'],
            ...(type==='estimation'?[['range','估时区间'],['ratio','估时比例'],['missing','缺失原因']] as [string,string][]:[]),['inclusion','分析状态']] }
            renderCell={(key,row)=>key==='participant'?<Link to={'/admin/sessions/'+row.session_id+'?trial='+row.trial_id}>{String(row.participant)}</Link>:undefined}/>
          <Pager page={page} setPage={setPage} more={(page+1)*25<obs.length}/>
        </>}
      </div>
      {type==='estimation'&&<div className="dash-card admin-form"><h2>短视频与阅读</h2>
        <p>覆盖表示实际时长落在参与者填写的最短至最长时间之间。人数与条数按全部活动分别统计。</p>
        <RawTable data={activityStats} fields={ [['activity','活动'],['participants','有效人数'],['total','有效估时条数'],
          ['median','试次偏差中位数'],['covered','覆盖实际 / 有有效区间']] }/>
      </div>}
      {type==='stopping'&&<div className="dash-card admin-form"><h2>按分配条件比较</h2>
        <p>普通模式 {eligible.filter(r=>r.condition==='ordinary').length} 轮 · TimeAnchor {validAnchor.length} 轮 · 提示展示 {validAnchor.filter(r=>number(r.anchor_trigger_ms)).length} 轮 · 安全上限结束 {eligible.filter(r=>r.stop_reason==='safety_cap').length} 轮。</p>
        <p>显示后选择结束 {validAnchor.filter(r=>r.anchor_response==='stop').length} 轮，选择继续 {validAnchor.filter(r=>r.anchor_response==='continue').length} 轮。配对包含提醒未触发的干预轮。</p>
      </div>}
      {pairSummary&&<div className="dash-card admin-form"><h2>个体配对比较</h2><p>有效配对 {pairSummary.n} {type==='estimation'?'组':'人'}。{type==='stopping'?'TimeAnchor − 普通':'短视频 − 阅读'} 中位数 {pairSummary.median.toFixed(3)}{type==='stopping'?' 秒':'（比值）'}。</p>
        <Scatter id={'pair-'+type} points={pairPoints} x={type==='stopping'?'普通超时量（秒）':'阅读估时比'} y={type==='stopping'?'TimeAnchor 超时量（秒）':'短视频估时比'}/></div>}
      {type==='estimation'&&intervalPairs.length>0&&<div className="dash-card admin-form"><h2>区间配对明细</h2>
        <RawTable data={intervalPairs.map(row=>({...row,participant:subjects.find(p=>p.id===row.participant_id)?.participant_code}))}
          fields={ [['participant','参与者'],['paired_ratio_difference','估时比例差'],['paired_absolute_error_difference','绝对相对误差差'],
            ['paired_range_width_difference_ms','区间宽度差（ms）']] } renderCell={(key,row)=>key==='participant'?<Link to={'/admin/sessions/'+row.session_id+'?trial='+row.retrospective_pair_id}>{String(row.participant)}</Link>:undefined}/></div>}
      {surveyDefinitions.length>0&&<div className="dash-card admin-form"><h2>问卷与行为偏差</h2>
        <label>选择数值或量表题<select value={question} onChange={e=>setQuestion(e.target.value)}><option value="">选择一个问题</option>{surveyDefinitions.map(q=><option key={q.id} value={q.id}>{q.dimension? q.dimension+' · ':''}{q.text}</option>)}</select></label>
        {question&&<p>Pearson r = {correlation.r===null?'不可估计':correlation.r.toFixed(3)}，有效人数 {correlation.n}。仅使用同时具备可用回答与行为指标的参与者，用于探索关联。</p>}
      </div>}
    </>}
  </section>
}
function Scatter({id,points,x,y}:{id:string;points:Point[];x:string;y:string}){
  if(!points.length)return null
  const extent=Math.max(1,...points.flatMap(p=>[p.x,p.y]))
  const positionX=(v:number)=>54+v/extent*500
  const positionY=(v:number)=>257-v/extent*220
  return <div className="chart-wrap">
    <svg id={id} viewBox="0 0 610 320" role="img" aria-label={x+' 与 '+y+'，共 '+points.length+' 个数据点'} xmlns="http://www.w3.org/2000/svg">
      <rect width="610" height="320" fill="#fff"/>
      {[0,1,2,3,4].map(i=><g key={i}><line x1="54" x2="554" y1={positionY(i*extent/4)} y2={positionY(i*extent/4)} stroke="#dfe8e1"/>
        <text x="46" y={positionY(i*extent/4)+4} textAnchor="end" fontSize="12" fill="#5b6e67">{(extent*i/4).toFixed(1)}</text>
        <text x={positionX(i*extent/4)} y="277" textAnchor="middle" fontSize="12" fill="#5b6e67">{(extent*i/4).toFixed(1)}</text></g>)}
      <line x1="54" x2="554" y1="257" y2="37" stroke="#a8bdb3" strokeDasharray="4 4"/>
      {points.map(p=><circle key={p.id} cx={positionX(p.x)} cy={positionY(p.y)} fill="#28765e" fillOpacity=".76" r="5"><title>{p.label??p.id} · {p.x.toFixed(3)}, {p.y.toFixed(3)}</title></circle>)}
      <text x="302" y="308" textAnchor="middle" fontSize="13" fill="#173c32">{x}</text>
      <text x="55" y="22" fontSize="13" fill="#173c32">{y}</text>
      <text x="554" y="22" textAnchor="end" fontSize="13" fill="#173c32">n = {points.length}</text>
    </svg>
    <button className="link-button" onClick={()=>{
      const element=document.getElementById(id)
      if(element)download(id+'.svg',new XMLSerializer().serializeToString(element),'image/svg+xml;charset=utf-8')
    }}><Download size={16}/>导出图表 SVG</button>
  </div>
}
export function Exports({study}:{study:Study}){
  const versions=useLoad(()=>protocols(study.id),study.id)
  const [version,setVersion]=useState('')
  const [file,setFile]=useState('zip')
  const [msg,setMsg]=useState('')
  const [busy,setBusy]=useState(false)
  async function run(){
    setBusy(true);setMsg('')
    try {await exportData(study,versions.data?.find(p=>p.id===version),file);setMsg('下载已开始。')}
    catch(reason){setMsg(errorText(reason))}
    finally{setBusy(false)}
  }
  return <section className="dash-card admin-form">
    <h2>导出研究数据</h2><p>导出范围限于当前研究。CSV 含 UTF-8 BOM，缺失值保留为空。ZIP 包含原始表、分析表、数据字典和版本快照。</p>
    <Loading what={versions}/><div className="form-grid"><VersionSelect values={versions.data??[]} value={version} onChange={setVersion}/>
    <label>文件格式<select value={file} onChange={e=>setFile(e.target.value)}><option value="zip">完整研究包 ZIP</option>
      {exportTables.map(key=><option key={key} value={key}>{key}.csv</option>)}</select></label></div>
    <button className="button primary small" disabled={busy} onClick={()=>void run()}><Download size={17}/>{busy?'正在准备…':'导出数据'}</button>
    {msg&&<p className="notice" role="status">{msg}</p>}
  </section>
}
