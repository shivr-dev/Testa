import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import type { Question, Response, Result } from '../core/types'

function orderOptions(question: Question, seed: string) {
  const list = question.options ?? []
  if (!question.random) return list
  const weight = (key: string) => [...seed+key].reduce((n,c)=>Math.imul(n ^ c.charCodeAt(0),16777619),2166136261) >>> 0
  return [...list].sort((a,b)=>weight(a.id)-weight(b.id))
}

export function Questions({ questions, saved = [], seed, onCheckpoint, onDone }: {
  questions:Question[]; saved?:Response[]; seed:string; onCheckpoint: (rows:Response[])=>void; onDone:(rows:Response[])=>void
}) {
  const [answers,setAnswers] = useState(saved)
  const visible = (items:Response[]) => questions.filter(q=>!q.when ||
    items.find(row=>row.question_id===q.when?.question)?.option_ids?.includes(q.when.equals))
  const initial = visible(saved).findIndex(q=>!saved.some(r=>r.question_id===q.id))
  const [index,setIndex]=useState(initial<0?Math.max(0,visible(saved).length-1):initial)
  const current = visible(answers)
  const question=current[index]
  function next(row: Response) {
    const updated = [...answers.filter(a=>a.question_id!==row.question_id),row]
    // Recompute in dependency order so hidden downstream answers cannot survive a changed branch.
    const allowed = questions.reduce<Response[]>((all,item)=>{
      if (item.when && !all.find(a=>a.question_id===item.when?.question)?.option_ids?.includes(item.when.equals)) return all
      const answer=updated.find(a=>a.question_id===item.id)
      return answer ? [...all,answer] : all
    },[])
    setAnswers(allowed)
    onCheckpoint(allowed)
    if (index+1>=visible(allowed).length) onDone(allowed)
    else setIndex(index+1)
  }
  if (!question) return <button className="button primary" onClick={()=>onDone(answers)}>继续<ArrowRight size={18}/></button>
  return <QuestionCard key={question.id} question={question} seed={seed} saved={answers.find(a=>a.question_id===question.id)}
    progress={`问题 ${index+1} / ${current.length}`} onBack={index?()=>setIndex(index-1):undefined} onNext={next}/>
}

function QuestionCard({question,seed,saved,progress,onNext,onBack}:{
  question:Question;seed:string;saved?:Response;progress:string;onNext:(row:Response)=>void;onBack?:()=>void
}) {
  const [shown] = useState(()=>({ display:new Date().toISOString(), start:performance.now() }))
  const [choices,setChoices] = useState(saved?.option_ids ?? [])
  const [value,setValue] = useState<string>(saved?.numeric_value === undefined ? saved?.text_value ?? '' :
    String(question.type==='time' ? saved.numeric_value/1000 : saved.numeric_value))
  const options=useMemo(()=>orderOptions(question,seed),[question,seed])
  const type=question.type
  const choiceType=['single','multiple','scale5','scale7'].includes(type)
  const numeric=Number(value)*(type==='time'?1000:1)
  const valid=choiceType?choices.length>0:type==='text'?value.trim().length>0:value.trim()!==''&&Number.isFinite(numeric)&&numeric>=0&&numeric<=(question.max??14400000)
  function send(skipped=false) {
    if (!skipped && !valid) return
    const answer:Response={question_id:question.id,question_version:question.version,shown_at:shown.display,
      answered_at:new Date().toISOString(),response_duration_ms:performance.now()-shown.start,skipped}
    if (skipped) answer.skipped_reason='participant_skip'
    else if(choiceType) answer.option_ids=choices
    else if(type==='text') answer.text_value=value.trim()
    else answer.numeric_value=numeric
    onNext(answer)
  }
  return <form className="stack task-form" onSubmit={e=>{e.preventDefault();send()}}>
    <div className="eyebrow">{progress}</div><h1>{question.text}</h1>
    {choiceType?<fieldset className="options"><legend className="sr-only">{question.text}</legend>{options.map(option=><label key={option.id} className={choices.includes(option.id)?'option selected':'option'}>
      <input type={type==='multiple'?'checkbox':'radio'} name={question.id} checked={choices.includes(option.id)}
        onChange={()=>setChoices(type==='multiple'?(choices.includes(option.id)?choices.filter(id=>id!==option.id):[...choices,option.id]):[option.id])}/>
      {option.label}</label>)}</fieldset> :
      <label>{type==='time'?'时长（秒）':type==='text'?'回答':'数值'}{type==='text'?
        <textarea maxLength={500} value={value} onChange={e=>setValue(e.target.value)} rows={3}/>:
        <input type="number" min={0} max={(question.max??14400000)/(type==='time'?1000:1)} step="any" inputMode="decimal" value={value} onChange={e=>setValue(e.target.value)}/>}</label>}
    <div className="hero-actions">
      {onBack&&<button type="button" className="button secondary" onClick={onBack}><ChevronLeft size={17}/>上一题</button>}
      {!question.required&&<button type="button" className="button secondary" onClick={()=>send(true)}>跳过</button>}
      <button className="button primary" disabled={!valid}>继续<ArrowRight size={18}/></button>
    </div>
  </form>
}

