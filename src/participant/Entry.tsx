import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, ChevronLeft, CircleHelp, FlaskConical, Globe2, RotateCcw, ShieldCheck } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Brand, Orbit } from '../ui/Brand'
import { errorText, joinStudy, mySessions, rpc, supabase, type StudyInfo } from '../services/backend'
import { saveSession, sessions } from '../services/local'
import { demoDefinition } from '../core/templates'
import { localSession } from '../core/protocol'
import type { Session } from '../core/types'

const demoAvailable = import.meta.env.DEV || !supabase

export function Landing() {
  return <div className="landing">
    <header className="site-header"><Brand/><nav aria-label="主导航"><Link to="/help">参与说明</Link><Link className="admin-link" to="/admin">研究者入口 <ArrowRight size={15}/></Link></nav></header>
    <main className="landing-main">
      <section className="hero-copy">
        <div className="eyebrow"><span/> CTB JUNIOR 研究项目</div>
        <h1>一起体验<br/>两种<span>内容。</span></h1>
        <p>浏览几段短视频，阅读一篇文章，再分享你的体验。你可以匿名参与，也可以随时退出。</p>
        <div className="hero-actions">
          <Link to="/join" className="button primary">开始参与 <ArrowRight size={19}/></Link>
          <Link to="/resume" className="button secondary"><RotateCcw size={17}/> 继续参与</Link>
        </div>
        {demoAvailable&&<Link to="/preview" className="text-action"><FlaskConical size={16}/> 浏览本机技术演示 <ArrowRight size={15}/></Link>}
      </section>
      <Orbit/>
    </main>
    <footer className="site-footer"><span><ShieldCheck size={16}/> 匿名参与 · 可随时退出</span><Link to="/privacy">隐私与数据使用</Link></footer>
  </div>
}

export function Page({ children, eyebrow, title }: { children: ReactNode; eyebrow: string; title: string }) {
  return <div className="inner-page">
    <header className="site-header"><Brand/><Link className="nav-icon" aria-label="参与帮助" to="/help"><CircleHelp size={21}/></Link></header>
    <main className="small-page"><Link className="back-link" to="/"><ChevronLeft size={17}/> 返回首页</Link>
      <div className="eyebrow"><span/> {eyebrow}</div><h1>{title}</h1>{children}
    </main>
  </div>
}

export function Join() {
  const [query] = useSearchParams()
  const navigate = useNavigate()
  const [slug,setSlug] = useState(query.get('study') ?? 'testa')
  const [invite,setInvite] = useState('')
  const [grade,setGrade] = useState('')
  const [agreed,setAgreed] = useState(false)
  const [info,setInfo] = useState<StudyInfo | null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  async function lookup(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const value = await rpc<StudyInfo | null>('tg_study_info',{slug_input:slug.trim().toLowerCase()})
      if (!value) throw new Error('找不到已开放的研究。请核对研究代码。')
      setInfo(value)
    } catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!info || !agreed) return
    setBusy(true); setError('')
    try {
      const session = await joinStudy(slug.trim().toLowerCase(),invite,info,grade)
      await saveSession(session)
      navigate('/study/session/'+session.id)
    } catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  return <Page eyebrow="参与研究" title={info ? '参与说明与同意' : '加入 testa'}>
    {error && <p className="notice error" role="alert">{error}</p>}
    {!supabase ? <div className="notice"><p>当前站点尚未配置研究数据库。</p><Link to="/preview">查看本机技术演示</Link></div> :
      !info ? <form className="stack" onSubmit={lookup}>
        <p>请输入研究团队提供的研究代码。接下来可以阅读说明并决定是否参加。</p>
        <label>研究代码<input value={slug} onChange={e=>setSlug(e.target.value)} required maxLength={60} pattern="[a-zA-Z0-9&#92;x2D]{2,60}" autoCapitalize="none"/></label>
        <button className="button primary" disabled={busy}>{busy?'正在查询…':'阅读参与说明'}<ArrowRight size={18}/></button>
      </form> : <form className="stack" onSubmit={submit}>
        <div className="notice">{info.environment==='pilot'?'技术预试验':'正式研究'} · {info.name} · 协议 v{info.version}</div>
        <div className="consent-copy"><p>{info.summary}</p><p>{info.consent_copy}</p><p>参与时间上限约 {Math.ceil(info.maximum_session_ms/60000)} 分钟。</p>
          <p>参加由你自愿决定。你可以跳过选答问题，或随时离开与结束参加。</p>
          <p><strong>联系研究团队</strong><br/>{info.contact}</p><p><strong>撤回与数据保留</strong><br/>{info.withdrawal}<br/>{info.retention}</p></div>
        <label>一次性资格邀请码<input value={invite} onChange={e=>setInvite(e.target.value)} autoCapitalize="none" autoComplete="off" required maxLength={64}/></label>
        <label className="checkbox"><input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)} required/>我已阅读说明并自愿参与。</label>
        <label>年级（可选）<select value={grade} onChange={e=>setGrade(e.target.value)}><option value="">跳过</option>{[6,7,8,9,10,11,12].map(x=><option key={x} value={x}>{x} 年级</option>)}<option value="declined">不愿回答</option></select></label>
        <button className="button primary" disabled={busy||!agreed}>{busy?'正在创建会话…':'确认参加'}<ArrowRight size={18}/></button>
      </form>}
  </Page>
}

