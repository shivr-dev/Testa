import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import type { EstimateInterval, EstimateMissing, Question, Response, Result, Step } from '../core/types'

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

function IntervalInput({label,max,allowMissing,saved,onDone,onBack}: {
  label:string;max:number;allowMissing?:boolean;saved?:EstimateInterval;onDone:(answer:EstimateInterval)=>void;onBack?:()=>void
}) {
  const [shownAt]=useState(()=>performance.now())
  const [unit,setUnit]=useState<'split'|'seconds'>(saved?.raw_input?.unit??'split')
  const [min,setMin]=useState(saved?.raw_input?.minimum??['',''])
  const [maxValue,setMax]=useState(saved?.raw_input?.maximum??['',''])
  const [missing,setMissing]=useState<EstimateMissing|''>(saved?.missing_reason??'')
  const convert=(raw:string[])=>{
    if(!raw.some(value=>value.trim()))return NaN
    const values=raw.map(Number)
    if(values.some(v=>!Number.isFinite(v)||v<0)||unit==='split'&&(!Number.isInteger(values[0])||values[1]>=60))return NaN
    return Math.round((unit==='split'?values[0]*60+values[1]:values[0])*1000)
  }
  const small=convert(min), large=convert(maxValue)
  const reversed=Number.isFinite(small)&&Number.isFinite(large)&&small>large
  const valid=Boolean(missing)||Number.isFinite(small)&&Number.isFinite(large)&&!reversed&&large<=max
  const bounds=(text:string,values:string[],update:(v:string[])=>void)=>(
    <fieldset className="estimate-bound" disabled={!!missing}><legend>{text}</legend>
      <div className="time-input">{(unit==='split'?['分钟','秒']:['秒']).map((measure,index)=><label key={measure}>
        {measure}<input aria-label={text+' '+measure} type="number" min={0} step={measure==='分钟'?1:0.001}
          inputMode={measure==='分钟'?'numeric':'decimal'} value={values[index]??''}
          onChange={event=>update(index===0?[event.target.value,values[1]??'']:[values[0],event.target.value])}/>
      </label>)}</div>
    </fieldset>
  )
  return <form className="stack task-form" onSubmit={event=>{
    event.preventDefault()
    if(!valid)return
    const response_duration_ms=performance.now()-shownAt
    onDone(missing?{missing_reason:missing,response_duration_ms}:{
      estimated_min_ms:small,estimated_max_ms:large,response_duration_ms,
      raw_input:{unit,minimum:unit==='split'?min:[min[0]],maximum:unit==='split'?maxValue:[maxValue[0]]},
    })
  }}>
    <h1>回想刚才的{label}活动</h1>
    <p>根据自己的感觉，填写这项活动可能持续的时间范围。</p>
    <label>输入方式<select value={unit} onChange={event=>{
      const next=event.target.value as typeof unit
      const change=(values:string[])=>{
        const ms=convert(values)
        if(!Number.isFinite(ms))return ['','']
        return next==='split'?[String(Math.floor(ms/60000)),String((ms%60000)/1000)]:[String(ms/1000),'']
      }
      setMin(change(min));setMax(change(maxValue));setUnit(next)
    }}><option value="split">分钟与秒</option><option value="seconds">仅秒数</option></select></label>
    {bounds('最短可能时长',min,setMin)}
    {bounds('最长可能时长',maxValue,setMax)}
    {allowMissing&&<label>如果无法填写时长<select value={missing} onChange={event=>setMissing(event.target.value as typeof missing)}>
      <option value="">填写时长</option><option value="unable">无法估计</option><option value="unsure">不确定</option><option value="declined">不愿回答</option>
    </select></label>}
    {reversed&&<p role="alert">最长可能时长不能小于最短可能时长，请检查你的回答。</p>}
    {Number.isFinite(large)&&large>max&&<p role="alert">最长可能时长超出可输入范围。</p>}
    <div className="hero-actions">
      {onBack&&<button type="button" className="button secondary" onClick={onBack}>返回上一项</button>}
      <button className="button primary" disabled={!valid}>确认并继续<ArrowRight size={18}/></button>
    </div>
  </form>
}

