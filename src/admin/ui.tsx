import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Database, RefreshCw } from 'lucide-react'
import { errorText } from '../services/backend'
import type { Entry } from './data'

export function useLoad<T>(get:()=>Promise<T>, dependency:string) {
  const [entry,setEntry]=useState<{data?:T;error:string;loading:boolean}>({error:'',loading:true})
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let alive=true
    setEntry({error:'',loading:true})
    void get().then(data=>{if(alive)setEntry({data,error:'',loading:false})},
      reason=>{if(alive)setEntry({error:errorText(reason),loading:false})})
    return ()=>{alive=false}
    // The dependency represents the study, route and active filters.
  },[dependency,version])
  return {...entry,refresh:()=>refresh(v=>v+1)}
}
export function Empty({title='还没有记录',children}: {title?:string;children?:ReactNode}) {
  return <div className="empty-state"><div className="dash-icon"><Database size={22}/></div><strong>{title}</strong>{children&&<p>{children}</p>}</div>
}
export function Loading({what}:{what:{loading:boolean;error:string;refresh:()=>void}}) {
  return what.loading?<p className="notice" role="status">正在读取研究数据…</p>:
    what.error?<div className="notice error" role="alert">{what.error} <button className="link-button" onClick={what.refresh}><RefreshCw size={14}/>重试</button></div>:null
}
export function Pager({page,setPage,more}: {page:number;setPage:(p:number)=>void;more:boolean}) {
  return <div className="pager"><button className="button secondary small" disabled={page<1} onClick={()=>setPage(page-1)}><ArrowLeft size={15}/>上一页</button>
    <span>第 {page+1} 页</span><button className="button secondary small" disabled={!more} onClick={()=>setPage(page+1)}>下一页<ArrowRight size={15}/></button></div>
}
export function Stamp({value}:{value:string|null|undefined}) {
  return <span className={'stamp stamp-'+(value??'none')}>{statusLabels[value??'']??value??'—'}</span>
}
export const statusLabels:Record<string,string>={draft:'草稿',approved:'已批准',active:'正式开放',archived:'已归档',pilot:'预试验',
  formal:'正式研究',published:'已发布',pending_review:'待审核',rejected:'未通过',disabled:'已停用',in_progress:'进行中',completed:'已完成',
  withdrawn:'已退出',expired:'已结束',invalid:'无效',excluded:'已排除',needs_review:'待复核',flagged:'有标记',valid:'有效',unreviewed:'未复核',
  ordinary:'普通',anchor:'TimeAnchor',running:'进行中',interrupted:'已中断'}
export function date(value:unknown) {
  if(typeof value!=='string')return '—'
  const parsed=new Date(value)
  return Number.isNaN(parsed.getTime())?value:new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(parsed)
}
export function RawTable({data,fields,renderCell}: {data:Entry[];fields?:[string,string][];renderCell?:(key:string,row:Entry)=>ReactNode}) {
  if(!data.length)return <Empty/>
  const columns=fields??Object.keys(data[0]).map(key=>[key,key] as [string,string])
  return <div className="table-scroll"><table><thead><tr>{columns.map(([key,label])=><th key={key}>{label}</th>)}</tr></thead>
    <tbody>{data.map((row,i)=><tr key={String(row.id??i)+'-'+i}>{columns.map(([key])=><td key={key}>{renderCell?.(key,row)??format(row[key],key)}</td>)}</tr>)}</tbody></table></div>
}
function format(value:unknown,key:string) {
  if(value===null||value===undefined)return '—'
  if(typeof value==='object')return <code className="payload">{JSON.stringify(value)}</code>
  if(key.endsWith('_at'))return date(value)
  if(typeof value==='number')return Number(value.toFixed(3)).toLocaleString()
  return String(value)
}
