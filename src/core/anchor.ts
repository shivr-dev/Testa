import type { AnchorConfig, Result } from './types'

export class TimeAnchor {
  private state: NonNullable<Result['anchor']> = {
    eligible_ms: null, trigger_ms: null, boundary: null, response: null, response_ms: null,
  }
  private displayAt: number | null = null
  private expired = false

  constructor(private config?: AnchorConfig) {}

  tick(elapsed: number) {
    if (!this.config || this.expired || this.state.trigger_ms !== null) return null
    if (elapsed > Math.min(this.config.end_ms, this.config.start_ms + this.config.wait_ms)) {
      this.expired = true
      return 'anchor_not_triggered'
    }
    if (elapsed >= this.config.start_ms && this.state.eligible_ms === null) {
      this.state.eligible_ms = elapsed
      return 'anchor_eligible'
    }
    return null
  }

  boundary(kind: 'next' | 'ended', elapsed: number, now: number) {
    if (!this.config || this.expired || this.state.trigger_ms !== null ||
        !this.config.boundaries.includes(kind) || elapsed < this.config.start_ms ||
        elapsed > Math.min(this.config.end_ms, this.config.start_ms + this.config.wait_ms)) return false
    this.state.eligible_ms ??= elapsed
    this.state.trigger_ms = elapsed
    this.state.boundary = kind
    this.displayAt = now
    return true
  }

  respond(response: string, now: number) {
    if (this.displayAt === null || this.state.response !== null) return
    this.state.response = response
    this.state.response_ms = Math.max(0, now - this.displayAt)
  }

  result() { return this.config ? { ...this.state } : undefined }
}
