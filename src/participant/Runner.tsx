import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, CircleCheck, Layers, FlaskConical, LogOut, ShieldCheck, WifiOff } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { appVersion, beginTrial, errorText, mySessions } from '../services/backend'
import { deleteDraft, enqueue, getDraft, getSession, outbox, saveDraft, saveLocalRecord, saveSession, type Draft } from '../services/local'
import { syncSession } from '../services/sync'
import { timedKinds, videoKinds } from '../core/protocol'
import { developmentAdapter } from '../core/activity'
import { TimingEngine } from '../core/timing'
import { transition, type Phase } from '../core/state'
import type { Response, Result, Session, Step, StopReason, StudyEvent, TrialSubmission } from '../core/types'
import { Brand } from '../ui/Brand'
import { Estimates, Questions, Rest, TimeInput } from './Survey'
import { Reading } from './Reading'
import { orderedMedia, VideoFeed } from './VideoFeed'

const localOnly = (session:Session) => session.environment==='development'||session.environment==='demo'
const iso = () => new Date().toISOString()
const keyFor = (s:Session) => s.id+':'+s.index

export default function Runner() {
  const {id=''}=useParams()
  const [session,setSession]=useState<Session>()
  const [error,setError]=useState('')
  const [request,setRequest]=useState(0)
  const [exclusive,setExclusive]=useState(false)
  const [busy,setBusy]=useState(false)
  const [pause,setPause]=useState(false)
  const [withdrawalPending,setWithdrawalPending]=useState(false)
  const [transitionScreen,setTransitionScreen]=useState(false)
  const navigate=useNavigate()
  useEffect(()=>{
    if(!id)return
    if(!navigator.locks){setExclusive(true);return}
    let live=true
    let release:()=>void=()=>{}
    const abort=new AbortController()
    const timeout=setTimeout(()=>abort.abort(),3000)
    setExclusive(false)
    void navigator.locks.request('timegap:'+id,{signal:abort.signal},async lock=>{
      clearTimeout(timeout)
      if(!live||!lock)return
      setExclusive(true)
      await new Promise<void>(resolve=>{release=resolve})
    }).catch(()=>{if(live)setError('这个研究会话正在另一个标签页运行。请关闭另一页再重试。')})
    return ()=>{live=false;clearTimeout(timeout);abort.abort();release()}
  },[id,request])
  useEffect(()=>{
    if(!exclusive)return
    let current=true
    void (async()=>{
      const cached=await getSession(id)
      if(cached&&localOnly(cached)) {if(current)setSession(cached);return}
      if(!navigator.onLine) throw new Error('联网后可验证身份与恢复实验记录。')
      const found=(await mySessions()).find(s=>s.id===id)
      if(!found) throw new Error('当前浏览器没有此研究会话的访问凭证。')
      if((await outbox(id)).length){
        try {
          const result=await syncSession(id)
          if(result){ if(current){setSession(result);setError('')} return }
        } catch(reason) {if(current)setError(errorText(reason))}
      }
      await saveSession(found)
      if(current)setSession(found)
    })().catch(reason=>{if(current)setError(errorText(reason))})
    return ()=>{current=false}
  },[id,request,exclusive])
  async function onProgress(next:Session, interstitial:boolean) {
    await saveSession(next)
    setSession(next);setPause(false);setError('');setWithdrawalPending(false)
    setTransitionScreen(interstitial && next.status==='in_progress')
  }
  async function doWithdraw(data:boolean) {
    if(!session||busy) return
    setBusy(true);setError('')
    try {
      if(localOnly(session)) {
        await onProgress({...session,status:'withdrawn',withdrawal_requested:data},false)
      } else {
        await enqueue({id:crypto.randomUUID(),session:id,kind:'withdraw',created:Date.now(),value:data})
        setWithdrawalPending(true)
        const result=await syncSession(id)
        if(result) await onProgress(result,false)
      }
    } catch(reason) {
      setError('退出请求已保存在本机，正等待同步。'+errorText(reason))
      setPause(true)
    } finally {setBusy(false)}
  }
  useEffect(()=>{
    if(!withdrawalPending)return
    const flush=()=>{
      void syncSession(id).then(next=>{
        if(next&&(next.status==='withdrawn'||next.withdrawal_requested)){setSession(next);setPause(false);setError('');setWithdrawalPending(false)}
      }).catch(()=>{})
    }
    window.addEventListener('online',flush)
    const timer=setInterval(flush,12000)
    return ()=>{window.removeEventListener('online',flush);clearInterval(timer)}
  },[id,withdrawalPending])
  if (!session||!exclusive) return <main className="small-page"><Brand/><h1>恢复研究会话</h1>
    <p role={error?'alert':'status'}>{error||'正在验证会话…'}</p><Link to="/resume">返回已有会话</Link>
    {error&&<button className="button secondary" onClick={()=>{setError('');setRequest(request+1)}}>重试</button>}</main>
  const actual=session.steps[session.index]
  const neutralBreak=actual?.type==='break'&&session.steps.some(step=>{
    if(step.estimation_method!=='interval_v1'||!step.measure)return false
    const positions=step.measure.map(id=>session.steps.findIndex(activity=>activity.id===id))
    return positions.length===2&&positions.every(i=>i>=0)&&session.index>Math.min(...positions)&&session.index<Math.max(...positions)
  })
  const current=neutralBreak?{...actual,title:'准备好后继续',instruction:'',minimum_ms:undefined}:actual
  return <div className="runner">
    <header className="runner-header"><Brand/><div className="runner-nav">
      {localOnly(session)&&<span className="mode-tag"><FlaskConical size={14}/> {session.environment==='development'?'开发验证':'本机演示'}</span>}
      {session.status==='in_progress'&&<button className="exit-button" onClick={()=>setPause(true)}><LogOut size={17}/>退出</button>}
    </div></header>
    {error&&<div className="notice error runner-notice" role="alert">{error} <button className="link-button" onClick={()=>setRequest(request+1)}>重新同步</button></div>}
    {session.status!=='in_progress'||!current ?
      <main className="task-stage end-stage"><div className="task-panel">
        <div className="step-symbol">{session.status==='completed'?<CircleCheck size={29}/>:<ShieldCheck size={29}/>}</div>
        <h1>{session.status==='withdrawn'?'你已结束参加':session.status==='completed'?'这一程完成了。':'会话已结束'}</h1>
        <p>{session.status==='withdrawn'&&session.withdrawal_requested?'撤回请求已记录，请按研究说明联系团队。':
          session.status==='completed'?(localOnly(session)?'演示记录已保存在当前浏览器。':'本次实验的数据已同步，感谢你参与这项研究。'):
          '实验已停止。如需协助，请联系研究团队。'}</p>
        <Link to="/" className="button primary">返回首页<ArrowRight size={18}/></Link>
        {!localOnly(session)&&session.status==='completed'&&(session.withdrawal_requested?
          <p className="notice">已记录数据撤回申请。请按研究说明联系团队。</p>:
          <button className="link-button" onClick={()=>setPause(true)}>申请撤回研究数据</button>)}
      </div></main> : transitionScreen ?
      <main className="task-stage"><div className="task-panel"><div className="step-symbol"><CircleCheck size={27}/></div>
        <div className="eyebrow"><span/> 阶段过渡</div><h1>这一阶段已完成。</h1>
        <p>准备好后，进入下一阶段。</p><button className="button primary" onClick={()=>setTransitionScreen(false)}>继续<ArrowRight size={18}/></button>
      </div></main> :
      <StepRunner key={keyFor(session)} session={session} step={current} onProgress={onProgress} exitOpen={pause}/>}
    {pause&&<div className="modal-backdrop"><section className="exit-card" role="dialog" aria-modal="true" aria-label="退出或稍后继续">
      <h2>{session.status==='completed'?'申请撤回研究数据':'退出或稍后继续'}</h2>
      {session.status==='completed'?<p>{session.definition.withdrawal}</p>:<p>在计时活动中离开会记录为中断。你可以随时结束参加。</p>}
      <div className="stack">
        <button className="button primary" onClick={()=>setPause(false)} disabled={withdrawalPending} autoFocus>{session.status==='completed'?'返回完成页':'返回当前活动'}</button>
        {session.status==='in_progress'&&<>
          <button className="button secondary" disabled={busy} onClick={()=>navigate('/')}>稍后继续</button>
          <button className="button secondary" disabled={busy||withdrawalPending} onClick={()=>void doWithdraw(false)}>结束参加</button>
        </>}
        {!localOnly(session)&&<button className="link-button" disabled={busy||withdrawalPending} onClick={()=>void doWithdraw(true)}>{session.status==='completed'?'提交撤回申请':'结束参加并提交数据撤回申请'}</button>}
        {session.definition.contact&&<p className="caption">{session.definition.contact}</p>}
      </div>
    </section></div>}
  </div>
}

