import { useEffect, useState, type FormEvent } from 'react'
import { Activity, ArrowLeft, BarChart3, BookOpen, ClipboardCheck, ClipboardList, Download, Film, FolderKanban, History, KeyRound, Layers3, LayoutDashboard, LogOut, Menu, Settings, Users } from 'lucide-react'
import { Link, NavLink, Route, Routes, useLocation, useParams } from 'react-router-dom'
import type { Session as AuthSession } from '@supabase/supabase-js'
import QRCode from 'qrcode'
import { Brand } from '../ui/Brand'
import { backend, errorText, supabase } from '../services/backend'
import { Page } from '../participant/Entry'
import { issueInvite, rows, studies, type Entry, type Study } from './data'
import { Empty, Loading, Pager, RawTable, Stamp, useLoad } from './ui'
import { Protocols, Surveys } from './ProtocolEditor'
import { ReadingLibrary } from './ReadingLibrary'
import { Media, Playlists } from './Media'
import { Overview, Participants, Quality, Sessions } from './Records'
import { Analytics, Exports } from './Analytics'

const nav=[
  {id:'',title:'项目概览',icon:LayoutDashboard},
  {id:'studies',title:'研究项目',icon:FolderKanban},
  {id:'protocols',title:'实验协议',icon:ClipboardList},
  {id:'participants',title:'参与者',icon:Users},
  {id:'sessions',title:'实验会话',icon:Activity},
  {id:'media',title:'视频资源',icon:Film},
  {id:'playlists',title:'视频集合',icon:Layers3},
  {id:'reading',title:'阅读材料',icon:BookOpen},
  {id:'surveys',title:'研究问卷',icon:BookOpen},
  {id:'quality',title:'质量复核',icon:ClipboardCheck},
  {id:'analytics',title:'研究分析',icon:BarChart3},
  {id:'exports',title:'数据导出',icon:Download},
  {id:'settings',title:'招募设置',icon:Settings},
  {id:'audit',title:'审计日志',icon:History},
]
export default function Admin(){
  const [auth,setAuth]=useState<AuthSession|null>()
  const [error,setError]=useState('')
  useEffect(()=>{
    if(!supabase){setAuth(null);return}
    const listener=supabase.auth.onAuthStateChange((_type,session)=>setAuth(session))
    return ()=>listener.data.subscription.unsubscribe()
  },[])
  async function signOut(){
    try {const result=await backend().auth.signOut({scope:'local'});if(result.error)throw result.error}
    catch(reason){setError(errorText(reason))}
  }
  if(!supabase)return <Page eyebrow="研究者工作台" title="连接研究数据库">
    <div className="notice">此站点尚未配置 Supabase。数据库连接完成后，研究团队可以登录、配置实验和查看研究记录。</div>
    <Link to="/" className="button secondary"><ArrowLeft size={17}/>返回参与者入口</Link>
  </Page>
  if(auth===undefined)return <main className="small-page" role="status">正在检查研究者身份…</main>
  if(auth?.user.is_anonymous)return <Page eyebrow="研究者工作台" title="请使用研究者浏览器窗口">
    <p>该浏览器目前保有参与者凭证。请在另一个浏览器或浏览器配置中登录研究者账户，以便保留参与进度。</p>
  </Page>
  if(!auth)return <Login/>
  return <Workspace key={auth.user.id} onSignOut={()=>void signOut()} signOutError={error}/>
}

function Login(){
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const values=new FormData(event.currentTarget)
    setBusy(true);setError('')
    try {
      const result=await backend().auth.signInWithPassword({email:String(values.get('email')),password:String(values.get('password'))})
      if(result.error)throw result.error
    }catch(reason){setError(errorText(reason))}finally{setBusy(false)}
  }
  return <Page eyebrow="研究者工作台" title="研究者登录">
    <form className="stack" onSubmit={submit}><label>研究者邮箱<input name="email" type="email" autoComplete="username" required/></label>
      <label>密码<input name="password" type="password" autoComplete="current-password" required/></label>
      {error&&<p className="notice error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy}><KeyRound size={17}/>{busy?'正在验证…':'进入工作台'}</button></form>
  </Page>
}

