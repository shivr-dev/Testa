import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { TimeAnchor } from '../core/anchor'
import type { Playback, Playlist, Result, Step, StopReason, Video } from '../core/types'
import { mediaSource } from '../services/backend'
import { TimingEngine } from '../core/timing'

type Emit = (name:string, payload?: Record<string,string|number|boolean|null>)=>void
interface Visit {
  row:Playback
  visibleAt:number | null
  bufferAt:number | null
  pauseAt:number | null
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

export function VideoFeed({ step, list, items, local, clock, emit, onRunning, onFinish, deadline, control }:{
  step:Step;list:Playlist;items:Video[];local:boolean;clock:TimingEngine;emit:Emit;onRunning:()=>void;
  onFinish:(value:Result)=>void;deadline:number;control:{current:((reason:StopReason)=>void)|null}
}) {
  const [position,setPosition]=useState(0)
  const [source,setSource]=useState('')
  const [ready,setReady]=useState(false)
  const [playing,setPlaying]=useState(false)
  const [muted,setMuted]=useState(true)
  const [problem,setProblem]=useState('')
  const [resumeRequired,setResumeRequired]=useState(false)
  const [reminder,setReminder]=useState(false)
  const [attempt,setAttempt]=useState(0)
  const video=useRef<HTMLVideoElement>(null)
  const start=useRef(false)
  const stopped=useRef(false)
  const entered=useRef(false)
  const switching=useRef(false)
  const isReminding=useRef(false)
  const missedReminderLogged=useRef(false)
  const startTouch=useRef<number|null>(null)
  const lastSample=useRef<{wall:number;media:number}|null>(null)
  const visits=useRef<Playback[]>([])
  const visit=useRef<Visit|null>(null)
  const loadClock=useRef(performance.now())
  const loadDuration=useRef(0)
  const [anchor]=useState(()=>new TimeAnchor(step.type==='time_anchor'?step.anchor:undefined))
  const nextAfterAnchor=useRef<(()=>void)|null>(null)
  const finishRef=useRef<(reason:StopReason)=>void>(()=>{})
  const current=items[position]
  function note(type:string,payload: Record<string,string|number|boolean|null>={}) {
    emit(type,{media_id:current.id,position,...payload})
  }
  function sample() {
    const element=video.current
    if (!element || !visit.current || !start.current || document.hidden || element.paused || element.seeking ||
        element.readyState<3 || isReminding.current || switching.current) { lastSample.current=null; return }
    const now=performance.now()
    const media=element.currentTime*1000
    if (lastSample.current) {
      const wall=now-lastSample.current.wall
      const delta=media-lastSample.current.media
      if (delta>0 && wall>0) {
        const credit=Math.min(wall,delta)
        const prior=clock.getElapsed().effective_ms
        clock.creditMedia(credit)
        visit.current.row.effective_playback_ms+=clock.getElapsed().effective_ms-prior
      }
    }
    lastSample.current={wall:now,media}
  }
  function closeVisit(reason:string) {
    const v=visit.current
    if (!v) return
    sample()
    const now=performance.now()
    if(v.visibleAt!==null) v.row.visible_ms+=now-v.visibleAt
    if(v.bufferAt!==null) v.row.buffering_ms+=now-v.bufferAt
    if(v.pauseAt!==null) v.row.paused_ms+=now-v.pauseAt
    v.row.end_position_ms=(video.current?.currentTime??0)*1000
    v.row.left_at=nowIso()
    v.row.leave_reason=reason
    visits.current.push(v.row)
    note('video_leave_viewport',{reason})
    visit.current=null
    lastSample.current=null
  }
  function end(reason:StopReason) {
    if(stopped.current) return
    closeVisit(reason)
    stopped.current=true
    video.current?.pause()
    if(isReminding.current&&reason!=='anchor_stop') {
      anchor.respond(reason==='safety_cap'?'timeout':'dismissed',performance.now())
      emit(reason==='safety_cap'?'anchor_response_timeout':'anchor_dismissed')
    }
    const a=anchor.result()
    if (a&&a.trigger_ms===null&&!missedReminderLogged.current) emit('anchor_not_triggered',{reason})
    emit('feed_exit',{reason})
    const segment=start.current?clock.stop(reason):undefined
    onFinish({ reason, playbacks:visits.current, anchor:a, segments:segment ? [segment] : [] })
  }
  finishRef.current=end
  useEffect(()=>{
    control.current=(reason)=>finishRef.current(reason)
    return ()=>{ control.current=null }
  },[control])
  useEffect(()=>{
    let active=true
    const element=video.current
    if(!entered.current){ emit('feed_enter');entered.current=true }
    loadClock.current=performance.now()
    void mediaSource(current,local).then(url=>{if(active) { setSource(url);switching.current=false }},()=>{
      if(active){ setProblem('这个视频暂时无法加载。');note('video_error',{code:0});switching.current=false }
    })
    return ()=>{
      active=false
      element?.pause()
      if(element){ element.removeAttribute('src');element.load() }
    }
    // Each item has a new video element and a separate visit.
  },[current,local,attempt])
  useEffect(()=>{
    const interval=setInterval(()=>{
      if(stopped.current) return
      const timing=clock.getElapsed()
      const ref=timing[step.reference??'elapsed_ms']
      if(performance.now()>=deadline) { finishRef.current('safety_cap');return }
      if(!start.current) return
      if(timing.elapsed_ms>=step.maximum_ms!) { finishRef.current('safety_cap');return }
      if(step.type==='video_exposure'&&ref>=step.fixed_ms!) { finishRef.current('fixed_exposure');return }
      const event=anchor.tick(ref)
      if(event){if(event==='anchor_not_triggered')missedReminderLogged.current=true;emit(event)}
    },75)
    return ()=>clearInterval(interval)
  },[clock,step,anchor,deadline,emit])
  useEffect(()=>{
    const visibility=()=>{
      const v=visit.current
      if(v){
        if(document.hidden&&v.visibleAt!==null){v.row.visible_ms+=performance.now()-v.visibleAt;v.visibleAt=null}
        if(!document.hidden&&v.visibleAt===null)v.visibleAt=performance.now()
      }
      lastSample.current=null
      if(document.hidden) {
        video.current?.pause()
        if(start.current) setResumeRequired(true)
      }
      clock.mark(undefined,!document.hidden)
    }
    document.addEventListener('visibilitychange',visibility)
    return ()=>document.removeEventListener('visibilitychange',visibility)
  },[clock])
  function openVisit() {
    if(visit.current) return
    const revisit=visits.current.filter(v=>v.media_id===current.id).length
    visit.current={row:{id:crypto.randomUUID(),media_id:current.id,media_version:current.version,playlist_id:list.id,feed_position:position,
      visit_index:revisit+1,entered_at:nowIso(),left_at:nowIso(),start_position_ms:(video.current?.currentTime??0)*1000,
      end_position_ms:0,effective_playback_ms:0,buffering_ms:0,paused_ms:0,visible_ms:0,loop_count:0,muted,leave_reason:'',error_code:null},
      visibleAt:document.hidden?null:performance.now(),bufferAt:null,pauseAt:null}
    note('video_impression');note('video_enter_viewport')
    if(revisit) note('video_revisit',{visit_index:revisit+1})
  }
  function requestPlay() {
    if(!video.current || stopped.current || isReminding.current || document.hidden) return
    setResumeRequired(false)
    note('video_play_requested')
    void video.current.play().catch(e=>{
      if(stopped.current || e?.name==='AbortError') return
      setResumeRequired(true);note('autoplay_blocked')
    })
  }
  function onPlaying() {
    if(switching.current || stopped.current || document.hidden || isReminding.current) { video.current?.pause();return }
    openVisit()
    if(!start.current){
      clock.start(!document.hidden)
      start.current=true
      onRunning()
      emit('media_preload_duration',{loading_ms:loadDuration.current})
    }
    const v=visit.current
    if(v) {
      if(v.bufferAt!==null){v.row.buffering_ms+=performance.now()-v.bufferAt;v.bufferAt=null;note('video_resume',{from:'buffering'})}
      if(v.pauseAt!==null){v.row.paused_ms+=performance.now()-v.pauseAt;v.pauseAt=null;note('video_resume',{from:'pause'})}
    }
    lastSample.current=null
    clock.mark('active',!document.hidden);setPlaying(true);note('video_playing')
  }
  function waitMedia(type:string) {
    if(stopped.current || switching.current || isReminding.current) return
    if(visit.current && visit.current.bufferAt===null) visit.current.bufferAt=performance.now()
    lastSample.current=null;setPlaying(false);clock.mark('buffering');note(type)
  }
  function boundary(kind:'next'|'ended', continueAction:()=>void) {
    const elapsed=clock.getElapsed()[step.reference??'elapsed_ms']
    if(start.current&&step.type==='time_anchor') note('anchor_boundary_detected',{boundary:kind})
    if (start.current && anchor.boundary(kind,elapsed,performance.now())) {
      isReminding.current=true;nextAfterAnchor.current=continueAction
      video.current?.pause();clock.mark('intervention');setReminder(true)
      emit('anchor_triggered',{boundary:kind});emit('anchor_displayed',{boundary:kind})
    } else continueAction()
  }
  function change(delta:number) {
    if(switching.current||stopped.current||isReminding.current||!start.current) return
    const raw=position+delta
    if(raw<0 || (raw>=items.length&&!list.repeat)) return
    const target=raw%items.length
    if (target===position) {
      if(delta>0&&list.repeat) boundary('next',()=>{
        if(visit.current) visit.current.row.loop_count++
        if(video.current) video.current.currentTime=0
        requestPlay()
      })
      return
    }
    const advance=()=>{
      closeVisit(delta>0?'next':'previous');switching.current=true
      video.current?.pause();clock.mark('loading')
      setSource('');setReady(false);setProblem('');setResumeRequired(false);setPlaying(false);setPosition(target)
      note('video_changed',{to:target})
    }
    note(delta>0?'swipe_next':'swipe_previous')
    if(delta>0) boundary('next',advance)
    else advance()
  }
  function naturalEnd() {
    if(stopped.current || switching.current) return
    sample()
    note('video_ended')
    boundary('ended',()=>{
      if(list.repeat){
        if(visit.current) visit.current.row.loop_count++
        if(video.current) video.current.currentTime=0
        requestPlay()
      } else { clock.pause();setPlaying(false);setResumeRequired(true) }
    })
  }
  return <section className="feed-shell" aria-label="短视频信息流">
    <div className="feed-frame" tabIndex={0} onKeyDown={e=>{
      if(e.target!==e.currentTarget) return
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();change(e.key==='ArrowDown'?1:-1)}
    }} onTouchStart={e=>{startTouch.current=e.changedTouches[0].clientY}} onTouchEnd={e=>{
      if(startTouch.current===null) return
      const dy=e.changedTouches[0].clientY-startTouch.current;startTouch.current=null
      if(Math.abs(dy)>45) { e.preventDefault();change(dy<0?1:-1) }
    }} onWheel={e=>{if(Math.abs(e.deltaY)>36)change(e.deltaY>0?1:-1)}}>
      <video key={position+':'+attempt} ref={video} src={source||undefined} playsInline muted={muted} preload="auto"
        aria-label={current.title} disablePictureInPicture disableRemotePlayback controls={false}
        onClick={()=>{ if(playing) { sample();video.current?.pause() } else if(ready) requestPlay() }}
        onLoadStart={()=>{if(source)note('video_load_start')}}
        onLoadedMetadata={()=>note('video_loaded_metadata')}
        onCanPlay={()=>{
          if(!ready) {openVisit();setReady(true);note('video_can_play');loadDuration.current=performance.now()-loadClock.current
            if(!start.current) emit('feed_ready')
            else if(!resumeRequired) requestPlay()
          }
        }}
        onPlay={()=>note('video_play')}
        onPlaying={onPlaying}
        onTimeUpdate={sample}
        onPause={()=>{
          if(stopped.current||switching.current)return
          lastSample.current=null;setPlaying(false)
          if(!isReminding.current) clock.pause()
          if(visit.current&&visit.current.pauseAt===null) visit.current.pauseAt=performance.now()
          note('video_pause')
        }}
        onWaiting={()=>waitMedia('video_waiting')}
        onStalled={()=>waitMedia('video_stalled')}
        onEnded={naturalEnd}
        onError={()=>{
          if(!source||stopped.current||switching.current)return
          openVisit()
          const code=video.current?.error?.code??0
          if(visit.current) visit.current.row.error_code=code
          note('video_error',{code});setPlaying(false);clock.mark('buffering');setProblem('这个视频播放失败。')
        }}/>
      <div className="feed-gradient"/>
      <div className="feed-meta"><strong>{current.title}</strong>{current.attribution&&<small>{current.attribution}</small>}</div>
      {!problem&&!ready&&<div className="feed-centered" role="status">正在准备视频…</div>}
      {!problem&&ready&&!playing&&!reminder&&<button className="feed-play" aria-label={start.current?'继续播放':'播放视频'} onClick={requestPlay}><Play size={29} fill="currentColor"/></button>}
      {problem&&<div className="feed-centered stack"><p role="alert">{problem}</p>
        <button className="button secondary" onClick={()=>{closeVisit('retry');setReady(false);setProblem('');setSource('');setAttempt(attempt+1)}}>重试视频</button>
        <button className="button secondary" onClick={()=>end('technical_error')}>记录故障并离开</button></div>}
    </div>
    <div className="feed-tools">
      <button aria-label="上一条视频" className="feed-tool" disabled={!start.current||position===0||reminder} onClick={()=>change(-1)}><ArrowUp size={20}/></button>
      <button aria-label="下一条视频" className="feed-tool" disabled={!start.current||reminder||(!list.repeat&&position===items.length-1)} onClick={()=>change(1)}><ArrowDown size={20}/></button>
      <button aria-label={playing?'暂停视频':'继续播放'} className="feed-tool" disabled={!ready||reminder} onClick={()=>playing?video.current?.pause():requestPlay()}>{playing?<Pause size={19}/>:<Play size={19}/>}</button>
      <button aria-label={muted?'开启声音':'静音'} className="feed-tool" disabled={reminder} onClick={()=>{
        if(video.current) video.current.muted=!muted
        if(visit.current)visit.current.row.muted=!muted
        setMuted(!muted);note(muted?'audio_unmuted':'audio_muted')
      }}>{muted?<VolumeX size={20}/>:<Volume2 size={20}/>}</button>
    </div>
    {step.type!=='video_exposure'&&<button className="button feed-stop" disabled={!start.current||reminder} onClick={()=>end('voluntary_stop')}>结束本轮体验</button>}
    {reminder&&<div className="anchor-overlay"><div className="anchor-card" role="dialog" aria-modal="true" aria-label="TimeAnchor 提示">
      <div className="eyebrow"><span/> TimeAnchor</div><h2>{step.anchor?.copy}</h2>
      <div className="anchor-buttons"><button autoFocus className="button secondary" onClick={()=>{anchor.respond('stop',performance.now());emit('anchor_stop');end('anchor_stop')}}>结束本轮体验</button>
        <button className="button secondary" onClick={()=>{anchor.respond('continue',performance.now());emit('anchor_continue');isReminding.current=false;setReminder(false)
          const resume=nextAfterAnchor.current;nextAfterAnchor.current=null;resume?.();if(!switching.current)requestPlay()
        }}>继续观看</button></div>
    </div></div>}
  </section>
}
