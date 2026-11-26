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
  caches.open(version).then(cache => cache.addAll(files.map(path => new URL(path, self.registration.scope))))
))
self.addEventListener('activate', event => event.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(name => name.startsWith(key) && name !== version).map(name => caches.delete(name))))
))
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || event.request.headers.has('range')) return
  const url = new URL(event.request.url)
  const scope = new URL(self.registration.scope)
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  const path = url.pathname.slice(scope.pathname.length)
  if (event.request.mode === 'navigate') {
    event.respondWith(caches.open(version).then(cache => cache.match(new URL('index.html',scope))).then(hit => hit || fetch(event.request)))
  } else if (files.includes(path)) {
    event.respondWith(caches.open(version).then(cache => cache.match(url)).then(hit => hit || fetch(event.request)))
  }
})
`
await writeFile('dist/sw.js',worker)
await copyFile('dist/index.html','dist/404.html')
await writeFile('dist/.nojekyll','')
