import { useState, type FormEvent } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import type { ReadingArticle } from '../core/types'
import { errorText, rpc } from '../services/backend'
import { readingArticles, type Study } from './data'
import { Empty, Loading, Stamp, useLoad } from './ui'

const blank={title:'',content:'',language:'zh' as ReadingArticle['language'],source:'',license:''}

export function ReadingLibrary({study}:{study:Study}) {
  const resource=useLoad(()=>readingArticles(study.id),study.id)
  const [editing,setEditing]=useState<ReadingArticle>()
  const [form,setForm]=useState(blank)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const update=(patch:Partial<typeof blank>)=>setForm(current=>({...current,...patch}))
  function select(article?:ReadingArticle){
    setEditing(article);setForm(article?{title:article.title,content:article.content,language:article.language,source:article.source,license:article.license}:blank)
    setMessage('')
  }
  async function save(event:FormEvent) {
    event.preventDefault()
    setBusy(true);setMessage('')
    try {
      await rpc('tg_create_reading_article',{study:study.id,source_article:editing?.id??null,item:form})
      select();setMessage('已保存为待审核的新版本。');resource.refresh()
    }catch(reason){setMessage(errorText(reason))}
    finally{setBusy(false)}
  }
  async function approve(article:ReadingArticle){
    setBusy(true);setMessage('')
    try {
      await rpc('tg_approve_reading_article',{article:article.id})
      resource.refresh();setMessage('文章版本已批准。')
    }catch(reason){setMessage(errorText(reason))}
    finally{setBusy(false)}
  }
  return <section className="stack">
    <Loading what={resource}/>
    <div className="dash-card section-head"><div><h2>阅读材料库</h2><p>批准后的文章可加入阅读步骤。修改时建立新版本。</p></div>
      <button type="button" className="button secondary small" onClick={()=>select()}><Plus size={16}/>新建材料</button></div>
    {resource.data?.length===0&&<Empty title="暂无阅读材料">可以添加已取得使用许可的文章。</Empty>}
    {resource.data?.map(article=><div key={article.id} className="dash-card section-head">
      <button className="link-button" onClick={()=>select(article)}><BookOpen size={16}/>{article.title} · v{article.version}</button>
      <span>{article.length_count} {article.language==='en'?'词':'字符'} · <Stamp value={article.review_status==='approved'?'approved':'draft'}/></span>
      {article.review_status==='draft'&&<button type="button" className="button secondary small" disabled={busy}
        onClick={()=>void approve(article)}>确认适龄与授权，批准</button>}
    </div>)}
    <form className="dash-card admin-form" onSubmit={save}>
      <h2>{editing?'编辑并保存新版本':'添加阅读材料'}</h2>
      <label>标题<input required maxLength={120} value={form.title} onChange={e=>update({title:e.target.value})}/></label>
      <label>语言<select value={form.language} onChange={e=>update({language:e.target.value as ReadingArticle['language']})}>
        <option value="zh">中文</option><option value="en">英语</option><option value="other">其他</option></select></label>
      <label>来源<input required maxLength={500} value={form.source} onChange={e=>update({source:e.target.value})}/></label>
      <label>授权说明<input required maxLength={500} value={form.license} onChange={e=>update({license:e.target.value})}/></label>
      <label>导入纯文本<input type="file" accept=".txt,text/plain" onChange={e=>{
        const file=e.currentTarget.files?.[0]
        if(!file)return
        if(file.size>70000){setMessage('请使用长度在 16,000 字符以内的文本。');return}
        void file.text().then(content=>{
          if(content.length>16000){setMessage('请使用长度在 16,000 字符以内的文本。');return}
          update({content})
        }).catch(reason=>setMessage(errorText(reason)))
      }}/></label>
      <label>正文<textarea rows={10} required maxLength={16000} value={form.content} onChange={e=>update({content:e.target.value})}/></label>
      {form.content&&<details><summary>阅读排版预览</summary><article className="reading-copy"><h1>{form.title}</h1>
        {form.content.split(/\r?\n\s*\r?\n/).map((paragraph,i)=><p key={i}>{paragraph}</p>)}</article></details>}
      <button className="button primary" disabled={busy}>保存草稿版本</button>
      {message&&<p role="status">{message}</p>}
    </form>
  </section>
}
