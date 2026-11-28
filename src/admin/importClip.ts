import { FunctionsHttpError } from '@supabase/supabase-js'
import { backend } from '../services/backend'

async function requestImport<T>(body: Record<string, unknown>, signal: AbortSignal) {
  const result = await backend().functions.invoke<T>('media-import', { body, signal })
  if (result.error instanceof FunctionsHttpError) {
    const details = await result.error.context.json().catch(() => null)
    throw new Error(details?.message ?? '作品导入服务暂时不可用。')
  }
  if (result.error) throw result.error
  return result.data
}

export async function importClip(study: string, url: string, authorized: boolean, signal: AbortSignal, status: (copy: string) => void) {
  status('正在提交作品链接…')
  const job = await requestImport<{token:string}>({ action:'start', study, url, authorized }, signal)
  if (!job?.token) throw new Error('作品导入服务未返回任务编号。')
  status('正在等待作品文件…')
  for (let i = 0; i < 32; i++) {
    await new Promise(resolve => setTimeout(resolve, i < 8 ? 2000 : 4000))
    signal.throwIfAborted()
    const result = await requestImport<Blob | {state:string}>({ action:'poll', study, token:job.token }, signal)
    if (result instanceof Blob) return new File([result], 'imported-video.mp4', {type:'video/mp4'})
  }
  throw new Error('作品仍在处理，请稍后重新提交链接。已下载的作品可复用。')
}
