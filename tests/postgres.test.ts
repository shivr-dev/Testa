import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error Fixture is shared with the Node browser harness.
import { as, database, fixedBrowserTime, formalId, mediaId, otherResearcher, pairedDefinition, pilotDefinition, publish, researcher, studyId } from './postgres-fixture.mjs'
import type { PGlite } from '@electric-sql/pglite'
import type { Session } from '../src/core/types'

let db:PGlite
let protocol:string
let first:{identity:string;session:Session}
let second:{identity:string;session:Session}
const eligible = async () => {
  const identity=crypto.randomUUID()
  await db.query('insert into auth.users values($1)',[identity])
  const [{code}]=await as(db,researcher,false,"select public.tg_invite($1,'confirmed',48) code",[studyId])
  return {identity,code}
}
const join = async (identity:string,code:string) => {
  const [{session}]=await as(db,identity,true,'select public.tg_join($1,$2,$3,$4,null,$5) session',
    ['timegap-pilot',code,protocol,'pilot-1','1.0.0'])
  return {identity,session:session as Session}
}
const roundedSegment=(ms:number)=>({
  id:crypto.randomUUID(),local_time_origin:1680000000000,monotonic_start:20,monotonic_end:20+ms,elapsed_ms:ms,
  foreground_ms:ms,active_ms:ms,effective_ms:ms-20,buffering_ms:0,paused_ms:0,hidden_ms:0,loading_ms:0,intervention_ms:0,
  unknown_gap:false,end_reason:'fixed_exposure',
})
let trialId:string
let estimateId:string

beforeAll(async()=>{
  db=await database()
  protocol=await publish(db)
  const people=await Promise.all([eligible(),eligible()])
  ;[first,second]=await Promise.all(people.map(person=>join(person.identity,person.code)))
})
afterAll(async()=>{await db?.close()})

