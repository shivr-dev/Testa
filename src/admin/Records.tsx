import { useState } from 'react'
import { Activity, ArrowUpRight, CalendarDays, CircleCheck, ClipboardList, Clock3, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Protocol } from '../core/types'
import { rpc, errorText } from '../services/backend'
import { count, participantFields, protocols, rows, type Entry, type Participant, type Study, type StudySession } from './data'
import { Empty, Loading, Pager, RawTable, Stamp, date, statusLabels, useLoad } from './ui'
import { SessionDetail } from './SessionDetail'
import { displayReason, percent, qualityRule, trialTitle } from './resultView'
import type { Trial } from './data'

export function Overview({ study }: {study:Study}) {
  const query=useLoad(async()=>{
    const [joined,complete,open,withdrawn,versions,latest]=await Promise.all([
      count('participants','id',{study_id:study.id}),count('participants','id',{study_id:study.id,status:'completed'}),
      count('participants','id',{study_id:study.id,status:'in_progress'}),count('participants','id',{study_id:study.id,status:'withdrawn'}),
      protocols(study.id),rows<StudySession>('sessions','id,status,started_at,protocol_id,current_index',{equals:{study_id:study.id},limit:6,order:'started_at'}),
    ])
    const current=versions.find(p=>p.status==='active'||p.status==='pilot')
    const groups=current?await Promise.all(current.definition.groups.map(async g=>({
      id:g.id,n:await count('assignments','id',{protocol_id:current.id,main_group:g.id}),
    }))):[]
    return {joined,complete,open,withdrawn,current,latest,groups}
  },study.id)
  const numbers=query.data
  return <section className="stack">
    <Loading what={query}/>
    <div className="kpi-grid">{[[Users,'已加入',numbers?.joined],[Activity,'进行中',numbers?.open],
      [CircleCheck,'已完成',numbers?.complete],[Clock3,'已退出',numbers?.withdrawn]].map(([Icon,label,n])=>{
      const Item=Icon as typeof Users
      return <div className="dash-card kpi" key={String(label)}><div className="dash-icon"><Item size={20}/></div><div><span>{String(label)}</span><strong>{n===undefined?'—':String(n)}</strong></div></div>
    })}</div>
    <section className="dash-card admin-form">
      <div className="section-head"><div><h2>参与完成率</h2><p>{numbers?.joined?(`${numbers.complete} / ${numbers.joined} 名参与者已完成`):'有参与记录后显示完成率。'}</p></div>
        <strong>{numbers?.joined?percent(numbers.complete/numbers.joined):'—'}</strong></div>
      {!!numbers?.joined&&<progress className="result-progress" max={numbers.joined} value={numbers.complete} aria-label="参与完成率"/>}
      <div className="hero-actions">
        <Link to="/admin/analytics" className="button primary small">查看研究分析 <ArrowUpRight size={16}/></Link>
        <Link to="/admin/quality" className="button secondary small">查看质量复核</Link>
      </div>
    </section>
    <div className="editor-grid">
      <section className="dash-card admin-form">
        <div className="section-head"><div><h2>当前招募协议</h2><p>开放状态和组别人数</p></div><ClipboardList size={22}/></div>
        {!numbers?.current?<Empty title="没有开放招募的版本">完成协议检查与审批后可以发布版本。</Empty>:<>
          <div className="asset-row"><span><strong>{numbers.current.name}</strong><small>版本 {numbers.current.version}</small></span><Stamp value={numbers.current.status}/></div>
          {numbers.current.definition.randomization.groups&&numbers.groups.map((g,index)=><div className="asset-row" key={g.id}><span>第 {index+1} 组</span><strong>{g.n}</strong></div>)}</>}
        <Link to="/admin/protocols" className="text-action">打开协议 <ArrowUpRight size={16}/></Link>
      </section>
      <section className="dash-card admin-form">
        <div className="section-head"><div><h2>最近的会话</h2><p>按开始时间排序</p></div><CalendarDays size={22}/></div>
        {!numbers?.latest.length?<Empty title="尚无研究会话">通过资格邀请码加入后，会话才会出现在这里。</Empty>:
          numbers.latest.map(s=><Link className="resume-row" key={s.id} to={'/admin/sessions/'+s.id}><span>{date(s.started_at)}</span><Stamp value={s.status}/></Link>)}
        <Link to="/admin/sessions" className="text-action">查看所有会话 <ArrowUpRight size={16}/></Link>
      </section>
    </div>
  </section>
}

