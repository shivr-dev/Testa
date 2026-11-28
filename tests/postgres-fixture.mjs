import { PGlite } from '@electric-sql/pglite'
import { readdir, readFile } from 'node:fs/promises'

export const researcher = '11111111-1111-4111-8111-111111111111'
export const otherResearcher = '22222222-2222-4222-8222-222222222222'
export const studyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
export const formalId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
export const mediaId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
export const listId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
export const fixedBrowserTime = 650
export const pilotDefinition = {
  summary:'技术播放与逐题问卷验证。',contact:'测试研究团队',consent_copy:'自愿参加技术测试。记录媒体行为与估时回答。',
  consent_version:'pilot-1',withdrawal:'通过参与页发起撤回。',retention:'按技术测试方案保存。',approval_reference:'local-integration-fixture',
  verified_devices:false,maximum_session_ms:600000,
  steps:[
    {id:'video',type:'video_exposure',title:'技术视频试次',instruction:'自主浏览',enabled:true,maximum_ms:25000,fixed_ms:fixedBrowserTime,
      reference:'elapsed_ms',playlist:listId,interruption:'retry'},
    {id:'estimate',type:'time_estimation',title:'回顾活动',instruction:'根据感觉作答',enabled:true,measure:['video'],technical_pilot:true},
    {id:'survey',type:'survey',title:'体验问卷',instruction:'选择回答',enabled:true,questions:[
      {id:'q1',version:1,text:'播放流畅吗？',type:'single',required:true,options:[{id:'yes',label:'流畅'},{id:'no',label:'有卡顿'}]},
    ]},
    {id:'done',type:'completion',title:'结束技术预试验',instruction:'',enabled:true},
  ],
  groups:['G1','G2','G3'].map(id=>({id,condition:'仅用于数据库测试',sequence:['video','estimate','survey','done']})),
  playlists:[{id:listId,name:'测试集合',version:1,repeat:true,strategy:'fixed',videos:[
    {id:mediaId,title:'飞越云层',provider:'hosted',path:studyId+'/test.mp4',sha256:'a'.repeat(64),version:1,license:'CC0',
      evidence:'https://commons.wikimedia.org/wiki/File:Flight_over_clouds.webm',review_status:'approved',age_approved:true,playback_verified:true},
  ]}],
  pairs:[],randomization:{groups:true,activity:true,intervention:true,playlist:true},quality:{hidden_threshold_ms:1500},
}
export async function database() {
  const db = await PGlite.create()
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('is_anonymous',coalesce(current_setting('test.anonymous',true),'false')='true')$$;
    grant usage on schema auth,storage to anon,authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant select,insert on storage.objects to authenticated;
  `)
  const migrations=new URL('../supabase/migrations/',import.meta.url)
  for (const name of (await readdir(migrations)).filter(n=>n.endsWith('.sql')).sort()) {
    try{await db.exec(await readFile(new URL(name,migrations),'utf8'))}
    catch(error){throw new Error(name+': '+error.message,{cause:error})}
  }
  await db.query('insert into auth.users values($1),($2)',[researcher,otherResearcher])
  await db.query("insert into public.studies(id,slug,name,environment) values($1,'timegap-pilot','TimeGap 技术预试验','pilot'),($2,'timegap-formal','TimeGap 正式研究','formal')",[studyId,formalId])
  await db.query("insert into public.researcher_roles values($1,$2,'administrator'),($3,$2,'administrator')",[studyId,researcher,formalId])
  await db.query("insert into public.media_items(id,study_id,title,provider,path,sha256,license,evidence,review_status,age_approved,playback_verified) values($1,$2,'飞越云层','hosted',$3,$4,'CC0','Wikimedia Commons','approved',true,true)",
    [mediaId,studyId,studyId+'/test.mp4','a'.repeat(64)])
  await db.query("insert into storage.objects(bucket_id,name) values('timegap-media',$1)",[studyId+'/test.mp4'])
  await db.query("insert into public.playlists(id,study_id,name,repeat) values($1,$2,'测试集合',true)",[listId,studyId])
  await db.query("insert into public.playlist_items values($1,$2,0)",[listId,mediaId])
  return db
}
export function as(db,identity,anonymous,fn,params=[]) {
  return db.transaction(async tx=>{
    await tx.exec('set local role '+(identity?'authenticated':'anon'))
    await tx.query("select set_config('test.uid',$1,true),set_config('test.anonymous',$2,true)",[identity??'',String(anonymous)])
    const result=await tx.query(fn,params)
    return result.rows
  })
}
export async function publish(db,def=pilotDefinition,study=studyId) {
  const [{id}]=await as(db,researcher,false,'select public.tg_save_protocol($1,null,$2,$3) id',[study,'集成试验协议',def])
  await as(db,researcher,false,"select public.tg_protocol_action($1,'approve')",[id])
  await as(db,researcher,false,"select public.tg_protocol_action($1,'publish')",[id])
  return id
}

export async function pairedDefinition(db) {
  const item={title:'阅读测试短文',content:'下午，校园里下起了小雨。\n\n学生们从教学楼侧门穿过走廊，在窗边停下来，看雨滴落在树叶上。',language:'zh',source:'原创技术测试文本',license:'项目测试许可'}
  const [{id}]=await as(db,researcher,false,'select public.tg_create_reading_article($1,null,$2) id',[studyId,item])
  await as(db,researcher,false,'select public.tg_approve_reading_article($1)',[id])
  const [article]=await as(db,researcher,false,'select id,title,content,language,source,license,version,content_hash,length_count,length_method,review_status from public.reading_articles where id=$1',[id])
  const def=structuredClone(pilotDefinition)
  def.randomization.activity=false
  def.steps.splice(1,0,{id:'reading',type:'reading_exposure',title:'阅读体验',instruction:'请自然阅读。',enabled:true,
    maximum_ms:12000,fixed_ms:850,reference:'active_ms',reading_policy:'wait',reading_articles:[article]})
  Object.assign(def.steps[2],{measure:['video','reading'],estimation_method:'interval_v1',allow_missing_estimate:true})
  delete def.steps[2].technical_pilot
  for(const group of def.groups)group.sequence.splice(1,0,'reading')
  def.pairs=[{kind:'activity',a:'video',b:'reading'}]
  return def
}
