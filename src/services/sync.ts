import type { Session } from '../core/types'
import { sendEvents, sendTrial, withdraw } from './backend'
import { deleteItem, outbox, saveSession } from './local'

const inFlight = new Map<string, Promise<Session | undefined>>()
export function syncSession(id: string) {
  const current = inFlight.get(id)
  if (current) return current
  const work = flush(id).finally(() => { inFlight.delete(id) })
  inFlight.set(id, work)
  return work
}
async function flush(id: string) {
  if (!navigator.onLine) throw new Error('网络已断开。')
  const queue = (await outbox(id)).sort((a,b) => a.created - b.created)
  let latest: Session | undefined
  const events = queue.filter(item => item.kind === 'event')
  for (let start = 0; start < events.length; start += 60) {
    const batch = events.slice(start,start+60)
    await sendEvents(id, batch.map(item => item.value))
    await Promise.all(batch.map(item => deleteItem(item.id)))
  }
  for (const item of queue) {
    if (item.kind === 'event') continue
    latest = item.kind === 'trial' ? await sendTrial(item.value) : await withdraw(id,item.value)
    await saveSession(latest)
    await deleteItem(item.id)
  }
  return latest
}