export function Participants({study}:{study:Study}) {
  const [page,setPage]=useState(0)
  const [status,setStatus]=useState('')
  const [search,setSearch]=useState('')
  const [code,setCode]=useState('')
  const [selected,setSelected]=useState<Participant>()
  const query=useLoad(()=>rows<Participant>('participants',participantFields,{
    equals:{study_id:study.id,...(status?{status}:{}),...(code?{participant_code:code}:{})},page,order:'created_at',
  }),[study.id,status,code,page].join(':'))
  const details=useLoad(async()=>{
    if(!selected)return
    const [sessions,assignments,consents]=await Promise.all([
      rows<StudySession>('sessions','id,status,protocol_id,current_index,started_at',{equals:{participant_id:selected.id},order:'started_at'}),
      rows<Entry>('assignments','id,participant_id,protocol_id,main_group,activity_order,intervention_order,playlist_order',{equals:{participant_id:selected.id}}),
      rows<Entry>('consents','participant_id,consent_version,guardian_permission_status,accepted_at,withdrawal_requested,withdrawal_resolution',
        {equals:{participant_id:selected.id},order:'accepted_at'}),
    ])
    return {sessions,assignments,consents}
  },selected?.id??'')
  const [reason,setReason]=useState('')
  const [msg,setMsg]=useState('')
  return <section className="stack">
    <div className="dash-card admin-form"><div className="form-grid"><form className="inline-edit" onSubmit={e=>{e.preventDefault();setCode(search.trim().toUpperCase());setPage(0)}}>
      <label>匿名编号<input value={search} placeholder="P001" onChange={e=>setSearch(e.target.value)}/></label><button className="button secondary small">搜索</button></form>
      <label>完成状态<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">全部</option><option value="in_progress">进行中</option><option value="completed">已完成</option><option value="withdrawn">已退出</option><option value="expired">已结束</option></select></label></div>
      <Loading what={query}/>
      {query.data&&!query.data.length&&<Empty title="未找到参与者"/>}
      {query.data?.map(p=><button className="resume-row" key={p.id} onClick={()=>{setSelected(p);setMsg('');setReason('')}}><span><strong>{p.participant_code}</strong><small>{date(p.created_at)}</small></span><Stamp value={p.status}/></button>)}
      <Pager page={page} setPage={setPage} more={query.data?.length===50}/>
    </div>
    {selected&&<div className="dash-card admin-form">
      <h2>{selected.participant_code}</h2><Loading what={details}/>
      {details.data&&<>
        <h3>分配记录</h3><RawTable data={details.data.assignments} fields={ [['main_group','主组别'],['activity_order','活动顺序'],['intervention_order','干预顺序'],['playlist_order','素材顺序']] }/>
        <h3>会话</h3>{details.data.sessions.map(s=><Link className="resume-row" to={'/admin/sessions/'+s.id} key={s.id}><span>{date(s.started_at)}</span><Stamp value={s.status}/></Link>)}
        <h3>同意及撤回</h3><RawTable data={details.data.consents} fields={ [['consent_version','同意版本'],['guardian_permission_status','资格确认'],['accepted_at','同意时间'],['withdrawal_requested','撤回申请'],['withdrawal_resolution','处理记录']] }/>
        {details.data.consents[0]?.withdrawal_requested===true&&<form className="stack" onSubmit={e=>{e.preventDefault();void rpc('tg_resolve_withdrawal',{
          participant:selected.id,rationale:reason,
        }).then(()=>{setMsg('处理记录已保存。');details.refresh()},e=>setMsg(errorText(e)))}}>
          <label>撤回处理记录<textarea required minLength={3} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <button className="button primary small">记录处理结果</button></form>}
        {msg&&<p className="notice" role="status">{msg}</p>}
      </>}
    </div>}
  </section>
}

export function Sessions({study,id}:{study:Study;id?:string}) {
  return id?<SessionDetail key={id} study={study} id={id}/>:<SessionList study={study}/>
}