export function Resume() {
  const [list,setList] = useState<Session[]>([])
  const [status,setStatus] = useState('正在读取参与进度…')
  useEffect(()=>{
    let active = true
    void (async()=>{
      const local = await sessions()
      if (!active) return
      setList(local)
      try {
        const fetched = await mySessions()
        for (const item of fetched) await saveSession(item)
        if (active) setList([...new Map([...local,...fetched].map(item=>[item.id,item])).values()])
      } catch { if(active) setStatus('暂时无法连接数据库，仍可查看本机记录。'); return }
      if (active) setStatus('')
    })().catch(e=>{ if(active) setStatus(errorText(e)) })
    return ()=>{ active=false }
  },[])
  return <Page eyebrow="已有会话" title="继续参与">
    <p>请使用你开始研究时的设备和浏览器。匿名编号用于记录，同一浏览器的匿名登录凭证用于恢复。</p>
    {!!status && <p className="notice" role="status">{status}</p>}
    {!status&&!list.length&&<div className="notice">此浏览器还没有可恢复的参与记录。</div>}
    <div className="stack">{list.map(s=><Link className="resume-row" key={s.id} to={'/study/session/'+s.id}>
      <span><strong>{s.participant_code==='LOCAL'?'本机技术演示':s.participant_code}</strong><small>{s.status==='completed'?'已结束':s.status==='withdrawn'?'已退出':'查看进度'}</small></span><ArrowRight size={19}/></Link>)}</div>
  </Page>
}

export function DemoEntry() {
  const navigate= useNavigate()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function enter(variant:'standard'|'pair') {
    setBusy(true)
    try {
      const s=localSession(demoDefinition(variant),variant==='standard'?'demo':'development')
      await saveSession(s); navigate('/study/session/'+s.id)
    } catch (reason) { setError(errorText(reason)); setBusy(false) }
  }
  if(!demoAvailable) return <Navigate to="/" replace/>
  return <Page eyebrow="本机技术演示" title="体验一轮 testa">
    <p>浏览真实短片、阅读一篇短文，然后填写活动后的问题。演示使用独立配置，记录保存在当前浏览器。</p>
    <div className="demo-details"><FlaskConical size={23}/><div><strong>演示环境</strong><p>正式招募由研究团队通过独立研究代码开放。</p></div></div>
    {error&&<p className="notice error" role="alert">{error}</p>}
    <button className="button primary" disabled={busy} onClick={()=>void enter('standard')}>进入技术演示<ArrowRight size={18}/></button>
    {import.meta.env.DEV && <button className="button secondary" disabled={busy} onClick={()=>void enter('pair')}>开发验证 · 双活动</button>}
  </Page>
}

export function Information({ kind }: { kind:'help'|'privacy' }) {
  return <Page eyebrow={kind==='help'?'参与帮助':'数据使用'} title={kind==='help'?'关于参与 testa':'你的数据与选择'}>
    {kind==='help'?<div className="info-list">
      <div><CircleHelp/><section><h2>如何加入</h2><p>使用研究团队提供的研究代码和一次性资格邀请码。先读参与说明，再决定是否加入。</p></section></div>
      <div><Globe2/><section><h2>连接出现问题</h2><p>请保持同一浏览器，网络恢复后返回「继续参与」。视频加载失败时，可按页面指引重试。</p></section></div>
      <div><ShieldCheck/><section><h2>暂停或结束参加</h2><p>每个阶段都有退出入口。需要撤回数据时，请查看参与说明里的研究团队联系渠道及保留政策。</p></section></div>
    </div>:<div className="info-list">
      <div><ShieldCheck/><section><h2>匿名与记录</h2><p>平台记录匿名编号、经同意的答案、页面可见状态、活动操作及其时长。无需姓名、私人账号、相机、麦克风或定位。</p></section></div>
      <div><Globe2/><section><h2>研究记录的使用</h2><p>每项研究的说明会列出处理范围、保留政策和联系渠道。断网时，待同步记录先保存在当前设备。</p></section></div>
    </div>}
  </Page>
}
