import { retrospectivePairs } from './paired'
import { useState } from 'react'
import { Download } from 'lucide-react'
import { describe, pearson } from '../core/metrics'
import { errorText } from '../services/backend'
import { protocols, type Entry, type Study } from './data'
import { download, exportData, exportTables, extract } from './export'
import { VersionSelect } from './Records'
import { Empty, Loading, RawTable, useLoad } from './ui'

const metrics = {
  calibration:{title:'基础时间校验',table:'calibration_results',field:'signed_error_ms', x:'target_duration_ms', y:'actual_stop_duration_ms'},
  estimation:{title:'回顾性时间估计',table:'estimation_results',field:'signed_estimation_error_ms',x:'reference_actual_duration_ms',y:'estimated_duration_ms'},
  prediction:{title:'任务完成时间预测',table:'prediction_results',field:'planning_gap_ms',x:'predicted_duration_ms',y:'actual_completion_duration_ms'},
  stopping:{title:'自主停止与 TimeAnchor',table:'intervention_results',field:'signed_stop_gap_ms',x:'planned_duration_ms',y:'actual_stop_duration_ms'},
} as const
type Metric=keyof typeof metrics
type Point={x:number;y:number;id:string}
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)
const seconds=(ms:number)=>ms/1000

export function Analytics({study}:{study:Study}){
  const [version,setVersion]=useState('')
  const [type,setType]=useState<Metric>('estimation')
  const [include,setInclude]=useState(false)
  const [group,setGroup]=useState('')
  const [showTable,setShowTable]=useState(false)
  const [question,setQuestion]=useState('')
  const protocolsList=useLoad(()=>protocols(study.id),study.id)
  const data=useLoad(()=>version?extract(study,version,false):Promise.resolve(undefined),[study.id,version].join(':'))
  const spec=metrics[type]
  const selectedProtocol=protocolsList.data?.find(row=>row.id===version)
  const collection=data.data?.tables
  const subjects=collection?.participants.filter(p=>!group||collection.assignments.some(a=>a.participant_id===p.id&&a.main_group===group))??[]
  const sessionIds=new Set(collection?.sessions.filter(s=>subjects.some(p=>p.id===s.participant_id)).map(s=>s.id))
  const obs=collection?.[spec.table].flatMap(r=>{
    const trial=data.data?.trials.find(t=>t.id===r.trial_id)
    const exposure=r.exposure_trial_id?data.data?.trials.find(t=>t.id===r.exposure_trial_id):undefined
    if(!trial||!sessionIds.has(trial.session_id))return []
    const session=data.data?.sessions.find(s=>s.id===trial.session_id)
    const subject=subjects.find(p=>p.id===session?.participant_id)
    if(!subject)return []
    const eligible=trial.status==='completed' && (!exposure||exposure.status==='completed') &&
      (include||!['excluded','invalid'].some(flag=>trial.quality_status===flag||exposure?.quality_status===flag))
    return [{...r,participant: String(subject.participant_code),subject_id:String(subject.id),eligible} as Entry]
  })??[]
  const eligible=obs.filter(r=>r.eligible===true)
  const measured=eligible.filter(r=>number(r[spec.field]))
  const byPerson=[...new Set(measured.map(row=>String(row.participant)))].map(id=>{
    const person=measured.filter(row=>row.participant===id)
    const pairs=person.filter(row=>number(row[spec.x])&&number(row[spec.y]))
    const mean=(key:string, rows:Entry[])=>rows.reduce((sum,r)=>sum+Number(r[key]),0)/rows.length
    return {id,value:mean(spec.field,person),x:pairs.length?seconds(mean(spec.x,pairs)):NaN,y:pairs.length?seconds(mean(spec.y,pairs)):NaN}
  })
  const summary=describe(byPerson.map(row=>seconds(row.value)))
  const validAnchor=eligible.filter(row=>row.condition==='anchor')
  const intervalPairs=retrospectivePairs(eligible,collection?.trials??[],collection?.sessions??[])
  const pairPoints:Point[]=type==='stopping'?subjects.flatMap(p=>{
    const own=eligible.filter(r=>r.subject_id===p.id)
    const ordinary=own.find(r=>r.condition==='ordinary')
    const anchor=own.find(r=>r.condition==='anchor')
    return number(ordinary?.overrun_ms)&&number(anchor?.overrun_ms)?
      [{id:String(p.participant_code),x:seconds(ordinary.overrun_ms),y:seconds(anchor.overrun_ms)}]:[]
  }):type==='estimation'?intervalPairs.flatMap(row=>
    number(row.video_estimation_ratio)&&number(row.reading_estimation_ratio)?
      [{id:String(row.retrospective_pair_id),x:row.reading_estimation_ratio,y:row.video_estimation_ratio}]:[]):[]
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
  return <section className="stack">
    <div className="dash-card admin-form"><div className="form-grid">
      <label>协议版本<select value={version} onChange={e=>{setVersion(e.target.value);setGroup('');setQuestion('')}}><option value="">选择一个已发布版本</option>
      {protocolsList.data?.filter(row=>!['draft','approved'].includes(row.status)).map(row=><option key={row.id} value={row.id}>v{row.version} · {row.name}</option>)}</select></label>
      <label>分析模块<select value={type} onChange={e=>setType(e.target.value as Metric)}>{Object.entries(metrics).map(([key,m])=><option key={key} value={key}>{m.title}</option>)}</select></label>
      <label>随机组别<select value={group} onChange={e=>setGroup(e.target.value)}><option value="">全部组别</option>
      {selectedProtocol?.definition.groups.map((g,i)=><option key={g.id} value={g.id}>第 {i+1} 组</option>)}</select></label>
      <label className="checkbox"><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/>纳入人工标记无效／排除的已完成试次</label>
    </div></div>
    {version?<Loading what={data}/>:<Empty title="选择协议后查看统计">分析按研究环境与协议版本隔离。</Empty>}
    {data.data&&<>
      <div className="dash-card admin-form"><h2>{spec.title}</h2>
        <p>共有 {subjects.length} 名参与者。{summary?.n??0} 名有可用的偏差值，{subjects.length-(summary?.n??0)} 名缺失。{obs.length-eligible.length} 条试次未纳入；{eligible.length-measured.length} 条已纳入试次缺少该指标。重复试次先按参与者平均。</p>
        {summary?<RawTable data={[summary as unknown as Entry]} fields={ [['n','有效人数'],['average','均值（秒）'],['median','中位数（秒）'],['sd','标准差（秒）'],['q1','Q1（秒）'],['q3','Q3（秒）']] }/>:<Empty title="暂无可分析的实际结果"/>}
        {summary&&<Scatter id={'metric-'+type} points={byPerson.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))}
          x={type==='estimation'?'实际时长（秒）':'目标或预计时长（秒）'} y={type==='estimation'?'估计时长（秒）':'实际时长（秒）'}/>}
        <button className="button secondary small" onClick={()=>setShowTable(!showTable)}>{showTable?'收起试次表':'查看试次数据表'}</button>
        {showTable&&<RawTable data={obs} fields={ [['participant','参与者'],[spec.x,'参考（ms）'],[spec.y,'结果（ms）'],[spec.field,'带方向偏差（ms）'],
          ...(type==='estimation'?[['estimated_min_ms','最短（ms）'],['estimated_max_ms','最长（ms）'],['missing_reason','缺失原因']] as [string,string][]:[]),['eligible','纳入']] }/>}
      </div>
      {type==='stopping'&&<div className="dash-card admin-form"><h2>按分配条件比较</h2>
        <p>普通模式 {eligible.filter(r=>r.condition==='ordinary').length} 轮 · TimeAnchor {validAnchor.length} 轮 · 提示展示 {validAnchor.filter(r=>number(r.anchor_trigger_ms)).length} 轮 · 安全上限结束 {eligible.filter(r=>r.stop_reason==='safety_cap').length} 轮。</p>
        <p>显示后选择结束 {validAnchor.filter(r=>r.anchor_response==='stop').length} 轮，选择继续 {validAnchor.filter(r=>r.anchor_response==='continue').length} 轮。配对包含提醒未触发的干预轮。</p>
      </div>}
      {pairSummary&&<div className="dash-card admin-form"><h2>个体配对比较</h2><p>有效配对 {pairSummary.n} 人。{type==='stopping'?'TimeAnchor − 普通':'短视频 − 阅读'} 中位数 {pairSummary.median.toFixed(3)}{type==='stopping'?' 秒':'（比值）'}。</p>
        <Scatter id={'pair-'+type} points={pairPoints} x={type==='stopping'?'普通超时量（秒）':'阅读估时比'} y={type==='stopping'?'TimeAnchor 超时量（秒）':'短视频估时比'}/></div>}
      {type==='estimation'&&intervalPairs.length>0&&<div className="dash-card admin-form"><h2>区间配对明细</h2>
        <RawTable data={intervalPairs.map(row=>({...row,participant:subjects.find(p=>p.id===row.participant_id)?.participant_code}))}
          fields={ [['participant','参与者'],['paired_ratio_difference','估时比例差'],['paired_absolute_error_difference','绝对相对误差差'],
            ['paired_range_width_difference_ms','区间宽度差（ms）']] }/></div>}
      <div className="dash-card admin-form"><h2>社会环境与行为偏差</h2>
        <label>选择数值或量表题<select value={question} onChange={e=>setQuestion(e.target.value)}><option value="">选择一个问题</option>{surveyDefinitions.map(q=><option key={q.id} value={q.id}>{q.dimension? q.dimension+' · ':''}{q.text}</option>)}</select></label>
        {question&&<p>Pearson r = {correlation.r===null?'不可估计':correlation.r.toFixed(3)}，有效人数 {correlation.n}。仅使用同时具备可用回答与行为指标的参与者，用于探索关联。</p>}
      </div>
    </>}
  </section>
}
function Scatter({id,points,x,y}:{id:string;points:Point[];x:string;y:string}){
  if(!points.length)return null
  const extent=Math.max(1,...points.flatMap(p=>[p.x,p.y]))
  const positionX=(v:number)=>54+v/extent*500
  const positionY=(v:number)=>257-v/extent*220
  return <div className="chart-wrap">
    <svg id={id} viewBox="0 0 610 320" role="img" aria-label={x+' 与 '+y+'；'+points.length+' 人'} xmlns="http://www.w3.org/2000/svg">
      <rect width="610" height="320" fill="#fff"/>
      {[0,1,2,3,4].map(i=><g key={i}><line x1="54" x2="554" y1={positionY(i*extent/4)} y2={positionY(i*extent/4)} stroke="#dfe8e1"/>
        <text x="46" y={positionY(i*extent/4)+4} textAnchor="end" fontSize="12" fill="#5b6e67">{(extent*i/4).toFixed(1)}</text>
        <text x={positionX(i*extent/4)} y="277" textAnchor="middle" fontSize="12" fill="#5b6e67">{(extent*i/4).toFixed(1)}</text></g>)}
      <line x1="54" x2="554" y1="257" y2="37" stroke="#a8bdb3" strokeDasharray="4 4"/>
      {points.map(p=><circle key={p.id} cx={positionX(p.x)} cy={positionY(p.y)} fill="#28765e" fillOpacity=".76" r="5"><title>{p.id}: {p.x}, {p.y}</title></circle>)}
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
