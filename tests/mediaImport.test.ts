import { expect, it, vi } from 'vitest'
import { createMediaImportHandler } from '../supabase/functions/media-import/handler'

const study = '702e8932-f65a-4a5b-8016-52ed38f46925'
const upstreamId = 'c6785550-b2c0-48b6-9e31-51c8b6303832'
const keys: Record<string,string> = {
  SUPABASE_URL: 'https://supabase.example',
  SUPABASE_ANON_KEY: 'publishable-fixture',
  DTK_BASE_URL: 'https://dtk.example',
  DTK_API_KEY: 'backend-fixture',
}
const envelope = (data: unknown, status = 200) => Response.json({success:true, data}, {status})
function post(body: object, user = 'researcher-a') {
  return new Request('https://supabase.example/functions/v1/media-import', {
    method:'POST', headers:{authorization:'Bearer '+user, 'content-type':'application/json'}, body: JSON.stringify({study, ...body}),
  })
}

it('queues a canonical link, bounds the download, and binds the file job to the researcher and study', async () => {
  let ready = false
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname === '/auth/v1/user') return Response.json({id:new Headers(options?.headers).get('authorization')!.slice(7)})
    if (url.pathname === '/rest/v1/rpc/tg_can') return Response.json(true)
    expect(url.origin).toBe('https://dtk.example')
    expect(new Headers(options?.headers).get('x-api-key')).toBe('backend-fixture')
    if (url.pathname === '/api/v1/downloads') {
      expect(JSON.parse(String(options?.body))).toEqual({url:'https://www.bilibili.com/video/BV1234?p=2',skip_existing:true})
      return envelope({download_id:upstreamId},202)
    }
    if (url.pathname.endsWith('/video.mp4')) return new Response('test-media',{headers:{'content-length':'10'}})
    if (!ready) return envelope({state:'running'})
    return envelope({state:'done',on_disk:true,files:[{name:'video.mp4',kind:'video',state:'done',bytes:10}]})
  })
  const handler = createMediaImportHandler(name => keys[name], fetcher)
  const start = await handler(post({action:'start',url:'https://www.bilibili.com/video/BV1234?p=2&spm_id_from=3',authorized:true}))
  expect(start.status).toBe(202)
  const {token} = await start.json()
  expect((await handler(post({action:'poll',token},'researcher-b'))).status).toBe(403)
  expect((await handler(post({action:'poll',token,study:upstreamId}))).status).toBe(403)
  expect((await handler(post({action:'poll',token}))).status).toBe(202)
  ready = true
  const clip = await handler(post({action:'poll',token}))
  expect(clip.headers.get('content-type')).toBe('application/octet-stream')
  expect(await clip.text()).toBe('test-media')
})

it('rejects unauthorized accounts or non-platform URLs before calling the downloader', async () => {
  let allowed = false
  const fetcher = vi.fn<typeof fetch>(async input => {
    const path = new URL(String(input)).pathname
    if (path === '/auth/v1/user') return Response.json({id:'researcher'})
    if (path === '/rest/v1/rpc/tg_can') return Response.json(allowed)
    throw new Error('Unexpected call to downloader')
  })
  const handler = createMediaImportHandler(name => keys[name], fetcher)
  expect((await handler(post({action:'start',url:'https://www.douyin.com/video/123',authorized:true}))).status).toBe(403)
  allowed = true
  expect((await handler(post({action:'start',url:'https://example.org/video/123',authorized:true}))).status).toBe(400)
  expect((await handler(post({action:'start',url:'https://www.douyin.com/video/123',authorized:false}))).status).toBe(400)
  expect(fetcher).toHaveBeenCalledTimes(6)
})