describe('Postgres migration, access, consistency and derived data',()=>{
  it('separates permissions and permits only a private hosted stimulus for the current participant',async()=>{
    const [{info}]=await as(db,null,false,"select public.tg_study_info('timegap-pilot') info")
    expect(info).toMatchObject({protocol_id:protocol})
    expect(await as(db,first.identity,true,'select id from public.participants')).toEqual([])
    expect(await as(db,otherResearcher,false,'select id from public.sessions')).toEqual([])
    expect(await as(db,researcher,false,'select id from public.sessions')).toHaveLength(2)
    const reviewer=crypto.randomUUID()
    await db.query('insert into auth.users values($1)',[reviewer])
    await db.query("insert into public.researcher_roles values($1,$2,'reviewer')",[studyId,reviewer])
    expect(await as(db,reviewer,false,'select id from public.protocols')).toHaveLength(1)
    expect(await as(db,reviewer,false,'select id from public.sessions')).toEqual([])
    await expect(as(db,reviewer,false,"select public.tg_record_export($1,'{}')",[studyId])).rejects.toThrow(/researcher_required/)
    await expect(as(db,null,false,'select id from public.sessions')).rejects.toThrow(/permission denied/)
    await expect(as(db,first.identity,true,"update public.assignments set main_group='G3'")).rejects.toThrow(/permission denied/)
    await expect(as(db,first.identity,true,"select public.tg_record_export($1,'{}')",[studyId])).rejects.toThrow(/researcher_required/)
    await expect(as(db,first.identity,true,'select public.tg_begin($1,$2,$3,0)',[second.session.id,crypto.randomUUID(),'video'])).rejects.toThrow(/session_forbidden/)
    await expect(as(db,first.identity,true,'select public.tg_begin($1,$2,$3,1)',[first.session.id,crypto.randomUUID(),'estimate'])).rejects.toThrow(/wrong_step/)
    expect(await as(db,first.identity,true,'select name from storage.objects')).toHaveLength(1)
    expect(await as(db,otherResearcher,false,'select name from storage.objects')).toEqual([])
  })
  it('balances 3 groups and AB/BA across overlapping requests, keeps stable assignment and rejects reused invites',async()=>{
    const candidates=await Promise.all(Array.from({length:10},()=>eligible()))
    const people=await Promise.all(candidates.map(person=>join(person.identity,person.code)))
    const groupData=await db.query<{main_group:string;n:number}>('select main_group,count(*)::int n from public.assignments where protocol_id=$1 group by main_group',[protocol])
    expect(groupData.rows.map(r=>r.n).sort()).toEqual([4,4,4])
    const orderData=await db.query<{n:number}>('select count(*)::int n from public.assignments where protocol_id=$1 group by activity_order',[protocol])
    expect(orderData.rows.map(r=>r.n).sort()).toEqual([6,6])
    const repeated=await join(candidates[0].identity,candidates[0].code)
    expect(repeated.session).toEqual(people[0].session)
    const unused=await eligible()
    await expect(join(unused.identity,candidates[0].code)).rejects.toThrow(/invalid_or_used_invite/)
  })
  it('rejects a half-configured formal protocol and keeps started sessions on their version',async()=>{
    await expect(publish(db,pilotDefinition,formalId)).rejects.toThrow(/formal_gate/)
    const newVersion=await publish(db)
    expect(newVersion).not.toBe(protocol)
    const [{sessions}]=await as(db,first.identity,true,'select public.tg_my_sessions() sessions')
    expect(sessions).toEqual([first.session])
    expect(await as(db,null,false,"select public.tg_study_info('timegap-pilot')->>'protocol_id' id")).toEqual([{id:newVersion}])
  })
  it('commits verified exposure and idempotent events before allowing a subsequent estimate',async()=>{
    trialId=crypto.randomUUID()
    const [{begin}]=await as(db,first.identity,true,"select public.tg_begin($1,$2,'video',0) begin",[first.session.id,trialId])
    expect(begin.trial_id).toBe(trialId)
    const same=await as(db,first.identity,true,"select public.tg_begin($1,$2,'video',0) begin",[first.session.id,crypto.randomUUID()])
    expect(same[0].begin.trial_id).toBe(trialId)
    const event={
      id:crypto.randomUUID(),session_id:first.session.id,trial_id:trialId,step_id:'video',sequence_number:1,event_type:'video_playing',
      client_timestamp:new Date().toISOString(),monotonic_elapsed_ms:10,protocol_version:1,app_version:'1.0.0',schema_version:1,payload:{},
    }
    await as(db,first.identity,true,'select public.tg_events($1,$2)',[first.session.id,[event]])
    await as(db,first.identity,true,'select public.tg_events($1,$2)',[first.session.id,[event]])
    const [{n}]=await as(db,researcher,false,'select count(*)::int n from public.events where trial_id=$1',[trialId])
    expect(n).toBe(1)
    const body={id:trialId,session_id:first.session.id,step_id:'video',step_index:0,protocol_version:1,reason:'fixed_exposure',ended_at:new Date().toISOString(),
      segments:[roundedSegment(fixedBrowserTime-1)]}
    await expect(as(db,first.identity,true,'select public.tg_submit($1)',[body])).rejects.toThrow(/incomplete_exposure/)
    const timestamp=new Date().toISOString()
    const final={...body,segments:[roundedSegment(1000)],playbacks:[{
      id:crypto.randomUUID(),media_id:mediaId,media_version:1,playlist_id:pilotDefinition.playlists[0].id,feed_position:0,visit_index:1,
      entered_at:timestamp,left_at:timestamp,start_position_ms:0,end_position_ms:1000,effective_playback_ms:980,buffering_ms:0,paused_ms:0,visible_ms:1000,
      loop_count:0,muted:true,leave_reason:'fixed_exposure',error_code:null,
    }]}
    const [{session}]=await as(db,first.identity,true,'select public.tg_submit($1) session',[final])
    expect(session.index).toBe(1)
    const [{session:again}]=await as(db,first.identity,true,'select public.tg_submit($1) session',[final])
    expect(again.index).toBe(1)
    await as(db,first.identity,true,'select public.tg_events($1,$2)',[first.session.id,[event]])
    await expect(as(db,first.identity,true,'select public.tg_events($1,$2)',[first.session.id,
      [{...event,id:crypto.randomUUID(),sequence_number:2}]])).rejects.toThrow(/event_trial_closed/)
    expect(await as(db,researcher,false,'select id from public.video_playbacks where trial_id=$1',[trialId])).toHaveLength(1)
    expect(await as(db,first.identity,true,'select name from storage.objects')).toEqual([])
    estimateId=crypto.randomUUID()
    await as(db,first.identity,true,"select public.tg_begin($1,$2,'estimate',1)",[first.session.id,estimateId])
    const [{session:estimated}]=await as(db,first.identity,true,'select public.tg_submit($1) session',[{
      id:estimateId,session_id:first.session.id,step_id:'estimate',step_index:1,protocol_version:1,reason:'completed',ended_at:timestamp,
      estimates:[{step_id:'video',estimated_ms:750,passage:2,interest:4,reference_ms:7}],
    }])
    expect(estimated.index).toBe(2)
    expect(await as(db,researcher,false,'select estimation_ratio, signed_estimation_error_ms, passage, interest from public.estimation_results where trial_id=$1',[estimateId]))
      .toEqual([{estimation_ratio:.75,signed_estimation_error_ms:-250,passage:2,interest:4}])
  })
  it('records interruption, consent withdrawal, and authorized export audit',async()=>{
    const id=crypto.randomUUID()
    await as(db,second.identity,true,"select public.tg_begin($1,$2,'video',0)",[second.session.id,id])
    const [{session}]=await as(db,second.identity,true,'select public.tg_submit($1) session',[{
      id,session_id:second.session.id,protocol_version:1,step_id:'video',step_index:0,reason:'interruption',
      ended_at:new Date().toISOString(),segments:[{...roundedSegment(200),unknown_gap:true}],
    }])
    expect(session.index).toBe(0)
    expect(await as(db,researcher,false,'select rule_id from public.quality_flags where trial_id=$1 order by rule_id',[id])).toEqual([
      { rule_id:'trial_interrupted' },{ rule_id:'unknown_gap' },
    ])
    const [{session:withdrawn}]=await as(db,second.identity,true,'select public.tg_withdraw($1,true) session',[second.session.id])
    expect(withdrawn).toMatchObject({status:'withdrawn',withdrawal_requested:true})
    const [{exported}]=await as(db,researcher,false,"select public.tg_record_export($1,'{}') exported",[studyId])
    expect(await as(db,researcher,false,"select action from public.audit_logs where entity=$1",[exported])).toEqual([{action:'data_export'}])
  })
})


