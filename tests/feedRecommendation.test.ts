import { describe, expect, it } from 'vitest'
import { FeedRecommendation } from '../src/core/feedRecommendation'
import type { Video } from '../src/core/types'

const clips: Video[] = ['山景', '工艺', '运动', '手工', '山景'].map((category, index) => ({
  id: String(index), title: category, provider: 'development', version: 1, category,
}))

describe('FeedRecommendation', () => {
  it('uses completed watches and fast skips to rank an unseen slot without replacing the prepared neighbor', () => {
    const watched = new FeedRecommendation(clips, false)
    const skipped = new FeedRecommendation(clips, false)
    watched.record(0, 10_000, 10_000, true, false)
    skipped.record(0, 500, 10_000, false, true)
    expect(watched.order).toEqual([0, 1])
    watched.prepareNext(1)
    skipped.prepareNext(1)
    expect(watched.order).toEqual([0, 1, 4])
    expect(skipped.order).toEqual([0, 1, 2])
    watched.prepareNext(0)
    expect(watched.order).toEqual([0, 1, 4])
  })

  it('avoids duplicates until a cycle is exhausted and honors the repeat setting', () => {
    for (const repeat of [false, true]) {
      const model = new FeedRecommendation(clips, repeat)
      for (let index = 1; index < 9; index++) model.prepareNext(index)
      expect(new Set(model.order.slice(0, 5)).size).toBe(5)
      expect(model.order).toHaveLength(repeat ? 10 : 5)
      if (repeat) {
        expect(new Set(model.order.slice(5)).size).toBe(5)
        expect(model.order[4]).not.toBe(model.order[5])
      }
    }
  })
})
