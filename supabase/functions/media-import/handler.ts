type Json = Record<string, unknown>
type Environment = (name: string) => string | undefined

const MAX_BYTES = 50 * 1024 * 1024
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

function json(status: number, body: Json) {
  return Response.json(body, { status, headers: CORS })
}

class ImportError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function videoUrl(input: unknown) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error()
  const url = new URL(input)
  if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error()
  const accepted =
    (['www.douyin.com', 'douyin.com'].includes(url.hostname) && /^\/video\/\d+\/?$/.test(url.pathname)) ||
    (['www.tiktok.com', 'tiktok.com'].includes(url.hostname) && /^\/@[\w.-]+\/video\/\d+\/?$/.test(url.pathname)) ||
    (['www.bilibili.com', 'bilibili.com'].includes(url.hostname) && /^\/video\/(BV[\w]+|av\d+)\/?$/.test(url.pathname))
  if (!accepted) throw new Error()
  const part = url.hostname.endsWith('bilibili.com') ? url.searchParams.get('p') : null
  url.search = part && /^\d{1,4}$/.test(part) ? '?p=' + part : ''
  url.hash = ''
  return url.href
}

async function signedJob(secret: string, owner: string, study: string, state: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  const content = new TextEncoder().encode('testa-media-import/v1:' + owner + ':' + study + ':' + state)
  return { key, content }
}

async function issueJob(secret: string, owner: string, study: string, id: string) {
  const state = id + '.' + (Date.now() + 15 * 60 * 1000)
  const { key, content } = await signedJob(secret, owner, study, state)
  const signature = await crypto.subtle.sign('HMAC', key, content)
  return state + '.' + btoa(String.fromCharCode(...new Uint8Array(signature)))
}

async function readJob(secret: string, owner: string, study: string, token: unknown) {
  if (typeof token !== 'string' || token.length > 128) throw new ImportError(400, '导入任务无效或已过期。')
  const [id, expires, signature, extra] = token.split('.')
  if (extra !== undefined || !ID.test(id) || !/^\d{13}$/.test(expires) ||
      !/^[A-Za-z0-9+/]{43}=$/.test(signature) || Number(expires) < Date.now())
    throw new ImportError(400, '导入任务无效或已过期。')
  const { key, content } = await signedJob(secret, owner, study, id + '.' + expires)
  const valid = await crypto.subtle.verify('HMAC', key, Uint8Array.from(atob(signature), char => char.charCodeAt(0)), content)
  if (!valid) throw new ImportError(403, '当前账号无权访问该导入任务。')
  return id
}

