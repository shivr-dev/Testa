// Local-only transport for exercising the production UI against the actual SQL migrations.
// Auth and Storage HTTP contracts are represented by fixtures. The app never bundles this file.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { as, database, pairedDefinition, publish, researcher, studyId } from './postgres-fixture.mjs'

const db=await database()
const testMedia=await readFile(new URL('../public/media/clouds.mp4',import.meta.url))
await publish(db,await pairedDefinition(db))
const users=new Map()
const appOrigin='http://127.0.0.1:4173'
const fakePublishable='sb_publishable_local-browser-fixture-only'
const invite=async()=> (await as(db,researcher,false,"select public.tg_invite($1,'confirmed',48) value",[studyId]))[0].value
const procedures={
 tg_study_info:['slug_input'],tg_join:['slug_input','invite','expected_protocol','consent_version_input','grade','app'],
 tg_my_sessions:[],tg_begin:['session_input','trial_input','step_input','position_input'],tg_events:['session_input','items'],
 tg_submit:['body'],tg_withdraw:['session_input','request_data'],tg_record_export:['study','filters'],
}
const tables={
  studies:['id','slug','name','description','environment'],
  protocols:['id','study_id','version','name','status','definition','configuration_hash','created_at','created_by','approved_at','approved_by'],
  participants:['id','study_id','participant_code','grade_band','environment','status','created_at','withdrawn_at'],
  sessions:['id','study_id','participant_id','protocol_id','session_number','app_version','status','current_index','deadline','started_at','ended_at','last_checkpoint_at'],
  assignments:['id','participant_id','protocol_id','main_group','activity_order','intervention_order','playlist_order','algorithm_version','assigned_at'],
  trials:['id','session_id','step_id','step_index','experiment_type','status','completion_reason','started_at','ended_at','client_ended_at','quality_status','reference_duration_ms','configuration_snapshot'],
  events:['id','session_id','trial_id','step_id','sequence_number','event_type','client_timestamp','monotonic_elapsed_ms','server_received_at','protocol_version','app_version','schema_version','payload'],
  calibration_results:['trial_id','target_duration_ms','actual_stop_duration_ms','signed_error_ms','signed_relative_error','absolute_relative_error'],
  estimation_results:['trial_id','exposure_trial_id','estimated_duration_ms','estimated_min_ms','estimated_max_ms','estimated_midpoint_ms','estimate_range_width_ms','reference_actual_duration_ms','actual_duration_reference','actual_within_estimated_range','estimation_method_version','estimation_question_order','estimation_response_duration_ms','raw_input','missing_reason','estimation_ratio','signed_estimation_error_ms','signed_relative_estimation_error','absolute_relative_estimation_error','passage','interest','engagement','expected'],
  reading_results:['trial_id','article_id','article_version','article_position','maximum_scroll_depth','reached_article_end','scroll_count'],
  prediction_results:['trial_id','execution_trial_id','predicted_duration_ms','actual_completion_duration_ms','planning_gap_ms','planning_relative_error'],
  intervention_results:['trial_id','condition','planned_duration_ms','actual_stop_duration_ms','stop_reason','tolerance_ms','signed_stop_gap_ms','absolute_stop_gap_ms','overrun_ms','on_plan_stop','anchor_eligible_ms','anchor_trigger_ms','anchor_boundary','anchor_response','anchor_response_ms'],
  video_playbacks:['id','trial_id','media_id','media_version','playlist_id','feed_position','visit_index','entered_at','left_at','start_position_ms','end_position_ms','effective_playback_ms','buffering_ms','paused_ms','visible_ms','loop_count','muted','leave_reason','error_code'],
  survey_responses:['trial_id','question_id','question_version','option_ids','numeric_value','text_value','shown_at','answered_at','response_duration_ms','skipped','skipped_reason'],
  quality_flags:['id','trial_id','rule_id','severity','evidence','automatic','reviewed_at','resolution'],
  timing_segments:['id','trial_id','segment_index','local_time_origin','monotonic_start','monotonic_end','elapsed_ms','foreground_ms','active_ms','effective_ms','buffering_ms','paused_ms','hidden_ms','loading_ms','intervention_ms','unknown_gap','end_reason'],
}
async function body(req){
  const chunks=[]
  for await(const data of req)chunks.push(data)
  return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')
}
function login(id,anonymous) {
  const token=crypto.randomUUID()
  const user={id,aud:'authenticated',role:'authenticated',is_anonymous:anonymous,app_metadata:{},user_metadata:{},
    created_at:new Date().toISOString(),...(!anonymous?{email:'researcher@example.test'}:{})}
  users.set(token,user)
  return {access_token:token,refresh_token:crypto.randomUUID(),token_type:'bearer',expires_in:3600,user}
}
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1:4174')
  const path=url.pathname
  res.setHeader('access-control-allow-origin',appOrigin)
  res.setHeader('access-control-allow-methods','GET,HEAD,POST,OPTIONS')
  res.setHeader('access-control-allow-headers',req.headers['access-control-request-headers']??'*')
  res.setHeader('access-control-expose-headers','content-range')
  res.setHeader('content-type','application/json')
  const send=(value,status=200)=>{
    res.statusCode=status
    res.end(req.method==='HEAD'?undefined:JSON.stringify(value))
  }
  try {
    if(req.method==='OPTIONS'){send(null,204);return}
    if(path==='/ready'){send(true);return}
    if(path==='/fixture/invite'){send({code:await invite()});return}
    if(path==='/fixture/latest'){
      const {rows}=await db.query("select s.status,(select count(*)::int from public.events where session_id=s.id) events,(select count(*)::int from public.video_playbacks v join public.trials t on t.id=v.trial_id where t.session_id=s.id and v.effective_playback_ms>0) played from public.sessions s order by started_at desc limit 1")
      send(rows[0]??null);return
    }
    if(path==='/auth/v1/signup'&&req.method==='POST'){
      const id=crypto.randomUUID()
      await db.query('insert into auth.users values($1)',[id])
      send(login(id,true));return
    }
    if(path==='/auth/v1/token'&&req.method==='POST'){
      const input=await body(req)
      if(input.email!=='researcher@example.test'||input.password!=='local-fixture-pass') {send({message:'invalid login'},400);return}
      send(login(researcher,false));return
    }
    const user=users.get((req.headers.authorization??'').replace(/^Bearer /,''))
    const identity=user?.id??null
    const anonymous=user?.is_anonymous??false
    if(path==='/auth/v1/user'){send(user??{},user?200:401);return}
    if(path==='/auth/v1/logout'){send(null,204);return}
    const rpc=path.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]
    if(rpc&&Object.hasOwn(procedures,rpc)&&req.method==='POST'){
      const input=await body(req)
      const params=procedures[rpc].map(key=>Array.isArray(input[key])?JSON.stringify(input[key]):input[key]??null)
      const result=await as(db,identity,anonymous,`select public.${rpc}(${params.map((_,i)=>'$'+(i+1)).join(',')}) value`,params)
      send(result[0].value);return
    }
    const pathPart='/storage/v1/object/sign/timegap-media/'
    if(path.startsWith(pathPart)&&req.method==='POST'){
      const [{allowed}]=await as(db,identity,anonymous,'select public.tg_storage_read($1) allowed',[decodeURIComponent(path.slice(pathPart.length))])
      if(!allowed){send({message:'forbidden'},403);return}
      send({signedURL:'/object/signed-fixture.mp4'});return
    }
    if(path==='/storage/v1/object/signed-fixture.mp4'){
      const range=(req.headers.range??'').match(/^bytes=(\d+)-(\d*)$/)
      const start=range?Number(range[1]):0
      const end=range&&range[2]?Math.min(Number(range[2]),testMedia.length-1):testMedia.length-1
      if(start>end){res.statusCode=416;res.end();return}
      res.setHeader('content-type','video/mp4')
      res.setHeader('accept-ranges','bytes')
      res.setHeader('content-length',end-start+1)
      if(range){res.statusCode=206;res.setHeader('content-range',`bytes ${start}-${end}/${testMedia.length}`)}
      res.end(testMedia.subarray(start,end+1));return
    }
    const table=path.match(/^\/rest\/v1\/(\w+)$/)?.[1]
    if(table&&Object.hasOwn(tables,table)&&['GET','HEAD'].includes(req.method)){
      const columns=tables[table]
      const select=url.searchParams.get('select')??'*'
      const picked=select==='*'?columns:select.split(',')
      if(picked.some(column=>!columns.includes(column)))throw new Error('Unknown test column')
      const filters=[]
      const params=[]
      for(const [column,filter] of url.searchParams) {
        if(!columns.includes(column))continue
        if(filter.startsWith('eq.')){
          params.push(filter.slice(3));filters.push(`${column}=$${params.length}`)
        } else if(filter.startsWith('in.(')){
          const terms=filter.slice(4,-1).split(',').map(v=>v.replace(/^"|"$/g,''))
          filters.push(`${column} in (${terms.map(term=>{params.push(term);return '$'+params.length}).join(',')})`)
        }
      }
      const where=filters.length?' where '+filters.join(' and '):''
      if(req.method==='HEAD'){
        const [{count}]=await as(db,identity,anonymous,`select count(*)::int count from public.${table}${where}`,params)
        res.setHeader('content-range',`*/${count}`);send(null);return
      }
      const order=(url.searchParams.get('order')??'').split('.')
      const ordering=columns.includes(order[0])?' order by '+order[0]+(order[1]==='asc'?' asc':' desc'):''
      const limit=Math.min(500,Number(url.searchParams.get('limit')??500))
      const offset=Number(url.searchParams.get('offset')??0)
      if(!Number.isInteger(limit)||!Number.isInteger(offset)||limit<1||offset<0)throw new Error('Invalid pagination')
      const result=await as(db,identity,anonymous,`select ${picked.join(',')} from public.${table}${where}${ordering} limit ${limit} offset ${offset}`,params)
      send(result);return
    }
    send({message:'Not supported in the test transport'},404)
  } catch(e){send({message:e.message,code:e.code??'fixture_error'},400)}
})
server.listen(4174,'127.0.0.1')
await once(server,'listening')
const dbEnv= process.env.TG_BROWSER_BACKEND==='1'
  ? { VITE_SUPABASE_URL:'http://127.0.0.1:4174',VITE_SUPABASE_PUBLISHABLE_KEY:fakePublishable }
  : { VITE_SUPABASE_URL:'',VITE_SUPABASE_PUBLISHABLE_KEY:'' }
const env={...process.env,...dbEnv,PAGES_BASE:'/TimeGap/'}
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4173','--strictPort'],{env,stdio:'inherit'})
function stop(){vite.kill();server.close();void db.close()}
process.on('SIGTERM',stop)
process.on('SIGINT',stop)
