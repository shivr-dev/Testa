import type { EstimateInterval, Result, Response, Session, StudyEvent, TimingSegment, TrialSubmission } from '../core/types'

export interface Draft {
  key: string
  trial: string
  index: number
  started_at: string
  sequence: number
  segment?: TimingSegment
  responses?: Response[]
  estimation?: { times:Record<string,number>; ratings:Response[]; intervals?:Record<string,EstimateInterval> }
  result?: Result
  running: boolean
}
export type Outbox =
  { id: string; session: string; created: number; kind: 'event'; value: StudyEvent } |
  { id: string; session: string; created: number; kind: 'trial'; value: TrialSubmission } |
  { id: string; session: string; created: number; kind: 'withdraw'; value: boolean }

const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('timegap-v1', 2)
  req.onupgradeneeded = () => {
    if (!req.result.objectStoreNames.contains('sessions')) {
      req.result.createObjectStore('sessions', { keyPath:'id' })
      req.result.createObjectStore('drafts', { keyPath:'key' })
      const queue = req.result.createObjectStore('outbox', { keyPath:'id' })
      queue.createIndex('session', 'session')
    }
    req.result.createObjectStore('local_records', { keyPath:'id' })
  }
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
async function transaction<T>(name: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode)
      const req = run(tx.objectStore(name))
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error ?? req.error)
      tx.onerror = () => reject(tx.error ?? req.error)
    })
  } finally { db.close() }
}
export const saveSession = (value: Session) => transaction('sessions','readwrite',store => store.put(value))
export const sessions = () => transaction<Session[]>('sessions','readonly',store => store.getAll())
export const getSession = (id: string) => transaction<Session | undefined>('sessions','readonly',store => store.get(id))
export const saveDraft = (value: Draft) => transaction('drafts','readwrite',store => store.put(value))
export const getDraft = (key: string) => transaction<Draft | undefined>('drafts','readonly',store => store.get(key))
export const deleteDraft = (key: string) => transaction('drafts','readwrite',store => store.delete(key))
export const enqueue = (item: Outbox) => transaction('outbox','readwrite',store => store.put(item))
export const outbox = (id: string) => transaction<Outbox[]>('outbox','readonly',store => store.index('session').getAll(id))
export const deleteItem = (id: string) => transaction('outbox','readwrite',store => store.delete(id))

export const saveLocalRecord = (value: StudyEvent | TrialSubmission) =>
  transaction('local_records','readwrite',store => store.put(value))
