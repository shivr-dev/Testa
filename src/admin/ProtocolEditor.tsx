import { useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Copy, GripVertical, Plus, Trash2 } from 'lucide-react'
import type { Definition, Playlist, Protocol, Question, ReadingArticle, Step } from '../core/types'
import { issuesInQuestions, localSession, orderedSteps, stepKinds, validateDefinition } from '../core/protocol'
import { blankDefinition, newStep, stepNames, surveyDraft } from '../core/templates'
import { errorText, rpc } from '../services/backend'
import { saveSession } from '../services/local'
import { playlists, protocols, readingArticles, surveys, type Study, type SurveyVersion } from './data'
import { Empty, Loading, Stamp, useLoad } from './ui'
import { download } from './export'

const editJson = (value:unknown)=>JSON.stringify(value,null,2)
const parsed = <T,>(input:string)=>JSON.parse(input) as T

export function Protocols({ study }: {study:Study}) {
  const resource=useLoad(async()=>{
    const [versions,lists,forms,articles]=await Promise.all([protocols(study.id),playlists(study.id),surveys(study.id),readingArticles(study.id)])
    return {versions,lists,forms,articles}
  },study.id)
  const [selected,setSelected]=useState<Protocol>()
  const [editing,setEditing]=useState(false)
  function choose(value?:Protocol) {setSelected(value);setEditing(true)}
  return <section className="stack">
    <Loading what={resource}/>
    {resource.data&&editing ? <Editor key={selected?.id??'new'} study={study} selected={selected} {...resource.data}
      close={()=>{setEditing(false);resource.refresh()}}/>:resource.data&&<>
      <div className="dash-card section-head"><div><h2>协议版本</h2><p>发布时锁定任务、素材和问卷。进行中的会话继续使用加入时绑定的版本。</p></div>
        <button className="button primary small" onClick={()=>choose()}><Plus size={17}/>新建协议</button></div>
      {!resource.data.versions.length&&<Empty title="还没有研究协议">创建一个草稿，配置参与流程和审批条件。</Empty>}
      {resource.data.versions.map(value=><button className="resume-row" key={value.id} onClick={()=>choose(value)}>
        <span><strong>{value.name}</strong><small>版本 {value.version} · {value.definition.steps?.length??0} 个步骤</small></span><Stamp value={value.status}/>
      </button>)}
    </>}
  </section>
}
function Editor({study,selected,lists,forms,versions,articles,close}:{
  study:Study;selected?:Protocol;lists:Playlist[];forms:SurveyVersion[];versions:Protocol[];articles:ReadingArticle[];close:()=>void
}) {
  const [name,setName]=useState(selected?.name??'')
  const [def,setDef]=useState<Definition>(()=>structuredClone(selected?.definition??blankDefinition()))
  const [focused,setFocused]=useState<string>()
  const [newType,setType]=useState<Step['type']>('video_exposure')
  const [msg,setMsg]=useState('')
  const [busy,setBusy]=useState(false)
  const [drag,setDrag]=useState<string>()
  const [compare,setCompare]=useState('')
  const [previewGroup,setPreviewGroup]=useState('')
  const [reverse,setReverse]=useState(false)
  const [id,setId]=useState(selected?.id)
  const readOnly=Boolean(selected&&selected.status!=='draft'&&id===selected.id)
  const active=def.steps.find(x=>x.id===focused)
  const issues=validateDefinition(def,study.environment)
  const compareWith=versions.find(v=>v.id===compare)
  const update=(patch:Partial<Definition>)=>setDef(value=>({...value,...patch}))
  const updateStep=(patch:Partial<Step>)=>update({steps:def.steps.map(s=>s.id===focused?{...s,...patch}:s)})
  const useLists=(ids:string[])=>[...new Map([...def.playlists,...lists.filter(l=>ids.includes(l.id))].map(l=>[l.id,l])).values()]
  function move(from:string,target:number) {
    const rows=[...def.steps]
    const index=rows.findIndex(s=>s.id===from)
    if(index<0||target<0||target>=rows.length)return
    rows.splice(target,0,rows.splice(index,1)[0]);update({steps:rows})
  }
  async function perform(operation:'save'|'copy'|'approve'|'publish'|'archive') {
    setBusy(true);setMsg('')
    try {
      if(operation==='save'||operation==='copy'){
        if(!name.trim())throw new Error('请输入协议名称。')
        const returned=await rpc<string>('tg_save_protocol',{study:study.id,draft:operation==='copy'?null:id??null,label:name,def})
        setId(returned)
        setMsg(operation==='copy'?'已创建新的草稿版本。':'草稿已保存。')
        if(operation==='copy')close()
      } else {
        let version=id
        if(operation==='approve'){
          if(issues.length)throw new Error('请先处理协议检查中的问题。')
          version=await rpc<string>('tg_save_protocol',{study:study.id,draft:id??null,label:name,def})
        }
        await rpc('tg_protocol_action',{protocol:version,operation})
        close()
      }
    } catch(reason){setMsg(errorText(reason))}
    finally{setBusy(false)}
  }
  async function preview() {
    if(!import.meta.env.DEV) return
    const errors=validateDefinition(def,'development')
    if(errors.length){setMsg(errors[0]);return}
    const session=localSession(def,'development',{
      main_group:previewGroup||null,activity_order:reverse?'BA':'AB',intervention_order:reverse?'BA':'AB',playlist_order:reverse?'BA':'AB',
    })
    await saveSession(session)
    window.open(import.meta.env.BASE_URL+'#/study/session/'+session.id,'_blank','noopener')
  }
  const sequence=orderedSteps(def,{main_group:previewGroup||null,activity_order:reverse?'BA':'AB',intervention_order:reverse?'BA':'AB',
    playlist_order:reverse?'BA':'AB',algorithm_version:'preview'})
  return <div className="stack">
    <div className="dash-card section-head"><div><button className="link-button" onClick={close}>← 返回版本列表</button><h2>{selected?.name??'新建协议'} {selected&&<Stamp value={selected.status}/>}</h2></div>
      <div className="hero-actions">
        {!readOnly?<><button className="button secondary small" disabled={busy} onClick={()=>void perform('save')}>保存草稿</button>
          <button className="button primary small" disabled={busy||!!issues.length} onClick={()=>void perform('approve')}>提交为已批准</button></>:
          <><button className="button secondary small" disabled={busy} onClick={()=>void perform('copy')}><Copy size={15}/>复制为草稿</button>
          {selected?.status==='approved'&&<button className="button primary small" disabled={busy} onClick={()=>void perform('publish')}>发布版本</button>}
          {selected&&['approved','active','pilot'].includes(selected.status)&&<button className="button secondary small" disabled={busy}
            onClick={()=>{if(window.confirm('归档后该版本停止招募。确认归档？'))void perform('archive')}}>归档</button>}</>}
      </div></div>
    {msg&&<p className="notice" role="status">{msg}</p>}
    <fieldset disabled={readOnly} className="dash-card admin-form"><legend>参与说明与审批</legend>
      <div className="form-grid"><label>协议名称<input value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>会话上限（毫秒）<input type="number" min="1000" max="14400000" value={def.maximum_session_ms||''} onChange={e=>update({maximum_session_ms:Number(e.target.value)})}/></label>
        {([['summary','研究活动简介'],['contact','研究团队联系方式'],['consent_copy','批准的同意说明'],['consent_version','同意版本'],
          ['withdrawal','退出和撤回政策'],['retention','数据保留政策'],['approval_reference','学校及监护流程审批编号']] as const).map(([key,label])=><label key={key}>{label}
            <textarea rows={key==='consent_copy'?3:1} value={def[key]} onChange={e=>update({[key]:e.target.value})}/></label>)}
        <label>隐藏时间复核阈值（毫秒，0 表示关闭）<input type="number" min="0" value={def.quality.hidden_threshold_ms} onChange={e=>update({quality:{hidden_threshold_ms:Number(e.target.value)}})}/></label>
      </div>
      <label className="checkbox"><input type="checkbox" checked={def.verified_devices} onChange={e=>update({verified_devices:e.target.checked})}/>已通过现场设备及材料验证</label>
    </fieldset>
    <div className="editor-grid">
      <fieldset className="dash-card admin-form"><legend>实验流程</legend>
        <div className="inline-edit"><select disabled={readOnly} aria-label="新步骤类型" value={newType} onChange={e=>setType(e.target.value as Step['type'])}>{stepKinds.map(type=><option key={type} value={type}>{stepNames[type]}</option>)}</select>
          <button className="button secondary small" disabled={readOnly} onClick={()=>{
            const row=newStep(newType);const last=def.steps.at(-1)?.type==='completion'?def.steps.length-1:def.steps.length
            update({steps:[...def.steps.slice(0,last),row,...def.steps.slice(last)]});setFocused(row.id)
          }}><Plus size={16}/>添加</button></div>
        <div className="step-list">{def.steps.map((step,index)=><div key={step.id} className={'step-row'+(step.id===focused?' current':'')} draggable={!readOnly}
          onDragStart={()=>setDrag(step.id)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(drag)move(drag,index);setDrag(undefined)}}>
          <GripVertical size={16}/><button className="link-button step-name" onClick={()=>setFocused(step.id)}>{step.title}<small>{stepNames[step.type]}{!step.enabled?' · 停用':''}</small></button>
          <button className="icon-button" aria-label="向上移动" disabled={readOnly||index===0} onClick={()=>move(step.id,index-1)}><ArrowUp size={14}/></button>
          <button className="icon-button" aria-label="向下移动" disabled={readOnly||index===def.steps.length-1} onClick={()=>move(step.id,index+1)}><ArrowDown size={14}/></button>
        </div>)}</div></fieldset>
      <fieldset disabled={readOnly} className="dash-card admin-form"><legend>步骤参数</legend>
        {active?<StepEdit key={active.id} value={active} lists={lists} forms={forms} steps={def.steps} articles={articles} pilot={study.environment==='pilot'}
          edit={patch=>{if(patch.playlist||patch.playlists)setDef(v=>({...v,playlists:useLists(patch.playlists??[patch.playlist!]),
            steps:v.steps.map(s=>s.id===active.id?{...s,...patch}:s)}));else updateStep(patch)}}
          duplicate={()=>{const copy={...structuredClone(active),id:crypto.randomUUID(),title:active.title+'（副本）'}
            update({steps:def.steps.flatMap(s=>s.id===active.id?[s,copy]:[s])});setFocused(copy.id)}}
          remove={()=>{update({steps:def.steps.filter(s=>s.id!==active.id)});setFocused(undefined)}}/> :
          <Empty title="选择一个步骤">可调整参数、复制步骤与更改顺序。</Empty>}
      </fieldset>
    </div>
    <fieldset disabled={readOnly} className="dash-card admin-form"><legend>分组和顺序</legend>
      <div className="form-grid">
        {([['groups','三组随机分配'],['activity','估时活动 AB / BA'],['intervention','普通／TimeAnchor 顺序'],['playlist','视频集合 AB / BA']] as const).map(([key,label])=><label key={key} className="checkbox">
          <input type="checkbox" checked={def.randomization[key]} onChange={e=>update({randomization:{...def.randomization,[key]:e.target.checked}})}/>{label}</label>)}
      </div>
      {def.groups.map((g,i)=><div key={g.id} className="group-config">
        <label>第 {i+1} 组条件<input value={g.condition} placeholder="实验条件尚未定义" onChange={e=>update({groups:def.groups.map(x=>x.id===g.id?{...x,condition:e.target.value}:x)})}/></label>
        <label>步骤 ID（按顺序以逗号分隔）<input value={g.sequence.join(',')} list="step-ids" onChange={e=>update({groups:def.groups.map(x=>x.id===g.id?{...x,sequence:e.target.value.split(',')}:x)})}/></label>
        <button className="button secondary small" onClick={()=>update({groups:def.groups.map(x=>x.id===g.id?{...x,sequence:def.steps.filter(s=>s.enabled).map(s=>s.id)}:x)})}>复制当前流程</button>
      </div>)}
      <datalist id="step-ids">{def.steps.map(s=><option value={s.id} key={s.id}>{s.title}</option>)}</datalist>
      {(['activity','intervention'] as const).map(kind=>{
        const pair=def.pairs.find(p=>p.kind===kind)
        const change=(value:Partial<{a:string;b:string}>)=>update({pairs:[...def.pairs.filter(p=>p.kind!==kind),{kind,a:pair?.a??'',b:pair?.b??'',...value}]})
        return <div className="group-config" key={kind}><label>{kind==='activity'?'估时活动 A':'普通条件'}
          <select value={pair?.a??''} onChange={e=>change({a:e.target.value})}><option value="">请选择</option>{def.steps.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
          <label>{kind==='activity'?'估时活动 B':'TimeAnchor 条件'}<select value={pair?.b??''} onChange={e=>change({b:e.target.value})}>
            <option value="">请选择</option>{def.steps.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
          {pair&&<button className="button secondary small" onClick={()=>update({pairs:def.pairs.filter(p=>p.kind!==kind)})}>清除配对</button>}</div>
      })}
    </fieldset>
    <div className="dash-card admin-form"><h2>检查与预览</h2>
      {issues.length?<ul className="checks">{issues.map(issue=><li key={issue}>{issue}</li>)}</ul>:<p className="notice">客户端检查通过。数据库会在批准和发布时重新验证。</p>}
      <div className="form-grid"><label>预览组别<select value={previewGroup} onChange={e=>setPreviewGroup(e.target.value)}><option value="">默认流程</option>{def.groups.map((g,i)=><option key={g.id} value={g.id}>第 {i+1} 组</option>)}</select></label>
      <label className="checkbox"><input type="checkbox" checked={reverse} onChange={e=>setReverse(e.target.checked)}/>预览 BA 顺序</label></div>
      <ol>{sequence.map(s=><li key={s.id}>{s.title}</li>)}</ol>
      {import.meta.env.DEV&&<button className="button secondary small" onClick={()=>void preview().catch(reason=>setMsg(errorText(reason)))}>打开本机预览<ArrowRight size={16}/></button>}
      <label>与旧版本比较<select value={compare} onChange={e=>setCompare(e.target.value)}><option value="">选择协议版本</option>{versions.filter(v=>v.id!==id).map(v=><option key={v.id} value={v.id}>v{v.version} · {v.name}</option>)}</select></label>
      {compareWith&&<ul>{Object.keys(def).filter(key=>JSON.stringify(def[key as keyof Definition])!==JSON.stringify(compareWith.definition[key as keyof Definition])).map(key=><li key={key}>{key} 有变化</li>)}</ul>}
    </div>
  </div>
}

function StepEdit({value,lists,forms,steps,articles,pilot,edit,duplicate,remove}:{
  value:Step;lists:Playlist[];forms:SurveyVersion[];steps:Step[];articles:ReadingArticle[];pilot:boolean;edit:(p:Partial<Step>)=>void;duplicate:()=>void;remove:()=>void
}) {
  const [configuration,setConfiguration]=useState(editJson(value))
  const [jsonError,setJsonError]=useState('')
  const numeric=(key:keyof Step,label:string)=><label key={key}>{label}<input type="number" min="0" value={String(value[key]??'')} onChange={e=>edit({[key]:e.target.value===''?undefined:Number(e.target.value)})}/></label>
  const hasMedia=['video_exposure','autonomous_stop','time_anchor'].includes(value.type)
  return <>
    <label>名称<input value={value.title} onChange={e=>edit({title:e.target.value})}/></label>
    <label>步骤 ID<input readOnly value={value.id}/></label>
    <label>指导语<textarea rows={2} value={value.instruction} onChange={e=>edit({instruction:e.target.value})}/></label>
    <div className="inline-edit"><label className="checkbox"><input type="checkbox" checked={value.enabled} onChange={e=>edit({enabled:e.target.checked})}/>启用</label>
    <label className="checkbox"><input type="checkbox" checked={value.required??true} onChange={e=>edit({required:e.target.checked})}/>必需</label></div>
    {['time_calibration','video_exposure','reading_exposure','interactive_activity','task_execution','autonomous_stop','time_anchor'].includes(value.type)&&<div className="form-grid">
      {numeric('maximum_ms','安全上限（毫秒）')}
      <label>中断处理<select value={value.interruption??'invalidate'} onChange={e=>edit({interruption:e.target.value as Step['interruption']})}><option value="invalidate">结束并标记</option><option value="retry">允许重新开始</option></select></label>
    </div>}
    {value.type==='time_calibration'&&<div className="form-grid">{numeric('target_ms','单试次目标（毫秒）')}{numeric('break_ms','试次间休息（毫秒）')}
      <label>多试次目标序列（逗号分隔）<input defaultValue={value.targets_ms?.join(',')} onBlur={e=>edit({targets_ms:e.target.value.trim()?e.target.value.split(',').map(Number):undefined})}/></label></div>}
    {value.type==='reading_exposure'&&<>
      <label>添加已批准文章<select value="" onChange={e=>{
        const article=articles.find(a=>a.id===e.target.value)
        if(article)edit({reading_articles:[...value.reading_articles??[],article]})
      }}><option value="">选择版本</option>{articles.filter(a=>a.review_status==='approved'&&!value.reading_articles?.some(b=>b.id===a.id))
        .map(a=><option value={a.id} key={a.id}>{a.title} · v{a.version}</option>)}</select></label>
      {value.reading_articles?.map((article,i)=><div className="inline-edit" key={article.id}>
        <span>{i+1}. {article.title} · v{article.version}</span>
        <button className="link-button" onClick={()=>edit({reading_articles:value.reading_articles?.filter(a=>a.id!==article.id)})}>移除</button>
      </div>)}
      <label>读至篇尾<select value={value.reading_policy??''} onChange={e=>{const reading_policy=e.target.value as Step['reading_policy'];edit({reading_policy,fixed_ms:reading_policy==='finish'?undefined:value.fixed_ms})}}>
        <option value="">请选择</option><option value="wait">停留至活动结束</option><option value="reread">允许重读</option>
        <option value="next">可读下一篇</option><option value="finish">读至最后一篇后允许结束</option></select></label>
      <label>计时基准<select value={value.reference??''} onChange={e=>edit({reference:e.target.value as Step['reference']})}>
        <option value="">选择测量口径</option><option value="elapsed_ms">连续经过时间</option>
        <option value="active_ms">前台有效阅读暴露时间</option></select></label>
      {value.reading_policy!=='finish'&&numeric('fixed_ms','固定暴露时长（毫秒）')}
    </>}
    {hasMedia&&<><label>视频集合<select value={value.playlist??''} onChange={e=>edit({playlist:e.target.value})}><option value="">请选择集合</option>{lists.map(p=><option key={p.id} value={p.id}>{p.name} · {p.videos.length} 条</option>)}</select></label>
      {pilot&&value.type==='video_exposure'&&<label className="checkbox"><input type="checkbox" checked={value.personalized_feed??false}
        onChange={e=>edit({personalized_feed:e.target.checked})}/>按本轮观看行为调整视频顺序</label>}
      <label>计时基准<select value={value.reference??''} onChange={e=>edit({reference:e.target.value as Step['reference']})}><option value="">选择测量口径</option>
        <option value="elapsed_ms">连续经过时间</option><option value="active_ms">前台有效活动时间</option><option value="effective_ms">有效媒体播放时间</option></select></label>
      {value.type==='video_exposure'?numeric('fixed_ms','固定暴露时长（毫秒）'):<div className="form-grid">
        {numeric('planned_ms','计划时长（毫秒）')}{numeric('tolerance_ms','停止容许区间（毫秒）')}
        {([0,1] as const).map(i=><label key={i}>配对集合 {i===0?'A':'B'}<select value={value.playlists?.[i]??''} onChange={e=>{
          const tuple:[string,string]=value.playlists?[...value.playlists]:['','']
          tuple[i]=e.target.value
          edit({playlists:tuple})
        }}><option value="">使用单一集合时留空</option>{lists.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}
      </div>}
    </>}
    {value.type==='time_anchor'&&<div className="form-grid">{(['start_ms','end_ms','wait_ms'] as const).map((key,i)=><label key={key}>{['窗口开始（毫秒）','窗口结束（毫秒）','最长等待（毫秒）'][i]}
      <input type="number" min="0" value={value.anchor?.[key]??''} onChange={e=>edit({anchor:{start_ms:0,end_ms:0,wait_ms:0,
        boundaries:[],fallback:'none',copy:'',...value.anchor,[key]:Number(e.target.value)}})}/></label>)}
      <label>提示文案<textarea value={value.anchor?.copy??''} onChange={e=>edit({anchor:{start_ms:0,end_ms:0,wait_ms:0,boundaries:[],fallback:'none',...value.anchor,copy:e.target.value}})}/></label>
      {(['next','ended'] as const).map((key,i)=><label key={key} className="checkbox"><input type="checkbox" checked={value.anchor?.boundaries.includes(key)??false}
        onChange={e=>edit({anchor:{start_ms:0,end_ms:0,wait_ms:0,fallback:'none',copy:'',...value.anchor,boundaries:e.target.checked?
          [...(value.anchor?.boundaries??[]),key]:(value.anchor?.boundaries??[]).filter(b=>b!==key)}})}/>{i?'当前片段结束':'主动滑到下一条'}</label>)}
    </div>}
    {['time_estimation','subjective_rating'].includes(value.type)&&<><label>绑定活动<select multiple value={value.measure??[]} onChange={e=>edit({measure:Array.from(e.target.selectedOptions).map(o=>o.value)})}>
      {steps.filter(s=>s.type==='video_exposure'||s.type==='reading_exposure').map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
      {value.type==='time_estimation'&&<>
        <label>估时方式<select value={value.estimation_method==='interval_v1'?'interval':'legacy'} onChange={e=>edit({estimation_method:e.target.value==='interval'?'interval_v1':undefined,technical_pilot:e.target.value==='legacy'})}>
          <option value="interval">短视频与阅读区间</option><option value="legacy">单活动技术预试验</option></select></label>
        <label>估时问题顺序<select value={value.estimation_order??'activity'} onChange={e=>edit({estimation_order:e.target.value as Step['estimation_order']})}>
          <option value="activity">依活动出现顺序</option><option value="video_first">先短视频</option><option value="reading_first">先阅读</option></select></label>
        {numeric('max_answer_ms','估时输入上限（毫秒，留空使用系统上限）')}
        <label className="checkbox"><input type="checkbox" checked={Boolean(value.allow_missing_estimate)} onChange={e=>edit({allow_missing_estimate:e.target.checked})}/>允许无法估计、不确定或不愿回答</label>
      </>}
    </>}
    {value.type==='survey'&&<label>绑定已发布问卷<select value="" onChange={e=>{
      const row=forms.find(v=>v.id===e.target.value);if(row)edit({questions:row.questions})
    }}><option value="">从问卷版本复制</option>{forms.filter(v=>v.status==='published').map(v=><option key={v.id} value={v.id}>{v.name} · v{v.version}</option>)}</select></label>}
    <details><summary>高级参数 JSON</summary><label>配置<textarea className="mono" rows={9} value={configuration} onFocus={()=>{if(!jsonError)setConfiguration(editJson(value))}} onChange={e=>setConfiguration(e.target.value)}/></label>
      {jsonError&&<p role="alert">{jsonError}</p>}<button className="button secondary small" onClick={()=>{try{
        const next=parsed<Step>(configuration)
        if(next.id!==value.id||next.type!==value.type)throw new Error('步骤 ID 和类型必须保持一致。')
        edit(next);setJsonError('')
      }catch(reason){setJsonError(errorText(reason))}}}>应用 JSON</button></details>
    <div className="hero-actions"><button className="button secondary small" onClick={duplicate}><Copy size={15}/>复制</button>
      <button className="button secondary small" onClick={remove}><Trash2 size={15}/>删除</button></div>
  </>
}

export function Surveys({study}:{study:Study}) {
  const rows=useLoad(()=>surveys(study.id),study.id)
  const [name,setName]=useState('')
  const [json,setJson]=useState(editJson(surveyDraft))
  const [selectedId,setSelectedId]=useState('')
  const [msg,setMsg]=useState('')
  const [busy,setBusy]=useState(false)
  let issues:string[]
  let questions:Question[]=[]
  try {questions=parsed<Question[]>(json);issues=issuesInQuestions(questions)} catch {issues=['JSON 格式无效']}
  const selected=questions.find(q=>q.id===selectedId)
  function edit(items:Question[]) {setJson(editJson(items))}
  function change(patch:Partial<Question>){
    if(selected)edit(questions.map(q=>q.id===selected.id?{...q,...patch}:q))
  }
  function move(delta:number){
    const from=questions.findIndex(q=>q.id===selectedId)
    const to=from+delta
    if(from<0||to<0||to>=questions.length)return
    const next=[...questions]
    next.splice(to,0,next.splice(from,1)[0])
    edit(next)
  }
  async function save(publish:boolean) {
    setBusy(true);setMsg('')
    try {
      await rpc('tg_save_survey',{study:study.id,label:name,items:questions,publish})
      rows.refresh();setMsg(publish?'问卷版本已发布。':'已保存新的草稿版本。')
    } catch(reason){setMsg(errorText(reason))}finally{setBusy(false)}
  }
  return <div className="editor-grid">
    <section className="dash-card admin-form"><h2>问卷版本</h2><Loading what={rows}/>
      {rows.data?.map(row=><button key={row.id} className="resume-row" onClick={()=>{setName(row.name);setJson(editJson(row.questions));setSelectedId('')}}>
        <span>{row.name} · v{row.version}</span><Stamp value={row.status}/></button>)}
      <label>问卷名称<input value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>导入 JSON<input type="file" accept=".json,application/json" onChange={e=>{const file=e.target.files?.[0];if(file&&file.size<131072)void file.text().then(setJson)}}/></label>
      <details><summary>查看或修改题目 JSON</summary><label>题目 JSON<textarea className="mono" rows={14} value={json} onChange={e=>setJson(e.target.value)}/></label></details>
      <button className="button secondary small" onClick={()=>download('timegap-survey.json',editJson(questions),'application/json')}>下载问卷 JSON</button>
      {!!issues.length&&<p className="notice error">检查题目或分支：{issues.join('、')}</p>}
      {msg&&<p className="notice" role="status">{msg}</p>}
      <div className="hero-actions"><button className="button secondary small" disabled={busy||!name||!!issues.length} onClick={()=>void save(false)}>保存草稿</button>
        <button className="button primary small" disabled={busy||!name||!!issues.length} onClick={()=>void save(true)}>发布新版本</button></div>
    </section>
    <section className="dash-card admin-form"><h2>编辑与预览单题</h2>
      <div className="inline-edit"><label>题目<select value={selectedId} onChange={e=>setSelectedId(e.target.value)}><option value="">选择题目</option>
      {questions.map(q=><option key={q.id} value={q.id}>{q.text}</option>)}</select></label>
      <button className="button secondary small" onClick={()=>{
        const id=crypto.randomUUID()
        edit([...questions,{id,version:1,text:'新问题',type:'single',phase:'final_survey',options:[{id:'a',label:'选项 A'},{id:'b',label:'选项 B'}]}])
        setSelectedId(id)
      }}><Plus size={16}/>添加</button></div>
      {selected?<><label>题干<textarea value={selected.text} onChange={e=>change({text:e.target.value})}/></label>
        <div className="form-grid">
          <label>类型<select value={selected.type} onChange={e=>{
            const type=e.target.value as Question['type']
            const options=['single','multiple','scale5','scale7'].includes(type)?selected.options??[{id:'a',label:'选项 A'},{id:'b',label:'选项 B'}]:undefined
            change({type,options})
          }}>{(['single','multiple','scale5','scale7','number','time','text'] as const).map((type,i)=><option key={type} value={type}>{['单选','多选','五级量表','七级量表','数值','时长','短文本'][i]}</option>)}</select></label>
          <label>研究维度<input value={selected.dimension??''} onChange={e=>change({dimension:e.target.value})}/></label>
        </div>
        <div className="hero-actions"><label className="checkbox"><input type="checkbox" checked={Boolean(selected.required)} onChange={e=>change({required:e.target.checked})}/>必答</label>
          <label className="checkbox"><input type="checkbox" checked={Boolean(selected.random)} onChange={e=>change({random:e.target.checked})}/>选项随机排序</label></div>
        {selected.options&&<div className="stack">{selected.options.map(option=><div className="inline-edit" key={option.id}>
          <label>{option.id}<input value={option.label} onChange={e=>change({options:selected.options?.map(v=>v.id===option.id?{...v,label:e.target.value}:v)})}/></label>
          <button className="icon-button" aria-label="移除此选项" onClick={()=>change({options:selected.options?.filter(v=>v.id!==option.id)})}><Trash2 size={15}/></button>
        </div>)}<button className="button secondary small" onClick={()=>change({options:[...selected.options??[],{id:crypto.randomUUID(),label:'新选项'}]})}>添加选项</button></div>}
        <div className="hero-actions"><button className="button secondary small" onClick={()=>move(-1)}><ArrowUp size={14}/>上移</button>
          <button className="button secondary small" onClick={()=>move(1)}><ArrowDown size={14}/>下移</button>
          <button className="button secondary small" onClick={()=>{edit(questions.filter(q=>q.id!==selectedId));setSelectedId('')}}><Trash2 size={14}/>删除题目</button></div>
        <div className="question-preview"><h3>{selected.text}</h3>
          {selected.options?.map(o=><div key={o.id} className="option">{o.label}</div>)??<input aria-label="答题预览" disabled/>}</div>
      </>:<Empty title="选择题目查看预览"/>}
    </section>
  </div>
}
