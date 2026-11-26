export function calibration(target: number, actual: number) {
  return {
    signed_error_ms: actual - target,
    signed_relative_error: target > 0 ? (actual - target) / target : null,
    absolute_relative_error: target > 0 ? Math.abs(actual - target) / target : null,
  }
}
export function estimation(actual: number, estimated: number) {
  return { estimation_ratio: actual > 0 ? estimated / actual : null, ...calibration(actual, estimated) }
}
export function prediction(expected: number, completedActual: number | null) {
  return { signed_prediction_gap_ms: completedActual === null ? null : completedActual - expected }
}
export function stopping(planned: number, actual: number, reason: string, tolerance: number) {
  const gap = actual - planned
  return { signed_stop_gap_ms: gap, overrun_ms: Math.max(0, gap), absolute_stop_gap_ms: Math.abs(gap),
    on_plan_stop: ['voluntary_stop', 'anchor_stop'].includes(reason) && Math.abs(gap) <= tolerance }
}
export function describe(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  const n = sorted.length
  if (!n) return null
  const average = sorted.reduce((a, b) => a + b, 0) / n
  const quantile = (p: number) => {
    const index = (n - 1) * p
    return sorted[Math.floor(index)] + (sorted[Math.ceil(index)] - sorted[Math.floor(index)]) * (index % 1)
  }
  const sd = n > 1 ? Math.sqrt(sorted.reduce((sum, value) => sum + (value - average) ** 2, 0) / (n - 1)) : null
  return { n, average, median: quantile(.5), sd, q1: quantile(.25), q3: quantile(.75) }
}
export function pearson(pairs: [number, number][]) {
  const usable = pairs.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  const n = usable.length
  if (n < 3) return { n, r: null }
  const averageX = usable.reduce((sum, [x]) => sum + x, 0) / n
  const averageY = usable.reduce((sum, [, y]) => sum + y, 0) / n
  const covariance = usable.reduce((sum, [x, y]) => sum + (x - averageX) * (y - averageY), 0)
  const deviation = Math.sqrt(usable.reduce((sum, [x]) => sum + (x - averageX) ** 2, 0) *
    usable.reduce((sum, [,y]) => sum + (y - averageY) ** 2, 0))
  return { n, r: deviation ? covariance / deviation : null }
}
