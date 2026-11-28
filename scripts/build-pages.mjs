import { readFile, readdir, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const assets = (await readdir('dist/assets')).filter(name => /\.(js|css)$/.test(name)).sort()
const html = await readFile('dist/index.html','utf8')
const files = ['','index.html','manifest.webmanifest','icon.svg','icons/icon-192.png','icons/icon-512.png',...assets.map(name=>'assets/'+name)]
const fingerprint = createHash('sha256').update(assets.join('\n')).update(html)
for (const path of files.slice(2,6)) fingerprint.update(await readFile('dist/'+path))
const version = fingerprint.digest('hex').slice(0,16)
const worker = `
const key = 'timegap:' + self.registration.scope + ':'
const version = key + ${JSON.stringify(version)}
const files = ${JSON.stringify(files)}
self.addEventListener('install', event => event.waitUntil(
  caches.open(version)
    .then(cache => cache.addAll(files.map(path => new Request(new URL(path, self.registration.scope), {cache:'reload'}))))
    .then(() => self.skipWaiting())
))
self.addEventListener('activate', event => event.waitUntil((async () => {
  const previous = (await caches.keys()).filter(name => name.startsWith(key) && name !== version)
  // An open page can still request lazy chunks from the immediately previous release.
  await Promise.all(previous.slice(0,-1).map(name => caches.delete(name)))
  await self.clients.claim()
})()))

async function loadNavigation(request, scope) {
  try {
    return await fetch(request, {cache:'no-store'})
  } catch (error) {
    const shell = await (await caches.open(version)).match(new URL('index.html',scope))
    if (shell) return shell
    throw error
  }
}

async function loadAsset(request, path) {
  const cached = await (await caches.open(version)).match(request.url)
  if (cached) return cached
  if (path.startsWith('assets/')) {
    const previous = (await caches.keys()).filter(name => name.startsWith(key) && name !== version).at(-1)
    const oldAsset = previous && await (await caches.open(previous)).match(request.url)
    if (oldAsset) return oldAsset
  }
  return fetch(request)
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || event.request.headers.has('range')) return
  const url = new URL(event.request.url)
  const scope = new URL(self.registration.scope)
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  const path = url.pathname.slice(scope.pathname.length)
  if (event.request.mode === 'navigate') {
    event.respondWith(loadNavigation(event.request,scope))
  } else if (files.includes(path) || path.startsWith('assets/')) {
    event.respondWith(loadAsset(event.request,path))
  }
})
`
await writeFile('dist/sw.js',worker)
await copyFile('dist/index.html','dist/404.html')
await writeFile('dist/.nojekyll','')
