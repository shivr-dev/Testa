import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Film, Upload } from 'lucide-react'
import type { Video } from '../core/types'
import { backend, errorText, mediaSource, rpc } from '../services/backend'
import { media, playlists, type Study } from './data'
import { importClip } from './importClip'
import { Empty, Loading, Stamp, useLoad } from './ui'

export function Media({study}:{study:Study}) {
  const collection=useLoad(()=>media(study.id),study.id)
  const [provider,setProvider]=useState<Video['provider']|'import'>('hosted')
  const [search,setSearch]=useState('')
  const [filter,setFilter]=useState('')
  const [preview,setPreview]=useState<{item:Video;source:string;played:boolean}>()
  const [age,setAge]=useState(false)
  const [busy,setBusy]=useState(false)
  const [msg,setMsg]=useState('')
  const controller=useRef<AbortController|null>(null)
  useEffect(()=>()=>controller.current?.abort(),[study.id])
  async function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const fields=new FormData(form)
    const payload:Record<string,unknown>=Object.fromEntries(['title','url','source','attribution','license','evidence','category']
      .map(key=>[key,String(fields.get(key)??'').trim()]))
    const remote=provider==='import'
    payload.provider=remote?'hosted':provider
    const request=new AbortController()
    controller.current=request
    setBusy(true);setMsg('')
    try {
      if(provider==='hosted'||remote) {
        const file=remote?await importClip(study.id,String(fields.get('source')),fields.has('authorized'),request.signal,setMsg):fields.get('file')
        if(!(file instanceof File)||!file.size||file.size>52428800||!['video/mp4','video/webm'].includes(file.type))
          throw new Error('请选择 50 MiB 以内的 MP4 或 WebM 视频。')
        if(remote)setMsg('正在验证视频并保存到素材库…')
        const metadata=await inspectFile(file)
        request.signal.throwIfAborted()
        const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
        const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
        const path=study.id+'/'+crypto.randomUUID()+(file.type==='video/mp4'?'.mp4':'.webm')
        const upload=await backend().storage.from('timegap-media').upload(path,file,{contentType:file.type,upsert:false})
        if(upload.error)throw upload.error
        Object.assign(payload,{path,sha256:hash,mime_type:file.type,bytes:file.size,...metadata,url:null})
      } else if(!String(payload.url).startsWith('https://')) throw new Error('请填写 HTTPS 地址。')
      await rpc('tg_create_media',{study:study.id,data:payload})
      form.reset();collection.refresh();setMsg('已添加为待审核素材。')
    } catch(reason){if(!request.signal.aborted)setMsg(errorText(reason))}
    finally{if(controller.current===request){controller.current=null;setBusy(false)}}
  }
  async function show(item:Video) {
    setMsg('');setAge(false)
    try {setPreview({item,source:await mediaSource(item,false,'researcher'),played:false})}
    catch(reason){setMsg(errorText(reason))}
  }
  async function review(verdict:string) {
    if(!preview)return
    try {
      await rpc('tg_review_media',{media:preview.item.id,verdict,age_ok:age,playback_ok:preview.played})
      setPreview(undefined);collection.refresh();setMsg('审核已保存。')
    }catch(reason){setMsg(errorText(reason))}
  }
  const filtered=collection.data?.filter(v=>(!filter||v.review_status===filter)&&[v.title,v.category,v.attribution].some(s=>s?.toLowerCase().includes(search.toLowerCase())))
  return <div className="stack">
    {msg&&<p className="notice" role="status">{msg}</p>}
    <div className="editor-grid">
      <div className="dash-card admin-form"><h2>视频资源</h2>
        <div className="form-grid"><label>搜索素材<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <label>审核状态<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">全部</option><option value="pending_review">待审核</option><option value="approved">已批准</option><option value="rejected">未通过</option><option value="disabled">已停用</option></select></label></div>
        <Loading what={collection}/>
        {filtered&&!filtered.length&&<Empty title="未找到视频">添加授权素材后，可预览和审核。</Empty>}
        {filtered?.map(v=><div className="asset-row" key={v.id}><Film size={20}/><span><strong>{v.title}</strong>
          <small>{v.provider} · {v.category||'未分类'} · v{v.version}</small></span><Stamp value={v.review_status}/>
          <button className="button secondary small" disabled={v.provider==='official_embed'} onClick={()=>void show(v)}>预览与审核</button></div>)}
      </div>
      <form className="dash-card admin-form" onSubmit={create}><h2>添加研究素材</h2>
        <label>来源类型<select value={provider} disabled={busy} onChange={e=>setProvider(e.target.value as Video['provider']|'import')}>
          <option value="hosted">上传授权视频</option><option value="import">从抖音、TikTok 或 B 站导入</option>
          <option value="direct">HTTPS 直链（仅 Pilot）</option><option value="official_embed">官方嵌入来源登记</option></select></label>
        {provider==='hosted'?<label>文件<input type="file" name="file" accept="video/mp4,video/webm" required/></label>:
         provider==='import'?<p className="caption">填写浏览器中的完整视频作品链接。每条视频最多 50 MiB，导入后进入审核。</p>:
         <label>播放地址<input name="url" type="url" required placeholder="https://"/></label>}
        <div className="form-grid"><label>标题<input name="title" required maxLength={150}/></label>
        <label>类别<input name="category" required={provider==='import'}/></label>
        <label>{provider==='import'?'作品链接':'来源页面'}<input name="source" type="url" required={provider==='import'}/></label>
        <label>署名<input name="attribution"/></label><label>许可类型<input name="license" required/></label>
        <label>授权依据<input name="evidence" required/></label></div>
        {provider==='import'&&<label className="checkbox"><input type="checkbox" name="authorized" required/>我已取得导入与研究使用授权</label>}
        <button className="button primary small" disabled={busy}><Upload size={16}/>{busy?'正在添加…':'添加素材'}</button>
      </form>
    </div>
    {preview&&<div className="modal-backdrop"><div className="exit-card" role="dialog" aria-modal="true" aria-label="视频审核">
      <h2>{preview.item.title}</h2><video className="admin-video" src={preview.source} controls playsInline onPlaying={()=>setPreview({...preview,played:true})}/>
      <p className="caption">{preview.item.attribution} · {preview.item.license} · {preview.item.evidence}</p>
      <label className="checkbox"><input type="checkbox" checked={age} onChange={e=>setAge(e.target.checked)}/>已核查适龄性及授权记录</label>
      <div className="hero-actions"><button className="button primary small" disabled={!age||!preview.played} onClick={()=>void review('approved')}>批准</button>
        <button className="button secondary small" onClick={()=>void review('rejected')}>驳回</button><button className="button secondary small" onClick={()=>void review('disabled')}>停用</button>
        <button className="button secondary small" onClick={()=>setPreview(undefined)}>关闭</button></div>
    </div></div>}
  </div>
}
function inspectFile(file:File) {
  return new Promise<{duration_ms:number;width:number;height:number}>((resolve,reject)=>{
    const video=document.createElement('video')
    const url=URL.createObjectURL(file)
    const release=()=>{clearTimeout(timer);video.removeAttribute('src');URL.revokeObjectURL(url)}
    const timer=setTimeout(()=>{release();reject(new Error('读取视频信息超时。'))},12000)
    video.onloadedmetadata=()=>{
      const duration_ms=Math.round(video.duration*1000)
      if(!Number.isFinite(duration_ms)||duration_ms<=0||!video.videoWidth){release();reject(new Error('无法识别文件时长或分辨率。'));return}
      resolve({duration_ms,width:video.videoWidth,height:video.videoHeight});release()
    }
    video.onerror=()=>{release();reject(new Error('浏览器无法解码此文件。'))}
    video.preload='metadata';video.src=url
  })
}

