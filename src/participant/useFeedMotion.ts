import { useEffect, useRef } from 'react'
import type { PointerEvent, TransitionEvent } from 'react'

type Direction = -1 | 1
const SNAP_MS=260

export function useFeedMotion({available, enabled, navigate, dragStart, rest}:{
  available:(direction:Direction)=>boolean; enabled:boolean; navigate:(direction:Direction)=>void;
  dragStart:()=>void; rest:()=>void
}) {
  const viewport=useRef<HTMLDivElement>(null)
  const track=useRef<HTMLDivElement>(null)
  const gesture=useRef<{id:number;x:number;y:number;t:number;dragging:boolean}|null>(null)
  const snap=useRef<(()=>void)|null>(null)
  const timer=useRef<number|undefined>(undefined)
  const skipTap=useRef(false)
  const nextWheel=useRef(0)
  const latest=useRef({available,enabled,navigate,dragStart,rest})
  latest.current={available,enabled,navigate,dragStart,rest}
  const offset=(value:number)=>track.current?.style.setProperty('--feed-offset',value+'px')

  function finish() {
    if(!snap.current)return
    const complete=snap.current
    snap.current=null
    clearTimeout(timer.current)
    complete()
  }
  function reset(){
    if(track.current)track.current.style.transition='none'
    offset(0)
  }
  function settle(direction:Direction|0, complete:()=>void) {
    const stage=viewport.current
    if(!stage||!track.current||snap.current)return
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      reset()
      complete()
      return
    }
    snap.current=complete
    track.current.getBoundingClientRect()
    track.current.style.transition='transform '+SNAP_MS+'ms cubic-bezier(.22, .75, .25, 1)'
    offset(-direction*stage.clientHeight)
    timer.current=window.setTimeout(finish,SNAP_MS+40)
  }
  function cancel(){
    if(gesture.current?.dragging){
      skipTap.current=true
      gesture.current=null
      settle(0,()=>{reset();latest.current.rest()})
    }else gesture.current=null
  }
  useEffect(()=>()=>{
    clearTimeout(timer.current)
    snap.current=null
  },[])
  function onPointerDown(event:PointerEvent<HTMLDivElement>){
    if(!latest.current.enabled||snap.current||!event.isPrimary||event.button!==0||
       (event.target as HTMLElement).closest('button'))return
    skipTap.current=false
    gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY,t:performance.now(),dragging:false}
  }
  function onPointerMove(event:PointerEvent<HTMLDivElement>){
    const drag=gesture.current
    if(!drag||drag.id!==event.pointerId||!latest.current.enabled)return
    const dy=event.clientY-drag.y
    if(!drag.dragging){
      if(Math.abs(dy)<8)return
      if(Math.abs(dy)<Math.abs(event.clientX-drag.x)){gesture.current=null;skipTap.current=true;return}
      drag.dragging=true
      event.currentTarget.setPointerCapture(event.pointerId)
      skipTap.current=true
      reset()
      latest.current.dragStart()
    }
    const allowed=latest.current.available(dy<0?1:-1)
    const height=event.currentTarget.clientHeight
    const resistance=allowed?dy:dy*.24
    offset(Math.max(-height,Math.min(height,resistance)))
  }
  function onPointerUp(event:PointerEvent<HTMLDivElement>){
    const drag=gesture.current
    if(!drag||drag.id!==event.pointerId)return
    gesture.current=null
    if(!drag.dragging)return
    const dy=event.clientY-drag.y
    const direction=dy<0?1:-1
    const distance=Math.abs(dy)
    const fast=distance>=24&&distance/Math.max(1,performance.now()-drag.t)>.48
    if(latest.current.enabled&&latest.current.available(direction)&&(distance>=Math.max(36,event.currentTarget.clientHeight*.16)||fast)){
      latest.current.navigate(direction)
    }else settle(0,()=>{reset();latest.current.rest()})
  }
  function onTransitionEnd(event:TransitionEvent<HTMLDivElement>){
    if(event.target===event.currentTarget&&event.propertyName==='transform')finish()
  }
  return {viewport,track,reset,settle,cancel,onPointerDown,onPointerMove,onPointerUp,onTransitionEnd,
    busy:()=>Boolean(snap.current),clearTap:()=>{const result=skipTap.current;skipTap.current=false;return result},
    shouldWheel:(delta:number)=>{
      const now=performance.now()
      if(!latest.current.enabled||now<nextWheel.current||Math.abs(delta)<28||snap.current)return false
      nextWheel.current=now+400
      return true
    }}
}