it('locks approved reading and records a verifiable video/reading interval pair',async()=>{
  const paired=await pairedDefinition(db)
  const article=paired.steps[1].reading_articles[0]
  const blocked=structuredClone(paired)
  blocked.steps.splice(1,0,{id:'priming',type:'task_prediction',title:'计时提问',instruction:'',enabled:true})
  for(const group of blocked.groups)group.sequence.splice(1,0,'priming')
  await expect(publish(db,blocked)).rejects.toThrow(/only_neutral_transition_between_exposures/)
  const changed=structuredClone(paired)
  changed.steps[1].reading_articles[0].content+='未经批准的变更'
  await expect(publish(db,changed)).rejects.toThrow(/reading_material_unapproved_or_changed/)
  const current=await publish(db,paired)
  const {identity,code}=await eligible()
  const [{session}]=await as(db,identity,true,'select public.tg_join($1,$2,$3,$4,null,$5) session',
    ['timegap-pilot',code,current,'pilot-1','1.0.0'])
  const start=(step:string,index:number,id:string)=>as(db,identity,true,'select public.tg_begin($1,$2,$3,$4)',[session.id,id,step,index])
  const submit=(id:string,step_id:string,step_index:number,extra:Record<string,unknown>)=>as(db,identity,true,'select public.tg_submit($1)',[{
    id,session_id:session.id,step_id,step_index,protocol_version:session.protocol_version,ended_at:new Date().toISOString(),...extra,
  }])
  const video=crypto.randomUUID(),reading=crypto.randomUUID(),answer=crypto.randomUUID()
  await expect(start('estimate',2,answer)).rejects.toThrow(/wrong_step/)
  await start('video',0,video)
  await submit(video,'video',0,{reason:'fixed_exposure',segments:[roundedSegment(1000)]})
  await expect(start('estimate',2,answer)).rejects.toThrow(/wrong_step/)
  await start('reading',1,reading)
  const readingBody={reason:'fixed_exposure',segments:[roundedSegment(1000)],reading:[{
    article_id:article.id,article_version:article.version,maximum_scroll_depth:1,reached_article_end:true,scroll_count:1,
  }]}
  await expect(submit(reading,'reading',1,{...readingBody,reading:[]})).rejects.toThrow(/missing_reading_exposure/)
  await submit(reading,'reading',1,readingBody)
  await start('estimate',2,answer)
  const estimate={step_id:'video',estimated_min_ms:800,estimated_max_ms:1200,response_duration_ms:9}
  const second={step_id:'reading',missing_reason:'unsure',response_duration_ms:11}
  await expect(submit(answer,'estimate',2,{reason:'completed',estimates:[second,estimate]})).rejects.toThrow(/wrong_estimation_order/)
  await expect(submit(answer,'estimate',2,{reason:'completed',estimates:[{...estimate,estimated_max_ms:700},second]}))
    .rejects.toThrow(/invalid_estimation_range/)
  await submit(answer,'estimate',2,{reason:'completed',estimates:[estimate,second]})
  expect(await as(db,researcher,false,`select estimated_min_ms,estimated_max_ms,estimated_midpoint_ms,estimate_range_width_ms,
    estimation_ratio,missing_reason,actual_within_estimated_range from public.estimation_results where trial_id=$1 order by estimation_question_order`,[answer]))
    .toEqual([
      {estimated_min_ms:800,estimated_max_ms:1200,estimated_midpoint_ms:1000,estimate_range_width_ms:400,
       estimation_ratio:1,missing_reason:null,actual_within_estimated_range:true},
      {estimated_min_ms:null,estimated_max_ms:null,estimated_midpoint_ms:null,estimate_range_width_ms:null,
       estimation_ratio:null,missing_reason:'unsure',actual_within_estimated_range:null},
    ])
  expect(await as(db,identity,true,'select article_id from public.reading_results')).toEqual([])
  expect(await as(db,researcher,false,'select article_id,scroll_count from public.reading_results where trial_id=$1',[reading]))
    .toEqual([{article_id:article.id,scroll_count:1}])
})
