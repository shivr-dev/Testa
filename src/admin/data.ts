import { backend, rpc } from '../services/backend'
import type { Playlist, Protocol, Question, ReadingArticle, Step, Video } from '../core/types'

export interface Study { id:string; slug:string; name:string; description:string; environment:'pilot'|'formal' }
export interface Participant { id:string; participant_code:string; grade_band:string|null; status:string; created_at:string }
export interface StudySession { id:string; participant_id:string; protocol_id:string; status:string; current_index:number; started_at:string; ended_at:string|null; app_version?:string; last_checkpoint_at?:string|null }
export interface Trial { id:string; session_id:string; step_id:string; step_index:number; experiment_type:string; status:string; quality_status:string; completion_reason:string|null; reference_duration_ms:number|null; started_at:string; ended_at?:string|null; configuration_snapshot?:Partial<Step> }
export interface Entry { [key:string]: unknown }
export interface SurveyVersion { id:string; name:string; version:number; status:string; questions:Question[] }
const chunk = <T,>(items:T[],size:number) => Array.from({length:Math.ceil(items.length/size)},(_,index)=>items.slice(index*size,(index+1)*size))
export async function studies() {
  const {data,error} = await backend().from('studies').select('id,slug,name,description,environment').order('name')
  if(error)throw error
  return data as Study[]
}
export async function rows<T>(table:string,columns:string,opts:{
  equals?:Record<string,string>; ids?:{column:string;values:string[]}; order?:string; ascending?:boolean; page?:number; limit?:number
}={}) {
  const size=opts.limit??50
  const start=(opts.page??0)*size
  let query=backend().from(table).select(columns)
  for(const [key,value] of Object.entries(opts.equals??{})) query=query.eq(key,value)
  if(opts.ids) {
    if(!opts.ids.values.length)return []
    query=query.in(opts.ids.column,opts.ids.values)
  }
  const {data,error}=await query.order(opts.order??'id',{ascending:opts.ascending??false}).range(start,start+size-1)
  if(error)throw error
  return data as unknown as T[]
}
export async function readingArticles(study:string) {
  return allRows<ReadingArticle>('reading_articles','id,title,content,language,source,license,version,content_hash,length_count,length_method,review_status',
    {equals:{study_id:study},order:'created_at'})
}
export async function count(table:string,columns:string, filters:Record<string,string>) {
  let query=backend().from(table).select(columns,{count:'exact',head:true})
  for(const [key,value] of Object.entries(filters))query=query.eq(key,value)
  const {count,error}=await query
  if(error)throw error
  return count??0
}
export async function allRows<T>(table:string,columns:string,opts:{
  equals?:Record<string,string>; ids?:{column:string;values:string[]}; order?:string; ascending?:boolean
}={}) {
  const groups=opts.ids?chunk(opts.ids.values,70):[undefined]
  const result:T[]=[]
  for (const group of groups) {
    for(let page=0; ;page++){
      const batch=await rows<T>(table,columns,{...opts,ids:opts.ids&&group?{...opts.ids,values:group}:undefined,page,limit:500})
      result.push(...batch)
      if(batch.length<500)break
    }
  }
  return result
}
export const participantFields='id,study_id,participant_code,grade_band,environment,status,created_at,withdrawn_at'
export const protocols=(study:string)=>allRows<Protocol>('protocols','*',{equals:{study_id:study},order:'version'})
export const media=(study:string)=>allRows<Video>('media_items','*',{equals:{study_id:study},order:'created_at'})
export const surveys=(study:string)=>allRows<SurveyVersion>('survey_versions','*',{equals:{study_id:study},order:'created_at'})
export async function playlists(study:string) {
  const [lists,videos]=await Promise.all([
    allRows<Omit<Playlist,'videos'>>('playlists','id,name,version,repeat,strategy',{equals:{study_id:study},order:'created_at'}),
    media(study),
  ])
  const entries=await allRows<{playlist_id:string;media_id:string;position:number}>('playlist_items','*',
    {ids:{column:'playlist_id',values:lists.map(l=>l.id)},order:'position',ascending:true})
  return lists.map(list=>({...list,videos:entries.filter(row=>row.playlist_id===list.id).flatMap(row=>{
    const value=videos.find(video=>video.id===row.media_id)
    return value?[value]:[]
  })}))
}
export const sessionResultTables=['timing_segments','video_playbacks','survey_responses','quality_flags','calibration_results',
  'estimation_results','prediction_results','intervention_results','reading_results'] as const
type SessionResultTable=typeof sessionResultTables[number]

export async function inspect(id:string) {
  const trials=await allRows<Trial>('trials','*',{equals:{session_id:id},order:'started_at',ascending:true})
  const ids={column:'trial_id',values:trials.map(t=>t.id)}
  const entries=await Promise.all(sessionResultTables.map(async table=>[table,await allRows<Entry>(table,'*',{ids,order:
    table==='timing_segments'?'segment_index':table==='video_playbacks'?'entered_at':table==='survey_responses'?'question_id':
    table==='quality_flags'?'id':table==='estimation_results'?'exposure_trial_id':table==='reading_results'?'article_position':'trial_id',ascending:true})] as const))
  return {trials,result:Object.fromEntries(entries) as Record<SessionResultTable,Entry[]>}
}
export async function issueInvite(study:Study,guardian:string,hours:number) {
  const code=await rpc<string>('tg_invite',{study:study.id,guardian,hours})
  const link=new URL(import.meta.env.BASE_URL,window.location.origin)
  link.hash='/join?study='+encodeURIComponent(study.slug)
  return {code,link:link.href}
}