export function Playlists({study}:{study:Study}) {
  const data=useLoad(async()=>{const [lists,videos]=await Promise.all([playlists(study.id),media(study.id)]);return {lists,videos}},study.id)
  const [chosen,setChosen]=useState<string[]>([])
  const [msg,setMsg]=useState('')
  const [busy,setBusy]=useState(false)
  async function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const fields=new FormData(form)
    setBusy(true)
    try {
      await rpc('tg_create_playlist',{study:study.id,label:fields.get('label'),items:chosen,repeat_media:fields.has('repeat'),order_strategy:fields.get('order')})
      form.reset();setChosen([]);data.refresh();setMsg('视频集合已保存。')
    }catch(reason){setMsg(errorText(reason))}
    finally{setBusy(false)}
  }
  return <div className="editor-grid">
    <section className="dash-card admin-form"><h2>可用集合</h2><Loading what={data}/>
      {data.data&&!data.data.lists.length&&<Empty title="还没有视频集合">选择审核通过的视频建立集合。</Empty>}
      {data.data?.lists.map(list=><details className="list-block" key={list.id}><summary>{list.name} · {list.videos.length} 条</summary>
        <p>已知总时长 {(list.videos.reduce((sum,v)=>sum+(v.duration_ms??0),0)/1000).toFixed(1)} 秒 · {list.videos.filter(v=>!v.duration_ms).length} 条时长未知</p>
        <p>类别：{[...new Set(list.videos.map(v=>v.category||'未分类'))].join('、')}</p>
        <ol>{list.videos.map(v=><li key={v.id}>{v.title} <Stamp value={v.review_status}/></li>)}</ol></details>)}
    </section>
    <form className="dash-card admin-form" onSubmit={create}><h2>建立视频集合</h2>
      <label>集合名称<input name="label" required maxLength={150}/></label>
      <label>顺序规则<select name="order"><option value="fixed">固定顺序</option><option value="balanced">按分配顺序平衡</option><option value="shuffled">按会话确定随机序列</option></select></label>
      <label className="checkbox"><input name="repeat" type="checkbox"/>允许重复播放</label>
      <div className="stack">{data.data?.videos.filter(v=>v.review_status==='approved').map(v=><label key={v.id} className="checkbox">
        <input type="checkbox" checked={chosen.includes(v.id)} onChange={e=>setChosen(e.target.checked?[...chosen,v.id]:chosen.filter(id=>id!==v.id))}/>
        {chosen.includes(v.id)?`${chosen.indexOf(v.id)+1}. `:''}{v.title}</label>)}</div>
      {msg&&<p className="notice" role="status">{msg}</p>}
      <button className="button primary small" disabled={busy||!chosen.length}>保存集合</button>
    </form>
  </div>
}
