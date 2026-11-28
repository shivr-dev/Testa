import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Video } from '../core/types'
import { mediaSource } from '../services/backend'

export type FeedMediaEvent = 'loadstart' | 'loadedmetadata' | 'canplay' | 'play' | 'playing' | 'timeupdate' |
  'pause' | 'waiting' | 'stalled' | 'ended' | 'error'

export function FeedClip({page, relative, item, local, register, signal}:{
  page:number; relative:number; item:Video; local:boolean
  register:(page:number, element:HTMLVideoElement|null)=>void
  signal:(page:number, event:FeedMediaEvent, code?:number)=>void
}) {
  const element=useRef<HTMLVideoElement|null>(null)
  const latest=useRef(signal)
  latest.current=signal
  const [source,setSource]=useState('')
  const setElement=useCallback((node:HTMLVideoElement|null)=>{
    element.current=node
    register(page,node)
  },[register,page])

  useEffect(()=>{
    let active=true
    const video=element.current
    void mediaSource(item,local,'participant').then(url=>{
      if(active)setSource(url)
    },()=>{
      if(active)latest.current(page,'error',0)
    })
    return ()=>{
      active=false
      if(video){
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
    }
  },[item,local,page])

  const pass=(event:FeedMediaEvent)=>latest.current(page,event)
  return <div className="feed-slide" style={{'--feed-slide':relative} as CSSProperties}
    data-feed-slide={relative} aria-hidden={relative!==0||undefined}>
    <video ref={setElement} src={source||undefined} playsInline muted preload="auto" tabIndex={-1}
      aria-label={item.title} disablePictureInPicture disableRemotePlayback
      onLoadStart={()=>{if(source)pass('loadstart')}} onLoadedMetadata={()=>pass('loadedmetadata')}
      onCanPlay={()=>pass('canplay')} onPlay={()=>pass('play')} onPlaying={()=>pass('playing')}
      onTimeUpdate={()=>pass('timeupdate')} onPause={()=>pass('pause')} onWaiting={()=>pass('waiting')}
      onStalled={()=>pass('stalled')} onEnded={()=>pass('ended')}
      onError={()=>{if(source)latest.current(page,'error',element.current?.error?.code??0)}}/>
    <div className="feed-gradient"/>
    <div className="feed-meta"><strong>{item.title}</strong>{item.attribution&&<small>{item.attribution}</small>}</div>
  </div>
}
