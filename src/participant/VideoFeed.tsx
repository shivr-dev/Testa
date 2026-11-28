import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { TimeAnchor } from '../core/anchor'
import { FeedRecommendation } from '../core/feedRecommendation'
import type { Playback, Playlist, Result, Step, StopReason, Video } from '../core/types'
import { FeedClip, type FeedMediaEvent } from './FeedClip'
import { useFeedMotion } from './useFeedMotion'
import { TimingEngine } from '../core/timing'

type Emit = (name:string, payload?: Record<string,string|number|boolean|null>)=>void
interface Visit {
  row:Playback
  visibleAt:number | null
  bufferAt:number | null
  pauseAt:number | null
  played:boolean
  finished:boolean
}
const nowIso=()=>new Date().toISOString()

export function orderedMedia(list:Playlist, session:string, reverse:boolean) {
  const media=[...list.videos]
  if (list.strategy==='balanced' && reverse) media.reverse()
  if (list.strategy==='shuffled') {
    const weight=(v:Video)=>[...session+v.id].reduce((n,c)=>Math.imul(n^c.charCodeAt(0),16777619),2166136261)>>>0
    media.sort((a,b)=>weight(a)-weight(b))
  }
  return media
}

const PREPARE_LIMIT_MS=12000

export function VideoFeed({step,list,items,local,clock,emit,onRunning,onFinish,deadline,control,paused=false,personalized=false}:{
  step:Step;list:Playlist;items:Video[];local:boolean;clock:TimingEngine;emit:Emit;onRunning:()=>void;
  onFinish:(value:Result)=>void;deadline:number;control:{current:((reason:StopReason)=>void)|null};paused?:boolean;personalized?:boolean
}) {
  const [page,setPage]=useState(0)
  const [recommendation]=useState(()=>personalized?new FeedRecommendation(items,list.repeat):null)
  const [ready,setReady]=useState(false)
  const [playing,setPlaying]=useState(false)
  const [muted,setMuted]=useState(true)
  const [problem,setProblem]=useState('')
  const [buffering,setBuffering]=useState(false)
  const [reminder,setReminder]=useState(false)
  const [attempt,setAttempt]=useState({page:0,number:0})
  const [anchor]=useState(()=>new TimeAnchor(step.type==='time_anchor'?step.anchor:undefined))
  const elements=useRef(new Map<number,HTMLVideoElement>())
  const loads=useRef(new Map<number,{started:number;metadata?:boolean;ready?:boolean;error?:number}>())
  const activePage=useRef(0)
  const start=useRef(false)
  const stopped=useRef(false)
  const entered=useRef(false)
  const switching=useRef(false)
  const dragging=useRef(false)
  const wantedPlay=useRef(false)
  const needsPlay=useRef(false)
  const isReminding=useRef(false)
  const dialog=useRef(paused)
  dialog.current=paused
  const mutedRef=useRef(true)
  const lastSample=useRef<{wall:number;media:number}|null>(null)
  const visits=useRef<Playback[]>([])
  const visit=useRef<Visit|null>(null)
  const reportedLoad=useRef(new Set<FeedMediaEvent>())
  const lastActiveLoad=useRef(0)
  const missedReminderLogged=useRef(false)
  const nextAfterAnchor=useRef<(()=>void)|null>(null)
  const finishRef=useRef<(reason:StopReason)=>void>(()=>{})
  const playRef=useRef<()=>void>(()=>{})
  const signalRef=useRef<(page:number,event:FeedMediaEvent,code?:number)=>void>(()=>{})
  const active=()=>elements.current.get(activePage.current)
  const positionOf=(value:number)=>recommendation ? recommendation.order[value] : value%items.length
  const feedPosition=(value:number)=>recommendation ? value : positionOf(value)
  const available=(direction:-1|1)=>{
    const target=activePage.current+direction
    if(recommendation)return target>=0&&target<recommendation.order.length
    return target>=0&&(target<items.length||list.repeat)&&items.length>1
  }
  const acceptsInput=!paused&&!reminder
  const motion=useFeedMotion({
    available, enabled:acceptsInput, navigate:change,
    dragStart:()=>{sample();dragging.current=true;lastSample.current=null;if(start.current)clock.mark('loading')},
    rest:()=>{dragging.current=false;restoreTiming()},
  })

  function note(type:string, payload:Record<string,string|number|boolean|null>={}) {
    const position=positionOf(activePage.current)
    emit(type,{media_id:items[position].id,position:feedPosition(activePage.current),...payload})
  }
  function sample() {
    const element=active()
    if(!element||!visit.current||!start.current||document.hidden||dialog.current||element.paused||element.seeking||
       element.readyState<3||isReminding.current||switching.current||dragging.current){
      lastSample.current=null
      return
    }
    const now=performance.now()
    const media=element.currentTime*1000
    const last=lastSample.current
    if(last&&media>last.media&&now>last.wall){
      const prior=clock.getElapsed().effective_ms
      clock.creditMedia(Math.min(now-last.wall,media-last.media))
      visit.current.row.effective_playback_ms+=clock.getElapsed().effective_ms-prior
    }
    lastSample.current={wall:now,media}
  }
  function openVisit() {
    if(visit.current)return
    const position=positionOf(activePage.current)
    const item=items[position]
    const first=visits.current.filter(v=>v.media_id===item.id).length+1
    const now=performance.now()
    visit.current={row:{
      id:crypto.randomUUID(),media_id:item.id,media_version:item.version,playlist_id:list.id,feed_position:feedPosition(activePage.current),
      visit_index:first,entered_at:nowIso(),left_at:nowIso(),start_position_ms:(active()?.currentTime??0)*1000,
      end_position_ms:0,effective_playback_ms:0,buffering_ms:0,paused_ms:0,visible_ms:0,loop_count:0,
      muted:mutedRef.current,leave_reason:'',error_code:null,
    },visibleAt:document.hidden?null:now,bufferAt:null,pauseAt:null,played:false,finished:false}
    note('video_impression')
    note('video_enter_viewport')
    if(first>1)note('video_revisit',{visit_index:first})
  }
  function closeVisit(reason:string) {
    const current=visit.current
    if(!current)return
    sample()
    const now=performance.now()
    if(current.visibleAt!==null)current.row.visible_ms+=now-current.visibleAt
    if(current.bufferAt!==null)current.row.buffering_ms+=now-current.bufferAt
    if(current.pauseAt!==null)current.row.paused_ms+=now-current.pauseAt
    current.row.end_position_ms=(active()?.currentTime??0)*1000
    current.row.left_at=nowIso()
    current.row.leave_reason=reason
    visits.current.push(current.row)
    if(recommendation&&current.played&&current.row.error_code===null&&(reason==='next'||reason==='previous')){
      const duration=items[positionOf(activePage.current)].duration_ms??(active()?.duration??0)*1000
      recommendation.record(activePage.current,current.row.effective_playback_ms,duration,current.finished,reason==='next')
    }
    note('video_leave_viewport',{reason})
    visit.current=null
    lastSample.current=null
  }
  function markPlaying() {
    if(!start.current)return
    const current=visit.current
    if(current&&current.bufferAt!==null){
      current.row.buffering_ms+=performance.now()-current.bufferAt
      current.bufferAt=null
      note('video_resume',{from:'buffering'})
    }
    if(current&&current.pauseAt!==null){
      current.row.paused_ms+=performance.now()-current.pauseAt
      current.pauseAt=null
      note('video_resume',{from:'pause'})
    }
    setBuffering(false)
    clock.mark(dragging.current?'loading':'active',!document.hidden)
  }
  function restoreTiming() {
    const element=active()
    if(!start.current||stopped.current||switching.current||isReminding.current)return
    if(!element||element.paused||dialog.current||document.hidden){clock.pause();return}
    if(element.readyState<3)clock.mark('buffering')
    else markPlaying()
  }
  function recordPause() {
    if(stopped.current||switching.current)return
    lastSample.current=null
    setPlaying(false)
    setBuffering(false)
    if(!isReminding.current)clock.pause()
    const current=visit.current
    if(!current)return
    if(current.bufferAt!==null){
      current.row.buffering_ms+=performance.now()-current.bufferAt
      current.bufferAt=null
    }
    if(current.pauseAt===null){
      current.pauseAt=performance.now()
      note('video_pause')
    }
  }
  function requestPlay() {
    const element=active()
    if(!element||stopped.current||switching.current||isReminding.current||dialog.current||document.hidden)return
    wantedPlay.current=true
    if(!element.src)return
    needsPlay.current=false
    const requestedPage=activePage.current
    note('video_play_requested')
    void element.play().catch(error=>{
      if(stopped.current||requestedPage!==activePage.current||switching.current||error?.name==='AbortError')return
      wantedPlay.current=false
      setPlaying(false)
      setBuffering(false)
      if(error?.name==='NotAllowedError')note('autoplay_blocked')
      else signalRef.current(requestedPage,'error',element.error?.code??0)
    })
  }
  playRef.current=requestPlay
  function togglePlay(){
    const element=active()
    if(!element||switching.current||isReminding.current||dialog.current||document.hidden)return
    if(element.paused)requestPlay()
    else {sample();wantedPlay.current=false;element.pause();recordPause()}
  }
  function end(reason:StopReason) {
    if(stopped.current)return
    closeVisit(reason)
    stopped.current=true
    for(const video of elements.current.values())video.pause()
    if(isReminding.current&&reason!=='anchor_stop'){
      anchor.respond(reason==='safety_cap'?'timeout':'dismissed',performance.now())
      emit(reason==='safety_cap'?'anchor_response_timeout':'anchor_dismissed')
    }
    const result=anchor.result()
    if(result&&result.trigger_ms===null&&!missedReminderLogged.current)emit('anchor_not_triggered',{reason})
    emit('feed_exit',{reason})
    onFinish({reason,playbacks:visits.current,anchor:result,segments:start.current?[clock.stop(reason)]:[]})
  }
  finishRef.current=end
  function boundary(kind:'next'|'ended',proceed:()=>void) {
    const elapsed=clock.getElapsed()[step.reference??'elapsed_ms']
    if(start.current&&step.type==='time_anchor')note('anchor_boundary_detected',{boundary:kind})
    if(start.current&&anchor.boundary(kind,elapsed,performance.now())){
      isReminding.current=true
      nextAfterAnchor.current=proceed
      sample()
      active()?.pause()
      dragging.current=false
      motion.reset()
      clock.mark('intervention')
      setReminder(true)
      emit('anchor_triggered',{boundary:kind})
      emit('anchor_displayed',{boundary:kind})
    }else proceed()
  }
  function change(direction:-1|1) {
    if(switching.current||stopped.current||isReminding.current||dialog.current||motion.busy()||!available(direction))return
    const target=activePage.current+direction
    note(direction>0?'swipe_next':'swipe_previous')
    const advance=()=>{
      closeVisit(direction>0?'next':'previous')
      switching.current=true
      active()?.pause()
      if(start.current)clock.mark('loading')
      setPlaying(false)
      setBuffering(false)
      motion.settle(direction,()=>{
        if(stopped.current)return
        note('video_changed',{to:feedPosition(target)})
        motion.reset()
        activePage.current=target
        recommendation?.prepareNext(target)
        dragging.current=false
        needsPlay.current=start.current
        wantedPlay.current=start.current&&!document.hidden
        setPage(target)
      })
    }
    if(direction>0)boundary('next',advance)
    else advance()
  }

  function announce(event:'loadstart'|'loadedmetadata'|'canplay',preloaded=false){
    if(reportedLoad.current.has(event))return
    reportedLoad.current.add(event)
    if(event==='loadstart')note('video_load_start',{preloaded})
    else if(event==='loadedmetadata')note('video_loaded_metadata',{preloaded})
    else {
      note('video_can_play',{preloaded})
      setReady(true)
      if(!start.current)emit('feed_ready')
    }
  }
  function signal(value:number,event:FeedMediaEvent,code=0){
    if(!elements.current.has(value))return
    let info=loads.current.get(value)
    if(!info){info={started:performance.now()};loads.current.set(value,info)}
    if(event==='loadedmetadata')info.metadata=true
    else if(event==='canplay')info.ready=true
    else if(event==='error')info.error=code
    const element=elements.current.get(value)
    if(stopped.current||value!==activePage.current||switching.current){
      if(event==='play'||event==='playing'){element?.pause();if(element)element.muted=true}
      return
    }
    if(event==='loadstart'||event==='loadedmetadata'||event==='canplay'){
      announce(event)
      if(event==='canplay'&&needsPlay.current&&wantedPlay.current)requestPlay()
    }else if(event==='playing'){
      if(!wantedPlay.current||dialog.current||document.hidden||isReminding.current){element?.pause();return}
      if(!start.current){
        clock.start(!document.hidden)
        start.current=true
        onRunning()
        emit('media_preload_duration',{loading_ms:Math.max(0,performance.now()-lastActiveLoad.current)})
      }
      lastSample.current=null
      if(visit.current)visit.current.played=true
      markPlaying()
      setPlaying(true)
      note('video_playing')
    }else if(event==='play')note('video_play')
    else if(event==='timeupdate')sample()
    else if(event==='pause')recordPause()
    else if(event==='waiting'||event==='stalled'){
      if(!wantedPlay.current||isReminding.current||dialog.current||document.hidden)return
      note(event==='waiting'?'video_waiting':'video_stalled')
      if(element&&!element.paused&&element.readyState<3){
        lastSample.current=null
        if(visit.current&&visit.current.bufferAt===null)visit.current.bufferAt=performance.now()
        setBuffering(true)
        if(start.current&&!dragging.current)clock.mark('buffering')
      }
    }else if(event==='ended'){
      sample()
      if(visit.current)visit.current.finished=visit.current.row.effective_playback_ms>0
      note('video_ended')
      boundary('ended',()=>{
        if(list.repeat&&element){
          if(visit.current)visit.current.row.loop_count++
          element.currentTime=0
          requestPlay()
        }else {wantedPlay.current=false;recordPause()}
      })
    }else if(event==='error'){
      if(visit.current?.row.error_code!==null&&visit.current?.row.error_code!==undefined)return
      wantedPlay.current=false
      needsPlay.current=false
      sample()
      element?.pause()
      if(visit.current)visit.current.row.error_code=code
      note('video_error',{code})
      setReady(false)
      setPlaying(false)
      setBuffering(false)
      if(start.current)clock.mark('buffering')
      setProblem(code===0?'这个视频暂时无法加载。':'这个视频播放失败。')
    }
  }
  signalRef.current=signal
  const enterRef=useRef<()=>void>(()=>{})
  enterRef.current=()=>{
    const current=active()
    if(!entered.current){
      emit('feed_enter',recommendation?{recommendation:'watch_signals_v1'}:{})
      entered.current=true
    }
    switching.current=false
    lastActiveLoad.current=performance.now()
    lastSample.current=null
    reportedLoad.current.clear()
    setReady(false)
    setProblem('')
    setPlaying(false)
    setBuffering(false)
    for(const [key,element] of elements.current){
      if(key===activePage.current){element.muted=mutedRef.current;if(element.currentTime!==0)element.currentTime=0}
      else {element.pause();element.muted=true}
    }
    openVisit()
    const loaded=loads.current.get(activePage.current)
    if(loaded)announce('loadstart',Boolean(loaded.ready))
    if(loaded?.metadata||current&&current.readyState>=1)announce('loadedmetadata',true)
    if(loaded?.error!==undefined)signal(activePage.current,'error',loaded.error)
    else if(current&&current.readyState>=3){
      announce('canplay',true)
      if(needsPlay.current&&wantedPlay.current)requestPlay()
    }
    if(start.current&&(!wantedPlay.current||dialog.current||document.hidden))clock.pause()
  }
  useLayoutEffect(()=>{enterRef.current()},[page,attempt])
  const register=useCallback((value:number,element:HTMLVideoElement|null)=>{
    if(element)elements.current.set(value,element)
    else {elements.current.delete(value);loads.current.delete(value)}
  },[])
  useEffect(()=>{
    control.current=reason=>finishRef.current(reason)
    return ()=>{control.current=null}
  },[control])
  useEffect(()=>{
    const timer=setInterval(()=>{
      if(stopped.current)return
      const timing=clock.getElapsed()
      const ref=timing[step.reference??'elapsed_ms']
      if(performance.now()>=deadline||start.current&&timing.elapsed_ms>=step.maximum_ms!){finishRef.current('safety_cap');return}
      if(!start.current)return
      if(step.type==='video_exposure'&&ref>=step.fixed_ms!){finishRef.current('fixed_exposure');return}
      const event=anchor.tick(ref)
      if(event){if(event==='anchor_not_triggered')missedReminderLogged.current=true;emit(event)}
    },75)
    return ()=>clearInterval(timer)
  },[clock,step,anchor,deadline,emit])
  useEffect(()=>{
    if(problem||ready&&!buffering)return
    const timer=setTimeout(()=>{if(!switching.current)signalRef.current(page,'error',0)},PREPARE_LIMIT_MS)
    return ()=>clearTimeout(timer)
  },[page,attempt,ready,problem,buffering])
  useEffect(()=>{
    const visibility=()=>{
      const current=visit.current
      const now=performance.now()
      if(current&&document.hidden&&current.visibleAt!==null){current.row.visible_ms+=now-current.visibleAt;current.visibleAt=null}
      if(current&&!document.hidden&&current.visibleAt===null)current.visibleAt=now
      lastSample.current=null
      if(document.hidden){
        wantedPlay.current=false
        needsPlay.current=false
        elements.current.get(activePage.current)?.pause()
        if(start.current&&!isReminding.current)clock.pause()
      }
      clock.mark(undefined,!document.hidden)
    }
    document.addEventListener('visibilitychange',visibility)
    return ()=>document.removeEventListener('visibilitychange',visibility)
  },[clock])
  useEffect(()=>{
    if(paused){
      lastSample.current=null
      elements.current.get(activePage.current)?.pause()
      if(start.current&&!isReminding.current)clock.pause()
    }else if(wantedPlay.current&&start.current&&!isReminding.current&&!switching.current){
      playRef.current()
    }
  },[clock,paused])

  function retry(){
    closeVisit('retry')
    switching.current=true
    if(start.current)clock.mark('loading')
    wantedPlay.current=start.current
    needsPlay.current=start.current
    setAttempt({page,number:attempt.number+1})
  }
  const prev=available(-1)
  const next=available(1)
  const visible=[...(prev?[page-1]:[]),page,...(next?[page+1]:[])]
  return <section className="feed-shell" aria-label="短视频信息流">
    <div ref={motion.viewport} className="feed-frame" tabIndex={0}
      onKeyDown={event=>{
        if(event.target!==event.currentTarget)return
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();change(event.key==='ArrowDown'?1:-1)}
        if(event.key===' '||event.key==='Enter'){event.preventDefault();togglePlay()}
      }}
      onPointerDown={motion.onPointerDown} onPointerMove={motion.onPointerMove} onPointerUp={motion.onPointerUp}
      onPointerCancel={motion.cancel} onLostPointerCapture={motion.cancel}
      onWheel={event=>{if(motion.shouldWheel(event.deltaY))change(event.deltaY>0?1:-1)}}
      onClick={event=>{if(!motion.clearTap()&&!(event.target as HTMLElement).closest('button')&&ready&&!problem)togglePlay()}}>
      <div className="feed-track" ref={motion.track} onTransitionEnd={motion.onTransitionEnd}>
        {visible.map(value=><FeedClip key={value+':'+(value===attempt.page?attempt.number:0)} page={value}
          relative={value-page} item={items[positionOf(value)]} local={local} register={register} signal={signal}/>)}
      </div>
      {!problem&&!ready&&<div className="feed-centered" role="status">正在准备视频…</div>}
      {!problem&&ready&&!playing&&!reminder&&<button className="feed-play" aria-label={start.current?'继续播放':'播放视频'} onClick={togglePlay}>
        <Play size={29} fill="currentColor"/></button>}
      {!problem&&buffering&&playing&&!reminder&&<div className="feed-buffering" role="status">正在缓冲…</div>}
      {problem&&<div className="feed-centered stack"><p role="alert">{problem}</p>
        <button className="button secondary" onClick={retry}>重试视频</button>
        {next&&<button className="button secondary" onClick={()=>change(1)}>跳到下一条</button>}
        <button className="button secondary" onClick={()=>end('technical_error')}>记录故障并离开</button></div>}
    </div>
    <div className="feed-tools">
      <button aria-label="上一条视频" className="feed-tool" disabled={!prev||reminder||paused} onClick={()=>change(-1)}><ArrowUp size={20}/></button>
      <button aria-label="下一条视频" className="feed-tool" disabled={!next||reminder||paused} onClick={()=>change(1)}><ArrowDown size={20}/></button>
      <button aria-label={playing?'暂停视频':'继续播放'} className="feed-tool" disabled={!ready||reminder||paused} onClick={togglePlay}>
        {playing?<Pause size={19}/>:<Play size={19}/>}</button>
      <button aria-label={muted?'开启声音':'静音'} className="feed-tool" disabled={reminder||paused} onClick={()=>{
        const nextMuted=!mutedRef.current
        mutedRef.current=nextMuted
        const element=active()
        if(element)element.muted=nextMuted
        if(visit.current)visit.current.row.muted=nextMuted
        setMuted(nextMuted)
        note(nextMuted?'audio_muted':'audio_unmuted')
      }}>{muted?<VolumeX size={20}/>:<Volume2 size={20}/>}</button>
    </div>
    {step.type!=='video_exposure'&&<button className="button feed-stop" disabled={!start.current||reminder||paused} onClick={()=>end('voluntary_stop')}>结束本轮体验</button>}
    {reminder&&<div className="anchor-overlay"><div className="anchor-card" role="dialog" aria-modal="true" aria-label="TimeAnchor 提示">
      <div className="eyebrow"><span/> TimeAnchor</div><h2>{step.anchor?.copy}</h2>
      <div className="anchor-buttons"><button autoFocus className="button secondary" onClick={()=>{
        anchor.respond('stop',performance.now());emit('anchor_stop');end('anchor_stop')
      }}>结束本轮体验</button>
      <button className="button secondary" onClick={()=>{
        anchor.respond('continue',performance.now());emit('anchor_continue');isReminding.current=false;setReminder(false)
        const resume=nextAfterAnchor.current
        nextAfterAnchor.current=null
        resume?.()
        if(!switching.current)requestPlay()
      }}>继续观看</button></div>
    </div></div>}
  </section>
}
