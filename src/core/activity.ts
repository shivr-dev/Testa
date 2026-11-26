import type { Result, Step } from './types'

export interface ActivityCapabilities {
  interactionEvents: boolean
  pause: boolean
  resume: boolean
  objectiveCompletion: boolean
  fixedExposure: boolean
}
export interface ActivityContext {
  mount: HTMLElement
  step: Step
  emit(type: string, payload?: Record<string, string | number | boolean | null>): void
  complete(reason: Result['reason']): void
}
export interface ActivityAdapter {
  id: string
  version: string
  capabilities: ActivityCapabilities
  prepare(context: ActivityContext): Promise<void>
  start(): Promise<void>
  pause(reason: string): Promise<void>
  resume(): Promise<void>
  stop(reason: Result['reason']): Promise<Result>
  dispose(): Promise<void>
}

// Technical harness for exercising the lifecycle and objective-completion callback.
export function developmentAdapter(): ActivityAdapter {
  let context: ActivityContext | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let remaining = 0
  let started = 0
  let trigger: HTMLButtonElement | undefined
  const launch = () => {
    started = performance.now()
    if (context?.step.type === 'interactive_activity') timer = setTimeout(() => context?.complete('fixed_exposure'), remaining)
    if (trigger) trigger.disabled = false
  }
  return {
    id:'development-check', version:'1', capabilities:{ interactionEvents:true, pause:true, resume:true, objectiveCompletion:true, fixedExposure:true },
    async prepare(value) {
      context = value
      remaining = value.step.fixed_ms ?? 1200
      value.mount.textContent = '仅供开发验证 · Activity Adapter'
      if (value.step.type === 'task_execution') {
        trigger = document.createElement('button')
        trigger.textContent = '触发完成回调'
        trigger.className = 'button secondary'
        trigger.disabled = true
        trigger.onclick = () => { value.emit('adapter_callback'); value.complete('completed') }
        value.mount.append(trigger)
      }
    },
    async start() { launch() },
    async pause() {
      clearTimeout(timer)
      remaining = Math.max(0, remaining - (performance.now() - started))
      if (trigger) trigger.disabled = true
    },
    async resume() { launch() },
    async stop(reason) { clearTimeout(timer); return { reason } },
    async dispose() { clearTimeout(timer); context?.mount.replaceChildren(); context = undefined },
  }
}
