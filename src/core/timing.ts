import type { TimingSegment, TimingSummary } from './types'

export interface Clock { now(): number; origin: number }
const browserClock: Clock = { now: () => performance.now(), get origin() { return performance.timeOrigin } }
export const zeroTiming = (): TimingSummary => ({
  elapsed_ms: 0, foreground_ms: 0, active_ms: 0, effective_ms: 0, buffering_ms: 0,
  paused_ms: 0, hidden_ms: 0, loading_ms: 0, intervention_ms: 0,
})
export const aggregate = (segments: TimingSummary[]) => segments.reduce((sum, value) => {
  for (const key of Object.keys(sum) as (keyof TimingSummary)[]) sum[key] += value[key]
  return sum
}, zeroTiming())

type Mode = 'active' | 'paused' | 'buffering' | 'loading' | 'intervention'
export class TimingEngine {
  private startAt: number | null = null
  private last = 0
  private totals = zeroTiming()
  private mode: Mode = 'active'
  private visible = true
  private stopped?: TimingSegment
  private listeners = new Set<(value: TimingSummary) => void>()
  private id = crypto.randomUUID()

  constructor(private clock: Clock = browserClock) {}

  start(visible = true, mode: Mode = 'active') {
    if (this.startAt !== null) throw new Error('Clock already started')
    this.startAt = this.last = this.clock.now()
    this.visible = visible
    this.mode = mode
  }

  private advance(now: number, totals: TimingSummary) {
    const gap = Math.max(0, now - this.last)
    totals.elapsed_ms += gap
    if (this.visible) totals.foreground_ms += gap
    else totals.hidden_ms += gap
    if (this.mode === 'active' && this.visible) totals.active_ms += gap
    if (this.mode !== 'active') totals[`${this.mode}_ms`] += gap
    return totals
  }

  private update() {
    if (this.startAt === null || this.stopped) return
    const now = this.clock.now()
    this.advance(now, this.totals)
    this.last = Math.max(this.last, now)
  }

  mark(mode?: Mode, visible = this.visible) {
    this.update()
    if (mode) this.mode = mode
    this.visible = visible
    for (const listener of this.listeners) listener(this.getElapsed())
  }

  pause() { this.mark('paused') }
  resume() { this.mark('active') }

  // Credit media only once frames/time updates confirm actual forward progress.
  creditMedia(ms: number) {
    if (this.startAt === null || this.stopped || !this.visible || this.mode !== 'active') return
    this.update()
    this.totals.effective_ms += Math.min(Math.max(0, ms), Math.max(0, this.totals.active_ms - this.totals.effective_ms))
  }

  getElapsed() {
    if (this.stopped) return this.totals
    return this.startAt === null ? zeroTiming() : this.advance(this.clock.now(), { ...this.totals })
  }

  getActiveElapsed() { return this.getElapsed().active_ms }
  getForegroundElapsed() { return this.getElapsed().foreground_ms }

  checkpoint(reason = 'checkpoint', unknown = false): TimingSegment {
    return this.stopped ?? {
      ...this.getElapsed(), id: this.id, local_time_origin: this.clock.origin,
      monotonic_start: this.startAt ?? 0, monotonic_end: Math.max(this.last, this.clock.now()),
      unknown_gap: unknown, end_reason: reason,
    }
  }

  stop(reason: string) {
    if (this.startAt === null) throw new Error('Clock has not started')
    if (this.stopped) return this.stopped
    this.update()
    this.stopped={
      ...this.totals,id:this.id,local_time_origin:this.clock.origin,monotonic_start:this.startAt,
      monotonic_end:this.last,unknown_gap:false,end_reason:reason,
    }
    return this.stopped
  }

  getSegmentSummary() { return this.checkpoint() }

  subscribe(listener: (value: TimingSummary) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