function SessionList({study}:{study:Study}) {
  const [page,setPage]=useState(0)
  const [version,setVersion]=useState('')
  const [status,setStatus]=useState('')
  const [code,setCode]=useState('')
  const protocolsQuery=useLoad(()=>protocols(study.id),study.id)
  const query=useLoad(async()=>{
    const filters:Record<string,string>={study_id:study.id,...(status?{status}:{}),...(version?{protocol_id:version}:{})}
    if(code){
      const [person]=await rows<Participant>('participants','id,participant_code',{equals:{study_id:study.id,participant_code:code},limit:1})
      if(!person)return {items:[],people:new Map<string,string>(),total:0}
      filters.participant_id=person.id
    }
    const [items,total]=await Promise.all([
      rows<StudySession>('sessions','id,status,started_at,ended_at,protocol_id,participant_id,current_index',
        {equals:filters,page,order:'started_at'}),
      count('sessions','id',filters),
    ])
    const people=await rows<Participant>('participants','id,participant_code',{equals:{study_id:study.id},
      ids:{column:'id',values:[...new Set(items.map(item=>item.participant_id))]}})
    return {items,people:new Map(people.map(person=>[person.id,person.participant_code])),total}
  },[study.id,page,version,status,code].join(':'))
  const versions=new Map(protocolsQuery.data?.map(p=>[p.id,p.version]))
  return <section className="dash-card admin-form">
    <div className="section-head"><div><h2>研究会话</h2><p>{query.data?.total??'—'} 条匹配会话</p></div>
      <button className="button secondary small" onClick={query.refresh}>刷新记录</button></div>
    <div className="result-filters">
      <VersionSelect values={protocolsQuery.data??[]} value={version} onChange={v=>{setPage(0);setVersion(v)}}/>
      <label>会话状态<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">全部状态</option>
        {['in_progress','completed','withdrawn','expired'].map(value=><option value={value} key={value}>{statusLabels[value]}</option>)}</select></label>
      <form className="inline-edit" onSubmit={e=>{e.preventDefault();setCode(String(new FormData(e.currentTarget).get('participant')??'').trim().toUpperCase());setPage(0)}}>
        <label>匿名编号<input name="participant" placeholder="P001"/></label><button className="button secondary small">搜索</button></form>
    </div>
    <Loading what={query}/>
    {query.data?.items.length===0&&<Empty title="没有匹配的会话">会话会在参与者用邀请码加入后出现。</Empty>}
    {query.data?.items.map(s=><Link className="resume-row result-session-row" key={s.id} to={'/admin/sessions/'+s.id}>
      <span><strong>{query.data?.people.get(s.participant_id)??'匿名参与者'}</strong><small>{date(s.started_at)}</small></span>
      <span><small>{versions.has(s.protocol_id)?'协议 v'+versions.get(s.protocol_id):'—'}</small><small>已记录 {s.current_index} 个阶段</small></span>
      <Stamp value={s.status}/></Link>)}
    <Pager page={page} setPage={setPage} more={(page+1)*50<(query.data?.total??0)}/>
  </section>
}

export function VersionSelect({values,value,onChange}:{values:Protocol[];value:string;onChange:(value:string)=>void}) {
  return <label>协议版本<select value={value} onChange={e=>onChange(e.target.value)}><option value="">所有已记录版本</option>
    {values.filter(p=>p.status!=='draft'&&p.status!=='approved').map(p=><option value={p.id} key={p.id}>v{p.version} · {p.name}</option>)}</select></label>
}

export function Quality({study}:{study:Study}) {
  const [page,setPage]=useState(0)
  const [verdict,setVerdict]=useState('needs_review')
  const [selected,setSelected]=useState<string>()
  const [reason,setReason]=useState('')
  const [msg,setMsg]=useState('')
  const query=useLoad(async()=>{
    const {data,error}=await (await import('../services/backend')).backend()
      .from('trials').select('id,step_id,experiment_type,quality_status,completion_reason,session_id,sessions!inner(study_id)')
      .eq('sessions.study_id',study.id).eq('quality_status',verdict).order('id').range(page*50,page*50+49)
    if(error)throw error
    return data as Entry[]
  },[study.id,verdict,page].join(':'))
  const evidence=useLoad(()=>selected?rows<Entry>('quality_flags','*',{equals:{trial_id:selected}}):Promise.resolve([]),selected??'')
  async function review(next:string) {
    try {
      await rpc('tg_review_trial',{trial:selected,verdict:next,rationale:reason})
      setMsg('判定已保存。');setSelected(undefined);query.refresh()
    }catch(e){setMsg(errorText(e))}
  }
  return <section className="dash-card admin-form"><h2>试次复核</h2>
    <label>质量状态<select value={verdict} onChange={e=>{setPage(0);setVerdict(e.target.value)}}>{['needs_review','unreviewed','valid','flagged','invalid','excluded'].map(status=><option value={status} key={status}>{statusLabels[status]}</option>)}</select></label>
    <Loading what={query}/>{query.data&&!query.data.length&&<Empty title="当前没有需要查看的试次"/>}
    {query.data?.map(row=><div className="asset-row" key={String(row.id)}><span>{trialTitle(row as unknown as Trial)} · {displayReason(row.completion_reason)}</span>
      <Link to={'/admin/sessions/'+row.session_id+'?trial='+row.id}>查看阶段</Link><button className="button secondary small" onClick={()=>{setSelected(String(row.id));setReason('');setMsg('')}}>复核</button></div>)}
    <Pager page={page} setPage={setPage} more={query.data?.length===50}/>
    {selected&&<div className="list-block stack"><h3>复核证据</h3><Loading what={evidence}/><RawTable data={(evidence.data??[]).map(row=>({...row,rule:qualityRule(row.rule_id)}))} fields={ [['rule','规则'],['evidence','原始证据'],['resolution','结论']] }/>
      <label>理由<textarea minLength={3} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <div className="hero-actions"><button className="button primary small" disabled={reason.trim().length<3} onClick={()=>void review('valid')}>保留</button>
        <button className="button secondary small" disabled={reason.trim().length<3} onClick={()=>void review('excluded')}>排除</button>
        <button className="button secondary small" disabled={reason.trim().length<3} onClick={()=>void review('needs_review')}>继续复核</button></div>
    </div>}
    {msg&&<p className="notice" role="status">{msg}</p>}
  </section>
}