export function createMediaImportHandler(env: Environment, requestFetch: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (request.method !== 'POST') return json(405, { message: '请使用 POST。' })
    const authorization = request.headers.get('authorization')
    if (!authorization?.startsWith('Bearer ')) return json(401, { message: '请先使用研究者账号登录。' })
    try {
      const body = await request.json().catch(() => null) as Json | null
      if (!body || typeof body.study !== 'string' || !ID.test(body.study) || !['start', 'poll'].includes(String(body.action)))
        throw new ImportError(400, '无效的导入请求。')
      const study = body.study
      const supabaseUrl = env('SUPABASE_URL')
      const apikey = env('SUPABASE_ANON_KEY')
      if (!supabaseUrl || !apikey) throw new ImportError(503, '暂时无法验证研究者身份。')
      const headers = { apikey, authorization, 'Content-Type': 'application/json' }
      const user = await requestFetch(supabaseUrl + '/auth/v1/user', { headers, signal: AbortSignal.timeout(8000) })
      if (!user.ok) throw new ImportError(401, '请先使用研究者账号登录。')
      const identity = await user.json()
      if (typeof identity.id !== 'string' || identity.is_anonymous) throw new ImportError(403, '请使用研究者账号。')
      const access = await requestFetch(supabaseUrl + '/rest/v1/rpc/tg_can', {
        method: 'POST', body: JSON.stringify({ study }), headers, signal: AbortSignal.timeout(8000),
      })
      if (!access.ok || await access.json() !== true) throw new ImportError(403, '当前账号无权导入该项目的素材。')

      const upstream = env('DTK_BASE_URL')
      const key = env('DTK_API_KEY')
      if (!upstream || !key) throw new ImportError(503, '作品导入服务尚未配置，请联系管理员。也可以直接上传授权视频。')
      const base = new URL(upstream)
      if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash)
        throw new ImportError(503, '作品导入服务地址配置无效。')
      async function call(path: string, payload?: Json, timeout = 12000) {
        const response = await requestFetch(new URL(path, base), {
          method: payload ? 'POST' : 'GET',
          headers: { 'X-API-Key': key!, 'Content-Type': 'application/json' },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
          redirect: 'error',
          signal: AbortSignal.timeout(timeout),
        })
        if (response.status === 429) throw new ImportError(429, '导入服务请求过多，请稍后重试。')
        if (response.status === 401 || response.status === 403 || response.status === 501)
          throw new ImportError(503, '作品导入服务的密钥权限或下载组件尚未配置。')
        return response
      }
      async function data(path: string, payload?: Json): Promise<Json> {
        const response = await call(path, payload)
        const envelope = await response.json().catch(() => null)
        if (!response.ok || envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object')
          throw new ImportError(502, '作品导入服务暂时无法完成请求。请确认链接可访问后重试。')
        return envelope.data
      }

      if (body.action === 'start') {
        if (body.authorized !== true) throw new ImportError(400, '请确认已取得作品的导入与研究使用授权。')
        let url: string
        try { url = videoUrl(body.url) }
        catch { throw new ImportError(400, '请粘贴抖音、TikTok 或 B 站的完整视频作品链接。分享短链接请先打开再复制地址。') }
        const job = await data('/api/v1/downloads', { url, skip_existing: true })
        if (typeof job.download_id !== 'string' || !ID.test(job.download_id))
          throw new ImportError(502, '导入服务返回了无效的任务编号。')
        return json(202, { token: await issueJob(key, identity.id, study, job.download_id) })
      }

      const id = await readJob(key, identity.id, study, body.token)
      const path = '/api/v1/downloads/' + id
      const job = await data(path)
      if (job.state === 'queued' || job.state === 'running') return json(202, { state: job.state })
      if (job.on_disk === false || (job.state !== 'done' && job.state !== 'partial'))
        throw new ImportError(422, '作品文件下载失败或已过期。请确认作品可以正常访问后重试。')
      const file = Array.isArray(job.files) && job.files.find(file => file?.state === 'done' && file.kind === 'video' &&
        typeof file.name === 'string' && /^[\w.-]+\.mp4$/i.test(file.name))
      if (!file) throw new ImportError(422, '没有可导入的 MP4 视频。请确认链接指向视频作品。')
      if (!Number.isInteger(file.bytes) || file.bytes <= 0 || file.bytes > MAX_BYTES)
        throw new ImportError(422, '导入仅支持 50 MiB 以内的单条 MP4 视频。')
      const media = await call(path + '/files/' + encodeURIComponent(file.name), undefined, 60000)
      if (!media.ok || !media.body || Number(media.headers.get('content-length')) !== file.bytes)
        throw new ImportError(502, '视频文件传输失败，请重试。')
      let bytes = 0
      const limit = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength
          if (bytes > file.bytes) controller.error(new Error('Invalid media length'))
          else controller.enqueue(chunk)
        },
        flush() {
          if (bytes !== file.bytes) throw new Error('Incomplete media')
        },
      })
      return new Response(media.body.pipeThrough(limit), {
        headers: { ...CORS, 'Content-Type': 'application/octet-stream' },
      })
    } catch (error) {
      if (error instanceof ImportError) return json(error.status, { message: error.message })
      return json(502, { message: '作品导入暂时不可用，请稍后重试。' })
    }
  }
}
