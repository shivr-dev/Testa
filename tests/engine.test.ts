import { describe, expect, it } from 'vitest'
import { TimingEngine, aggregate } from '../src/core/timing'
import { calibration, describe as summary, estimation, pearson, prediction, stopping } from '../src/core/metrics'
import { TimeAnchor } from '../src/core/anchor'
import { blankDefinition, demoDefinition } from '../src/core/templates'
import { issuesInQuestions, orderedSteps, validateDefinition } from '../src/core/protocol'
import { transition } from '../src/core/state'
import { csv } from '../src/admin/export'

const timer = () => {
  let time = 300
  const clock = new TimingEngine({ origin:720000, now:()=>time })
  return {clock,advance:(ms:number)=>{time+=ms}}
}
describe('monotonic timing',()=>{
  it('measures delayed ticks, pauses, foreground, buffering, and confirmed media',()=>{
    const {clock,advance}=timer()
    clock.start()
    advance(1001);clock.creditMedia(900)
    clock.pause();advance(400)
    clock.resume();advance(100);clock.pause();advance(200)
    clock.mark('buffering');advance(300)
    clock.mark('active',false);advance(1203);clock.creditMedia(1000)
    clock.mark('active',true);advance(700);clock.creditMedia(2000)
    const segment=clock.stop('finished')
    expect(segment).toMatchObject({elapsed_ms:3904,foreground_ms:2701,hidden_ms:1203,paused_ms:600,buffering_ms:300,active_ms:1801,effective_ms:1801})
    advance(10000)
    expect(clock.stop('repeat')).toBe(segment)
  })
  it('uses independent origins and keeps interruptions unknown',()=>{
    const first=timer(),second=timer()
    first.clock.start();first.advance(1234)
    const breakPoint=first.clock.checkpoint('reload',true)
    second.clock.start();second.advance(987)
    const segment=second.clock.stop('finished')
    expect(breakPoint.unknown_gap).toBe(true)
    expect(breakPoint.id).not.toBe(segment.id)
    expect(aggregate([breakPoint,segment]).elapsed_ms).toBe(2221)
  })
  it('rejects stop before start and duplicate starts',()=>{
    const {clock}=timer()
    expect(()=>clock.stop('invalid')).toThrow()
    clock.start()
    expect(()=>clock.start()).toThrow()
  })
  it('is independent of civil clock changes and measures intervention separately',()=>{
    const {clock,advance}=timer()
    const now=Date.now
    try {
      Date.now=()=>10
      clock.start();advance(15)
      Date.now=()=>8_900_000
      clock.mark('intervention');advance(135);clock.resume();advance(50)
      expect(clock.stop('done')).toMatchObject({elapsed_ms:200,intervention_ms:135,active_ms:65})
    } finally {Date.now=now}
  })
})
describe('scientific formulas',()=>{
  it('matches specified calibration, estimation, prediction, and voluntary stopping cases',()=>{
    expect(calibration(60000,75000)).toEqual({signed_error_ms:15000,signed_relative_error:.25,absolute_relative_error:.25})
    expect(estimation(240000,180000)).toEqual({estimation_ratio:.75,signed_error_ms:-60000,signed_relative_error:-.25,absolute_relative_error:.25})
    expect(prediction(60000,90000).signed_prediction_gap_ms).toBe(30000)
    expect(prediction(60000,null).signed_prediction_gap_ms).toBeNull()
    expect(stopping(120000,155000,'voluntary_stop',0).overrun_ms).toBe(35000)
    expect(stopping(120000,100000,'voluntary_stop',0)).toMatchObject({signed_stop_gap_ms:-20000,overrun_ms:0})
    expect(stopping(120000,120000,'safety_cap',3000).on_plan_stop).toBe(false)
    expect(estimation(0,100).estimation_ratio).toBeNull()
    expect(summary([])).toBeNull()
    expect(summary([1,2,3,4])).toMatchObject({n:4,median:2.5,q1:1.75,q3:3.25})
    expect(pearson([[1,2],[2,4],[3,6],[NaN,2]])).toEqual({n:3,r:1})
  })
})
describe('TimeAnchor and protocol checks',()=>{
  const config={start_ms:100,end_ms:300,wait_ms:150,boundaries:['next' as const,'ended' as const],fallback:'none' as const,copy:'提示'}
  it('waits for a valid boundary and shows once',()=>{
    const anchor=new TimeAnchor(config)
    expect(anchor.boundary('next',90,400)).toBe(false)
    expect(anchor.tick(100)).toBe('anchor_eligible')
    expect(anchor.result()?.trigger_ms).toBeNull()
    expect(anchor.boundary('ended',120,500)).toBe(true)
    anchor.respond('continue',620)
    expect(anchor.boundary('next',130,700)).toBe(false)
    expect(anchor.result()).toMatchObject({eligible_ms:100,trigger_ms:120,boundary:'ended',response:'continue',response_ms:120})
  })
  it('keeps ordinary unexposed and misses expired windows',()=>{
    expect(new TimeAnchor().boundary('next',150,300)).toBe(false)
    const anchor=new TimeAnchor(config)
    anchor.tick(100)
    expect(anchor.tick(275)).toBe('anchor_not_triggered')
    expect(anchor.boundary('next',275,500)).toBe(false)
    expect(anchor.result()?.trigger_ms).toBeNull()
  })
  it('rejects early estimation, unhardened assignments and test adapters in live environments',()=>{
    const def=demoDefinition('pair')
    expect(validateDefinition(def,'development')).toEqual([])
    expect(validateDefinition(def,'formal').length).toBeGreaterThan(0)
    expect(validateDefinition(def,'pilot').some(x=>x.includes('适配器'))).toBe(true)
    def.steps.unshift(def.steps.splice(def.steps.findIndex(x=>x.type==='time_estimation'),1)[0])
    expect(validateDefinition(def,'development').some(x=>x.includes('前置'))).toBe(true)
    expect(validateDefinition(blankDefinition(),'formal').length).toBeGreaterThan(2)
  })
  it('counterbalances before the same estimation step and rejects illegal transitions',()=>{
    const def=demoDefinition('pair')
    const steps=orderedSteps(def,{main_group:null,activity_order:'BA',intervention_order:null,playlist_order:null,algorithm_version:'test'})
    expect(steps.slice(0,2).map(s=>s.id)).toEqual(['test-activity','feed'])
    expect(transition('RUNNING','PAUSED')).toBe('PAUSED')
    expect(()=>transition('NOT_STARTED','COMPLETED')).toThrow()
  })
  it('rejects future branch dependencies and neutralizes spreadsheet formulas',()=>{
    expect(issuesInQuestions([{id:'q1',version:1,text:'问题',type:'text',when:{question:'future',equals:'yes'}}])).toEqual(['q1'])
    expect(csv(['value'],[{value:' =1+2'},{value:null},{value:-20},{value:'@sum(1)'}])).toBe('\uFEFF"value"\r\n"\' =1+2"\r\n""\r\n"-20"\r\n"\'@sum(1)"\r\n')
  })
})