export function TimeInput({ title, max = 14400000, onTime }: {title:string;max?:number;onTime:(ms:number)=>void}) {
  const [minute,setMinute]=useState('')
  const [second,setSecond]=useState('')
  const [confirm,setConfirm]=useState(false)
  const total=Number(minute)*60000+Number(second)*1000
  const valid=(minute!==''||second!=='')&&Number(minute)>=0&&Number(second)>=0&&Number(second)<60&&total<=max
  return <form className="stack task-form" onSubmit={e=>{
    e.preventDefault()
    if (!valid) return
    if (!confirm && (total===0||total>900000)) setConfirm(true)
    else onTime(total)
  }}>
    <h1>{title}</h1>
    <div className="time-input"><label>分钟<input type="number" min="0" step="1" inputMode="numeric" value={minute} onChange={e=>{setMinute(e.target.value);setConfirm(false)}}/></label>
    <label>秒<input type="number" min="0" max="59.999" step="any" inputMode="decimal" value={second} onChange={e=>{setSecond(e.target.value);setConfirm(false)}}/></label></div>
    {confirm&&<p className="notice">你填写了 {total/1000} 秒。请确认这是你的回答。</p>}
    <button className="button primary" disabled={!valid}>{confirm?'确认并继续':'继续'}<ArrowRight size={18}/></button>
  </form>
}

export function Estimates({ ids, maximum, subjectiveOnly, checkpoint, saved, onDone }: {
  ids:string[];maximum?:number;subjectiveOnly:boolean;
  saved?:{times:Record<string,number>;ratings:Response[]};
  checkpoint:(value:{times:Record<string,number>;ratings:Response[]})=>void;
  onDone:(value:Result['estimates'])=>void
}) {
  const [times,setTimes]=useState<Record<string,number>>(saved?.times??{})
  const [ratings,setRatings]=useState<Response[]>(saved?.ratings??[])
  const index=ids.findIndex(id=>times[id]===undefined)
  if (!subjectiveOnly && index>=0) return <TimeInput key={ids[index]} max={maximum}
    title={ids.length===1?'你觉得刚才的活动持续了多久？':`你觉得第 ${index+1} 项活动持续了多久？`}
    onTime={value=>{const updated={...times,[ids[index]]:value};setTimes(updated);checkpoint({times:updated,ratings})}}/>
  const dimensions=[['passage','时间给你的感觉是怎样流逝的？','非常慢','非常快'],['interest','这项活动有多有趣？','非常无聊','非常有趣'],['engagement','你有多投入？','完全没有投入','非常投入']]
  const items:Question[]=ids.flatMap((id,i)=>dimensions.map(([key,text,low,high])=>({
    id:id+'__'+key,version:1,text:(ids.length>1?`第 ${i+1} 项活动 · `:'')+text,type:'scale5' as const,
    options:Array.from({length:5},(_,j)=>({id:String(j+1),label:j===0?`1 · ${low}`:j===4?`5 · ${high}`:String(j+1)})),
  })))
  items.push({id:'expected',version:1,text:'在活动过程中，你是否已预料到会被问活动持续时间？',type:'single',
    options:[{id:'yes',label:'是'},{id:'no',label:'否'},{id:'unsure',label:'不确定'},{id:'declined',label:'不愿回答'}]})
  return <Questions questions={items} seed="estimation" saved={ratings} onCheckpoint={updated=>{setRatings(updated);checkpoint({times,ratings:updated})}} onDone={answers=>{
    const value=(id:string)=>answers.find(row=>row.question_id===id)?.option_ids?.[0]
    const rating=(id:string)=>value(id)===undefined?undefined:Number(value(id))
    onDone(ids.map(id=>({step_id:id,estimated_ms:times[id],passage:rating(id+'__passage'),
      interest:rating(id+'__interest'),engagement:rating(id+'__engagement'),expected:value('expected')})))
  }}/>
}

export function Rest({ minimum, onDone }: {minimum:number;onDone:()=>void}) {
  const [ready,setReady]=useState(!minimum)
  useEffect(()=>{
    const timer=setTimeout(()=>setReady(true),minimum)
    return ()=>clearTimeout(timer)
  },[minimum])
  return <button className="button primary" disabled={!ready} onClick={onDone}>{ready?'继续':'请休息片刻'}<ArrowRight size={18}/></button>
}