export function Estimates({ activities, method, order, allowMissing, maximum, subjectiveOnly, checkpoint, saved, onDone }: {
  activities:Step[];method?: Step['estimation_method'];order?: Step['estimation_order'];allowMissing?:boolean;maximum?:number;subjectiveOnly:boolean;
  saved?:{times:Record<string,number>;ratings:Response[];intervals?:Record<string,EstimateInterval>};
  checkpoint:(value:{times:Record<string,number>;ratings:Response[];intervals?:Record<string,EstimateInterval>})=>void;
  onDone:(value:Result['estimates'])=>void
}) {
  const [times,setTimes]=useState<Record<string,number>>(saved?.times??{})
  const [ratings,setRatings]=useState<Response[]>(saved?.ratings??[])
  const ordered=order==='reading_first'||order==='video_first'?[...activities].sort((a,b)=>{
    const preferred=order==='reading_first'?'reading_exposure':'video_exposure'
    return Number(b.type===preferred)-Number(a.type===preferred)
  }):activities
  const ids=ordered.map(activity=>activity.id)
  const [intervals,setIntervals]=useState<Record<string,EstimateInterval>>(saved?.intervals??{})
  const [revisit,setRevisit]=useState<number>()
  const next=ids.findIndex(id=>!intervals[id])
  const active=revisit??next
  if(!subjectiveOnly&&method==='interval_v1'&&active>=0)return <IntervalInput key={ids[active]}
    label={ordered[active].type==='reading_exposure'?'阅读':'短视频'} max={maximum??14400000}
    saved={intervals[ids[active]]} allowMissing={allowMissing} onBack={active>0?()=>setRevisit(active-1):undefined}
    onDone={answer=>{
      const updated={...intervals,[ids[active]]:answer}
      setIntervals(updated);setRevisit(revisit!==undefined&&revisit+1<ids.length?revisit+1:undefined)
      checkpoint({times,ratings,intervals:updated})
    }}/>
  const index=ids.findIndex(id=>times[id]===undefined)
  if (!subjectiveOnly && method!=='interval_v1' && index>=0) return <TimeInput key={ids[index]} max={maximum}
    title={ids.length===1?'你觉得刚才的活动持续了多久？':`你觉得第 ${index+1} 项活动持续了多久？`}
    onTime={value=>{const updated={...times,[ids[index]]:value};setTimes(updated);checkpoint({times:updated,ratings})}}/>
  const dimensions=[['passage','时间给你的感觉是怎样流逝的？','非常慢','非常快'],['interest','这项活动有多有趣？','非常无聊','非常有趣'],['engagement','你有多投入？','完全没有投入','非常投入']]
  const items:Question[]=ids.flatMap((id,i)=>dimensions.map(([key,text,low,high])=>({
    id:id+'__'+key,version:1,text:(ids.length>1?`第 ${i+1} 项活动 · `:'')+text,type:'scale5' as const,
    options:Array.from({length:5},(_,j)=>({id:String(j+1),label:j===0?`1 · ${low}`:j===4?`5 · ${high}`:String(j+1)})),
  })))
  items.push({id:'expected',version:1,text:'在活动过程中，你是否已预料到会被问活动持续时间？',type:'single',
    options:[{id:'yes',label:'是'},{id:'no',label:'否'},{id:'unsure',label:'不确定'},{id:'declined',label:'不愿回答'}]})
  return <Questions questions={items} seed="estimation" saved={ratings} onCheckpoint={updated=>{setRatings(updated);checkpoint({times,ratings:updated,intervals})}} onDone={answers=>{
    const value=(id:string)=>answers.find(row=>row.question_id===id)?.option_ids?.[0]
    const rating=(id:string)=>value(id)===undefined?undefined:Number(value(id))
    onDone(ids.map(id=>({step_id:id,...intervals[id],estimated_ms:times[id],passage:rating(id+'__passage'),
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
