import { useEffect, useRef, useState } from 'react'
import type { ReadingVisit, Result, Step, StudyEvent } from '../core/types'
import type { TimingEngine } from '../core/timing'

export function Reading({ step, clock, deadline, onStarted, onFinish, emit, paused }: {
  step: Step; clock: TimingEngine; deadline: number; onStarted: () => void; onFinish: (value: Result) => void
  emit: (event: string, data?: StudyEvent['payload']) => void; paused: boolean
}) {
  const articles=step.reading_articles??[]
  const [index,setIndex]=useState(0)
  const [ready,setReady]=useState(false)
  const [reached,setReached]=useState(false)
  const area=useRef<HTMLDivElement>(null)
  const visits=useRef<ReadingVisit[]>([])
  const stopped=useRef(false)
  const lastScroll=useRef(-Infinity)
  const article=articles[index]
  const callbacks=useRef({onStarted,onFinish,emit})
  callbacks.current={onStarted,onFinish,emit}

  useEffect(()=>{
    let alive=true
    let frame=0
    callbacks.current.emit('reading_prepare')
    const start=()=>{
      if(!alive)return
      if(!articles.length||performance.now()>=deadline){
        const reason=articles.length?'safety_cap':'technical_error'
        callbacks.current.onFinish({reason})
        return
      }
      frame=requestAnimationFrame(()=>{
        if(!alive)return
        clock.start(!document.hidden)
        setReady(true)
        callbacks.current.emit('reading_started')
        callbacks.current.onStarted()
      })
    }
    void (document.fonts?.ready??Promise.resolve()).then(start,start)
    const timeout=window.setTimeout(()=>{
      if(!alive||clock.getElapsed().elapsed_ms>0)return
      stopped.current=true
      cancelAnimationFrame(frame)
      callbacks.current.onFinish({reason:'technical_error'})
    },8000)
    return ()=>{alive=false;cancelAnimationFrame(frame);clearTimeout(timeout)}
  },[articles.length,clock,deadline])

  useEffect(()=>{
    if(!ready||!article)return
    const panel=area.current
    if(panel)panel.scrollTop=0
    const visit={article_id:article.id,article_version:article.version,maximum_scroll_depth:0,reached_article_end:false,scroll_count:0}
    visits.current[index]=visit
    setReached(false)
    lastScroll.current=-Infinity
    callbacks.current.emit('article_displayed',{article_id:article.id,article_version:article.version})
    const inspect=()=>{
      if(!panel)return
      const range=Math.max(0,panel.scrollHeight-panel.clientHeight)
      const depth=range===0?1:Math.min(1,Math.max(0,panel.scrollTop/range))
      visit.maximum_scroll_depth=Math.max(visit.maximum_scroll_depth,depth)
      if(depth>=0.995&&!visit.reached_article_end){
        visit.reached_article_end=true
        setReached(true)
        callbacks.current.emit('article_end_reached',{article_id:article.id})
      }
    }
    const scroll=()=>{
      inspect()
      if(performance.now()-lastScroll.current>=250){
        lastScroll.current=performance.now()
        visit.scroll_count++
        callbacks.current.emit('reading_scroll',{article_id:article.id,maximum_scroll_depth:visit.maximum_scroll_depth})
      }
    }
    const frame=requestAnimationFrame(inspect)
    panel?.addEventListener('scroll',scroll,{passive:true})
    return ()=>{cancelAnimationFrame(frame);panel?.removeEventListener('scroll',scroll)}
  },[article,index,ready])

  function finish(reason: Result['reason']) {
    if(stopped.current)return
    stopped.current=true
    callbacks.current.emit(reason==='safety_cap'?'reading_interrupted':'reading_completed',{reason})
    callbacks.current.emit('reading_exit',{reason})
    callbacks.current.onFinish({reason,segments:[clock.stop(reason)],reading:visits.current})
  }
  const finishRef=useRef(finish)
  finishRef.current=finish
  useEffect(()=>{
    if(!ready)return
    const timer=setInterval(()=>{
      const timing=clock.getElapsed()
      if(performance.now()>=deadline||timing.elapsed_ms>=step.maximum_ms!)finishRef.current('safety_cap')
      else if(!paused&&!document.hidden&&step.fixed_ms!==undefined&&timing[step.reference??'active_ms']>=step.fixed_ms)finishRef.current('fixed_exposure')
    },60)
    return ()=>clearInterval(timer)
  },[clock,deadline,paused,ready,step.fixed_ms,step.maximum_ms,step.reference])

  const action=step.reading_policy==='finish'&&index===articles.length-1?'完成阅读':
    step.reading_policy==='next'&&index<articles.length-1||step.reading_policy==='finish'&&index<articles.length-1?'阅读下一篇':
      step.reading_policy==='reread'?'重读这篇文章':''
  return <main className="reading-stage">
    {!ready&&<p role="status">正在准备阅读内容…</p>}
    <div ref={area} className="reading-scroll" aria-label="文章正文" tabIndex={ready?0:-1} style={ready?undefined:{visibility:'hidden'}}>
      {article&&<article className="reading-copy"><h1>{article.title}</h1>
        {article.content.split(/\r?\n\s*\r?\n/).map((paragraph,i)=><p key={i}>{paragraph}</p>)}
        {reached&&action&&<button type="button" className="button secondary" disabled={paused} onClick={()=>{
          if(action==='完成阅读')finish('completed')
          else if(action==='重读这篇文章')area.current?.scrollTo(0,0)
          else {callbacks.current.emit('article_changed',{article_id:articles[index+1].id});setIndex(index+1)}
        }}>{action}</button>}
      </article>}
    </div>
  </main>
}
