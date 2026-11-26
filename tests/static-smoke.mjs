import { spawn } from 'node:child_process'
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'

const base=process.env.TG_STATIC_BASE||'/TimeGap/'
const prefix='http://127.0.0.1:4180'+base
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4180','--strictPort'],
  {env:{...process.env,PAGES_BASE:base},stdio:'inherit'})
let browser
try {
  for(let i=0;i<100;i++){
    const result=await fetch(prefix).catch(()=>null)
    if(result?.ok)break
    if(i===99)throw new Error('Static preview did not start')
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  browser=await chromium.launch(process.env.TG_BROWSER_EXECUTABLE?{executablePath:process.env.TG_BROWSER_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']}:undefined)
  const context=await browser.newContext({viewport:{width:390,height:844}})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(prefix+'#/preview')
  await page.getByRole('heading',{name:'体验一轮 TimeGap'}).waitFor()
  await page.evaluate(async()=>{await navigator.serviceWorker.ready})
  await page.reload()
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  const manifest=await (await page.request.get(prefix+'manifest.webmanifest')).json()
  assert.equal(manifest.scope,'./')
  for (const icon of manifest.icons) assert.equal((await page.request.get(prefix+icon.src)).status(),200)
  const cached=await page.evaluate(async()=>(await Promise.all((await caches.keys()).map(async key=>(await (await caches.open(key)).keys()).map(r=>r.url)))).flat())
  assert(cached.some(path=>path.endsWith('/index.html')))
  assert(!cached.some(path=>path.includes('/media/')))
  await context.setOffline(true)
  await page.goto(prefix+'#/')
  await page.reload()
  await page.getByRole('heading',{name:/探索时间与你/}).waitFor()
  await page.getByRole('link',{name:'参与说明',exact:true}).click()
  await page.getByRole('heading',{name:'关于参与 TimeGap'}).waitFor()
  await context.setOffline(false)
  const fallback=await page.request.get(prefix+'404.html')
  assert.equal(fallback.status(),200)
  assert((await fallback.text()).includes(base+'assets/'))
  assert.deepEqual(errors,[])
  console.log('Production scope, offline app shell, icon assets, no media cache and 404 passed: '+base)
} finally {
  await browser?.close()
  server.kill()
}
