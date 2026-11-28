import type { Video } from './types'

interface WatchSignal {
  item: number
  weight: number
}

const topic = (video: Video) => video.category?.trim().normalize('NFKC').toLowerCase() || null
const HISTORY_SIZE = 16

export class FeedRecommendation {
  readonly order: number[] = [0]
  private readonly signals: WatchSignal[] = []

  constructor(private readonly clips: Video[], private readonly repeat: boolean) {
    this.prepareNext(0)
  }

  record(page: number, watchedMs: number, durationMs: number, finished: boolean, skipped: boolean) {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return
    const fraction = Math.min(1, Math.max(0, watchedMs / durationMs))
    const weight = finished ? 1 : skipped && watchedMs < 1500 && fraction < .4 ? -1 : fraction * 1.6 - .45
    this.signals.push({ item: this.order[page], weight })
    if (this.signals.length > HISTORY_SIZE) this.signals.shift()
  }

  // A prepared neighbor keeps its slot while the user can see or drag it.
  prepareNext(page: number) {
    if (this.order.length > page + 1 || (this.order.length >= this.clips.length && !this.repeat) || this.clips.length < 2) return
    const cycleOffset = this.order.length % this.clips.length
    const used = new Set(this.order.slice(this.order.length - cycleOffset))
    used.add(this.order.at(-1)!)
    const lastTopic = topic(this.clips[this.order.at(-1)!])
    const explore = this.order.length % 3 === 0
    const candidates = this.clips.flatMap((_, index) => used.has(index) ? [] : [index])
    let best = candidates[0]
    let bestScore = -Infinity
    for (const index of candidates) {
      const category = topic(this.clips[index])
      let score = (category && category === lastTopic ? -.15 : 0)
      let evidence = 0
      let affinity = 0
      for (const [offset, signal] of this.signals.entries()) {
        const sameItem = signal.item === index
        if (!sameItem && (!category || topic(this.clips[signal.item]) !== category)) continue
        const recency = .85 ** (this.signals.length - offset - 1)
        const similarity = sameItem ? 1 : .7
        evidence += recency * similarity
        affinity += signal.weight * recency * similarity
      }
      score += explore ? -.45 * evidence : affinity / (1 + evidence)
      if (score > bestScore) {
        best = index
        bestScore = score
      }
    }
    this.order.push(best)
  }
}
