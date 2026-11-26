export type Phase = 'NOT_STARTED' | 'INSTRUCTIONS' | 'LOADING_RESOURCES' | 'READY' | 'RUNNING' |
  'PAUSED' | 'INTERRUPTED' | 'RECOVERING' | 'COMPLETED' | 'ABORTED' | 'INVALID' | 'AWAITING_SYNC'

const allowed: Record<Phase, Phase[]> = {
  NOT_STARTED: ['INSTRUCTIONS', 'RECOVERING', 'ABORTED'],
  INSTRUCTIONS: ['LOADING_RESOURCES', 'READY', 'RECOVERING', 'ABORTED'],
  LOADING_RESOURCES: ['READY', 'INTERRUPTED', 'ABORTED'],
  READY: ['RUNNING', 'ABORTED'],
  RUNNING: ['PAUSED', 'INTERRUPTED', 'AWAITING_SYNC', 'ABORTED', 'INVALID'],
  PAUSED: ['RUNNING', 'INTERRUPTED', 'AWAITING_SYNC', 'ABORTED'],
  INTERRUPTED: ['RECOVERING', 'AWAITING_SYNC', 'ABORTED', 'INVALID'],
  RECOVERING: ['INSTRUCTIONS', 'INTERRUPTED', 'AWAITING_SYNC', 'INVALID', 'ABORTED'],
  AWAITING_SYNC: ['COMPLETED', 'INVALID'],
  COMPLETED: [], ABORTED: [], INVALID: [],
}
export function transition(current: Phase, next: Phase): Phase {
  if (current !== next && !allowed[current].includes(next)) throw new Error(`Invalid transition ${current} → ${next}`)
  return next
}