function Workspace({onSignOut,signOutError}:{onSignOut:()=>void;signOutError:string}){
  const projects=useLoad(studies,'studies')
  const [studyId,setStudyId]=useState('')
  const [mobileOpen,setMobileOpen]=useState(false)
  const location=useLocation()
  const page=nav.find(row=>row.id===location.pathname.split('/')[2])??nav[0]
  const active=projects.data?.find(s=>s.id===studyId)??projects.data?.[0]
  return <div className="admin-layout">
    <aside className={'admin-sidebar'+(mobileOpen?' mobile-open':'')}>
      <Brand light/><div className="side-caption">研究工作台</div>
      <nav aria-label="研究工作台">{nav.map(item=><NavLink key={item.id} end={!item.id} onClick={()=>setMobileOpen(false)}
        to={'/admin'+(item.id?'/'+item.id:'')}><item.icon size={18}/>{item.title}</NavLink>)}</nav>
      <button className="logout" onClick={onSignOut}><LogOut size={17}/>退出研究者账户</button>
    </aside>
    {mobileOpen&&<button className="sidebar-dismiss" aria-label="关闭导航" onClick={()=>setMobileOpen(false)}/>}
    <main className="admin-main">
      <header className="admin-top"><button className="icon-button mobile-menu" aria-label="打开研究导航" onClick={()=>setMobileOpen(!mobileOpen)}><Menu size={22}/></button>
        <span>testa 工作台 <span className="crumb-slash">/</span> {page.title}</span>{active&&<Stamp value={active.environment}/>}</header>
      <div className="admin-content"><div className="admin-title"><div className="eyebrow"><span/> 研究工作台</div><h1>{page.title}</h1>
        {active&&<label className="study-switch"><span className="sr-only">当前研究</span><select aria-label="当前研究" value={active.id} onChange={e=>setStudyId(e.target.value)}>
          {projects.data?.map(s=><option key={s.id} value={s.id}>{s.name} · {s.environment==='formal'?'正式':'Pilot'}</option>)}</select></label>}</div>
        {signOutError&&<p className="notice error" role="alert">{signOutError}</p>}
        <Loading what={projects}/>{projects.data?.length===0&&<Empty title="当前账户没有研究项目权限">由项目管理员授予此账户研究角色后，研究项目会显示在这里。</Empty>}
        {active&&<Routes key={active.id}>
          <Route index element={<Overview study={active}/>}/>
          <Route path="studies" element={<section className="dash-card admin-form"><h2>已授权项目</h2>{projects.data?.map(s=>
            <button key={s.id} className="resume-row" onClick={()=>{setStudyId(s.id)}}><span><strong>{s.name}</strong><small>{s.slug}</small></span><Stamp value={s.environment}/></button>)}</section>}/>
          <Route path="protocols/*" element={<Protocols study={active}/>}/><Route path="experiments" element={<Protocols study={active}/>}/>
          <Route path="participants" element={<Participants study={active}/>}/>
          <Route path="sessions" element={<Sessions study={active}/>}/><Route path="sessions/:id" element={<SessionRoute study={active}/>}/>
          <Route path="media" element={<Media study={active}/>}/><Route path="playlists" element={<Playlists study={active}/>}/>
          <Route path="reading" element={<ReadingLibrary study={active}/>}/><Route path="surveys" element={<Surveys study={active}/>}/><Route path="quality" element={<Quality study={active}/>}/>
          <Route path="analytics" element={<Analytics study={active}/>}/><Route path="data" element={<Sessions study={active}/>}/>
          <Route path="exports" element={<Exports study={active}/>}/><Route path="settings" element={<Recruit study={active}/>}/>
          <Route path="audit" element={<Audit study={active}/>}/><Route path="*" element={<Overview study={active}/>}/>
        </Routes>}
      </div>
    </main>
  </div>
}
function SessionRoute({study}:{study:Study}){const {id}=useParams();return <Sessions study={study} id={id}/>}

function Recruit({study}:{study:Study}){
  const [invite,setInvite]=useState<{code:string;link:string;qr:string}>()
  const [msg,setMsg]=useState('')
  const [busy,setBusy]=useState(false)
  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    setBusy(true);setMsg('');setInvite(undefined)
    const value=new FormData(e.currentTarget)
    try {
      const info=await issueInvite(study,String(value.get('guardian')),Number(value.get('hours')))
      setInvite({...info,qr:await QRCode.toDataURL(info.link,{width:220,margin:2})})
    }catch(reason){setMsg(errorText(reason))}finally{setBusy(false)}
  }
  return <div className="editor-grid">
    <form className="dash-card admin-form" onSubmit={create}><h2>发放一次性资格码</h2>
      <p>核对学校和监护流程后发放。二维码打开该研究说明，资格码单独交给对应参与者。</p>
      <label>已确认的资格方式<select name="guardian"><option value="confirmed">已取得适用的监护许可</option><option value="approved_waiver">已获准采用适用的豁免流程</option></select></label>
      <label>有效期（小时）<input type="number" name="hours" min="1" max="168" defaultValue="48" required/></label>
      <label className="checkbox"><input type="checkbox" required/>我已按研究政策确认该参与者的资格。</label>
      <button className="button primary small" disabled={busy}>生成招募凭证</button>
      {msg&&<p className="notice" role="status">{msg}</p>}
    </form>
    <section className="dash-card admin-form"><h2>参与入口</h2>{invite?<><img className="qr" src={invite.qr} alt="进入研究说明的二维码"/>
      <label>参与链接<input readOnly value={invite.link} onFocus={e=>e.target.select()}/></label>
      <label>一次性资格码<input readOnly className="mono" value={invite.code} onFocus={e=>e.target.select()}/></label>
      <a className="text-action" href={invite.qr} download={'testa-'+study.slug+'.png'}><Download size={16}/>下载二维码</a></>:<Empty title="生成后显示链接与二维码"/>}</section>
  </div>
}
function Audit({study}:{study:Study}){
  const [page,setPage]=useState(0)
  const query=useLoad(()=>rows<Entry>('audit_logs','id,action,entity,details,created_at',{equals:{study_id:study.id},page,order:'id'}),study.id+':'+page)
  return <div className="dash-card admin-form"><h2>重要操作记录</h2><Loading what={query}/>{query.data&&<RawTable data={query.data} fields={ [['created_at','时间'],['action','操作'],['entity','记录'],['details','详情']] }/>}
    <Pager page={page} setPage={setPage} more={query.data?.length===50}/></div>
}