function StepRunner({session,step,onProgress,exitOpen}:{
  session:Session;step:Step;onProgress:(s:Session,transition:boolean)=>Promise<void>;exitOpen:boolean
}) {
  const [phase,setPhase]=useState<Phase>('NOT_STARTED')
  const currentPhase=useRef<Phase>('NOT_STARTED')
  const draft=useRef<Draft | undefined>(undefined)
  const [draftReady,setDraftReady]=useState(false)
  const [error,setError]=useState('')
  const [pending,setPending]=useState(false)
  const [busy,setBusy]=useState(false)
  const [retryDelay,setRetryDelay]=useState(1000)
  const [clock,setClock]=useState(()=>new TimingEngine())
  const [deadline]=useState(()=>performance.now()+Math.max(0,Date.parse(session.deadline)-Date.now()))
  const control=useRef<((reason:StopReason)=>void)|null>(null)
  const pausedAtExit=useRef(false)
  const saving=useRef(false)
  const eventTail=useRef<Promise<unknown>>(Promise.resolve())
  const local=localOnly(session)
  const key=keyFor(session)
  const timed=timedKinds.includes(step.type)
  const isVideo=videoKinds.includes(step.type)
  const isReading=step.type==='reading_exposure'
  const loadsResources=isVideo||isReading
  const [activity,setActivity]=useState(false)
  const [technicalNotice,setTechnicalNotice]=useState('')
  const adapterMount=useRef<HTMLDivElement>(null)
  const list=session.definition.playlists.find(p=>p.id===step.playlist)
  const [answered,setAnswered]=useState<Result>()
  const [displayFinish,setDisplayFinish]=useState(false)

  const go=useCallback((next:Phase)=>{
    currentPhase.current=transition(currentPhase.current,next)
    setPhase(next)
  },[])
  const log=useCallback((name:string, payload:StudyEvent['payload']={})=>{
    const value=draft.current
    if(!value||saving.current) return
    const item:StudyEvent={id:crypto.randomUUID(),session_id:session.id,trial_id:value.trial,step_id:step.id,
      sequence_number:++value.sequence,event_type:name,client_timestamp:iso(),monotonic_elapsed_ms:clock.getElapsed().elapsed_ms,
      protocol_version:session.protocol_version,app_version:appVersion,schema_version:1,payload}
    if(!local) eventTail.current=eventTail.current.catch(e=>{setError(errorText(e))})
      .then(()=>enqueue({id:item.id,session:session.id,kind:'event',value:item,created:Date.now()}))
    else eventTail.current=eventTail.current.then(()=>saveLocalRecord(item))
  },[session.id,session.protocol_version,step.id,clock,local])

  async function submit(value:Result) {
    if (saving.current || !draft.current) return
    const item=draft.current
    log('trial_ended',{reason:value.reason})
    saving.current=true;setError('');setPending(true)
    const from=currentPhase.current
    if(from==='LOADING_RESOURCES')go('INTERRUPTED')
    if(currentPhase.current==='READY')go('RUNNING')
    if(['RUNNING','PAUSED','INTERRUPTED','RECOVERING'].includes(currentPhase.current))go('AWAITING_SYNC')
    try {
      await eventTail.current
      const body:TrialSubmission={...value,id:item.trial,session_id:session.id,step_id:step.id,step_index:session.index,
        protocol_version:session.protocol_version,started_at:item.started_at,ended_at:iso()}
      if (local) {
        await saveLocalRecord(body)
        await deleteDraft(key)
        const success=!['interruption','technical_error','protocol_abort'].includes(value.reason) &&
          !(value.reason==='safety_cap'&&(isReading||step.type==='video_exposure'))
        if (!success) {
          reset('刚才的活动已中断。可以从本阶段重新开始。')
          return
        }
        const status=step.type==='completion'?'completed':'in_progress'
        await onProgress({...session,index:session.index+1,status},timed)
      } else {
        await enqueue({id:item.trial,session:session.id,kind:'trial',created:Date.now(),value:body})
        await flush()
      }
    } catch(reason) { setError(errorText(reason)); setRetryDelay(value=>Math.min(value*2,32000)) }
  }
  function reset(notice:string) {
    saving.current=false;setBusy(false);setPending(false);setActivity(false);setAnswered(undefined);setDisplayFinish(false)
    draft.current=undefined;setClock(new TimingEngine());currentPhase.current='NOT_STARTED';go('INSTRUCTIONS')
    setTechnicalNotice(notice)
  }
  async function flush() {
    const next=await syncSession(session.id)
    if(!next) throw new Error('正在等待已保存的记录同步。')
    await deleteDraft(key)
    if (next.index===session.index&&next.status==='in_progress') {
      reset('刚才的活动已中断。可以从本阶段重新开始。')
    } else await onProgress(next,timed)
  }
  const submitLatest=useRef(submit)
  submitLatest.current=submit
  const flushLatest=useRef(flush)
  flushLatest.current=flush

  useEffect(()=>{
    let mounted=true
    void (async()=>{
      const stored=await getDraft(key)
      if(!mounted)return
      draft.current=stored
      if(stored&&stored.running&&timed&&!stored.result) {
        go('RECOVERING')
        log('trial_recovered',{unknown_gap:true})
        const segment=stored.segment?{...stored.segment,unknown_gap:true,end_reason:'interruption'}:undefined
        await submitLatest.current({reason:'interruption',segments:segment?[segment]:[]})
      } else if (stored?.result) {
        go('RECOVERING')
        go('INSTRUCTIONS');go('READY');go('RUNNING')
        setAnswered(stored.result);setActivity(true)
      } else go('INSTRUCTIONS')
      if(mounted)setDraftReady(true)
    })().catch(reason=>{if(mounted)setError(errorText(reason))})
    return ()=>{mounted=false}
    // The session index owns setup. A new step is mounted after each committed result.
  },[key])

  useEffect(()=>{
    if(!pending||local)return
    const sync=()=>{void flushLatest.current().catch(reason=>{setError(errorText(reason));setRetryDelay(v=>Math.min(v*2,32000))})}
    window.addEventListener('online',sync)
    const timer=setTimeout(sync,retryDelay)
    return ()=>{window.removeEventListener('online',sync);clearTimeout(timer)}
  },[pending,local,retryDelay])

  const checkpoint=useCallback(()=>{
    const item=draft.current
    if(!item||saving.current)return
    if(item.running&&!item.result) item.segment=clock.checkpoint()
    const stored={...item}
    eventTail.current=eventTail.current.catch(reason=>setError(errorText(reason))).then(()=>saveDraft(stored))
  },[clock])

  useEffect(()=>{
    if(!activity||pending)return
    const browserEvent=(event:Event)=>{
      const type = event.type==='visibilitychange'?(document.hidden?'page_hidden':'page_visible'):event.type
      log(type)
      clock.mark(undefined,!document.hidden)
      checkpoint()
    }
    document.addEventListener('visibilitychange',browserEvent)
    const events=['pagehide','pageshow','focus','blur','online','offline']
    for(const name of events) window.addEventListener(name,browserEvent)
    const timer=setInterval(checkpoint,1000)
    const syncTimer=local?undefined:setInterval(()=>{void syncSession(session.id).catch(()=>{})},10000)
    return ()=>{
      document.removeEventListener('visibilitychange',browserEvent)
      for(const name of events) window.removeEventListener(name,browserEvent)
      clearInterval(timer);clearInterval(syncTimer);checkpoint()
    }
  },[activity,pending,clock,log,checkpoint,local,session.id])

  function stopSimple(reason:StopReason) {
    if (pausedAtExit.current && reason==='voluntary_stop') return
    const segment=clock.stop(reason)
    const value:Result={reason,segments:[segment]}
    if(step.type==='time_calibration'&&reason==='voluntary_stop'&&step.questions?.length&&draft.current){
      draft.current.result=value;draft.current.running=false;checkpoint();setAnswered(value)
    } else void submit(value)
  }
  const cap=useRef(stopSimple)
  cap.current=stopSimple
  useEffect(()=>{
    if(phase!=='RUNNING'||!timed||loadsResources||answered||pending)return
    const timer=setInterval(()=>{
      if(performance.now()>=deadline||clock.getElapsed().elapsed_ms>=step.maximum_ms!)cap.current('safety_cap')
    },65)
    return ()=>clearInterval(timer)
  },[phase,timed,loadsResources,clock,step.maximum_ms,deadline,answered,pending])

  useEffect(()=>{
    if(!exitOpen||!activity||pending||answered||!timed)return
    pausedAtExit.current=true
    if(!isVideo&&currentPhase.current==='RUNNING') {
      clock.pause()
      go('PAUSED')
    }
    log('exit_dialog_open');checkpoint()
    return ()=>{
      pausedAtExit.current=false
      if(!isVideo&&currentPhase.current==='PAUSED'){clock.resume();go('RUNNING')}
    }
  },[exitOpen,activity,pending,answered,timed,isVideo,clock,go,log,checkpoint])

  useEffect(()=>{
    const mount=adapterMount.current
    if(!mount||!activity||!['interactive_activity','task_execution'].includes(step.type)||!local||step.adapter!=='development-check')return
    const adapter=developmentAdapter()
    let live=true
    void adapter.prepare({mount,step,emit:log,complete:reason=>{if(live)cap.current(reason)}}).then(()=>live?adapter.start():undefined).catch(reason=>setError(errorText(reason)))
    const visibility=()=>{void (document.hidden?adapter.pause('hidden'):adapter.resume())}
    document.addEventListener('visibilitychange',visibility)
    return ()=>{live=false;document.removeEventListener('visibilitychange',visibility);void adapter.dispose()}
  },[step,activity,local,log])

  async function start() {
    if(busy||saving.current||performance.now()>=deadline){if(!busy&&!saving.current)setError('本次会话已超过时间上限。');return}
    setBusy(true);setError('')
    try {
      const existing=draft.current
      const candidate=existing?.trial??crypto.randomUUID()
      const result=local?{trial_id:candidate,started_at:existing?.started_at??iso()}:await beginTrial(session,candidate)
      if(result.trial_id!==candidate&&!existing&&timed){
        draft.current={key,trial:result.trial_id,index:session.index,started_at:result.started_at,sequence:100000,running:true}
        await saveDraft(draft.current)
        go('RECOVERING')
        await submit({reason:'interruption'})
        return
      }
      draft.current={key,trial:result.trial_id,index:session.index,started_at:result.started_at,sequence:existing?.sequence??0,
        running:timed&&!loadsResources,responses:existing?.responses,estimation:existing?.estimation}
      if(timed&&!loadsResources) clock.start(!document.hidden)
      await saveDraft(draft.current)
      if(loadsResources)go('LOADING_RESOURCES')
      else {go('READY');go('RUNNING')}
      log('trial_started')
      if(step.type==='completion') setDisplayFinish(true)
      else setActivity(true)
    } catch(reason) {setError(errorText(reason))}
    finally{setBusy(false)}
  }
  function eventStarted(){
    if(currentPhase.current==='LOADING_RESOURCES'){go('READY');go('RUNNING')}
    if (draft.current) draft.current.running=true
    log(isReading?'reading_timing_started':'media_timing_started');checkpoint()
  }
  function saveAnswers(value:Response[]) {
    if(draft.current){ draft.current.responses=value;checkpoint() }
  }

  if(pending) return <main className="task-stage"><div className="task-panel" role="status"><div className="step-symbol"><WifiOff size={27}/></div>
    <h1>正在保存本阶段</h1><p>{error||'正在检查记录同步状态。'}</p>
    {!local&&<button className="button secondary" onClick={()=>void flush().catch(reason=>setError(errorText(reason)))}>立即重试</button>}
  </div></main>
  if(activity&&isReading)return <Reading step={step} clock={clock} deadline={deadline} paused={exitOpen}
    emit={log} onStarted={eventStarted} onFinish={value=>void submit(value)}/>
  if(activity&&isVideo&&list)return <main className="media-stage">
    <VideoFeed step={step} list={list} items={orderedMedia(list,session.id,session.assignment.playlist_order==='BA')} local={local}
      personalized={session.environment!=='formal'&&step.type==='video_exposure'&&step.personalized_feed===true}
      clock={clock} emit={log} onRunning={eventStarted} onFinish={value=>void submit(value)} deadline={deadline} control={control} paused={exitOpen}/>
  </main>
  return <main className={'task-stage'+(activity&&timed&&!answered?' neutral-stage':'')}>
    <div className="task-panel">
      {error&&<p className="notice error" role="alert">{error}</p>}
      {technicalNotice&&<p className="notice" role="status">{technicalNotice}</p>}
      {!draftReady ? <p role="status">正在准备阶段…</p> :
        displayFinish?<><div className="step-symbol"><CircleCheck size={28}/></div><h1>{step.title}</h1><p>感谢你花时间参与。</p>
          <button className="button primary" onClick={()=>void submit({reason:'completed'})}>保存并完成<ArrowRight size={18}/></button></> :
        !activity?<><div className="step-symbol"><Layers size={26}/></div><h1>{step.title}</h1>
          {step.instruction&&<p>{step.instruction}</p>}
          {step.type==='time_calibration'&&<div className="target-amount"><strong>{(step.target_ms??0)/1000}</strong> 秒</div>}
          {(step.type==='time_anchor'||step.type==='autonomous_stop')&&<div className="notice">本轮计划观看 {(step.planned_ms??0)/1000} 秒。</div>}
          <button className="button primary" disabled={busy} onClick={()=>void start()}>{busy?'正在准备…':timed?'开始体验':'继续'}<ArrowRight size={18}/></button></> :
        answered&&step.questions?.length?<Questions questions={step.questions} saved={draft.current?.responses} seed={session.id} onCheckpoint={saveAnswers}
          onDone={responses=>void submit({...answered,responses})}/>:
        step.type==='survey'?<Questions questions={step.questions??[]} saved={draft.current?.responses} seed={session.id} onCheckpoint={saveAnswers}
          onDone={responses=>void submit({reason:'completed',responses})}/> :
        step.type==='time_estimation'||step.type==='subjective_rating'?<Estimates
          activities={session.steps.filter(s=>step.measure?.includes(s.id))}
          method={step.estimation_method} order={step.estimation_order} allowMissing={step.allow_missing_estimate}
          maximum={step.max_answer_ms} subjectiveOnly={step.type==='subjective_rating'} saved={draft.current?.estimation}
          checkpoint={value=>{if(draft.current){draft.current.estimation=value;checkpoint()}}}
          onDone={estimates=>void submit({reason:'completed',estimates})}/>:
        step.type==='task_prediction'?<TimeInput title="你预计完成任务需要多久？" max={step.max_answer_ms}
          onTime={prediction_ms=>void submit({reason:'completed',prediction_ms})}/>:
        step.type==='time_calibration'?<><h1>凭感觉判断</h1><p>当你觉得指定时间已经过去，点击停止。</p>
          <button className="button primary" onClick={()=>stopSimple('voluntary_stop')}>停止</button></>:
        step.type==='interactive_activity'||step.type==='task_execution'?<div ref={adapterMount} className="stack"/>:
        <><h1>{step.title}</h1>{step.instruction&&<p>{step.instruction}</p>}
          <Rest minimum={step.minimum_ms??0} onDone={()=>void submit({reason:'completed'})}/></>}
    </div>
  </main>
}
