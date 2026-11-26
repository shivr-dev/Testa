import { defineConfig } from '@playwright/test'

const browserName=process.env.TG_BROWSER_ENGINE==='firefox'?'firefox':process.env.TG_BROWSER_ENGINE==='webkit'?'webkit':'chromium'

export default defineConfig({
  testDir:'./tests',
  testMatch:'*.spec.ts',
  workers:1,
  timeout:60000,
  use:{
    baseURL:'http://127.0.0.1:4173/TimeGap/',
    browserName,
    acceptDownloads:true,
    launchOptions:process.env.TG_BROWSER_EXECUTABLE?{
      executablePath:process.env.TG_BROWSER_EXECUTABLE,
      args:browserName==='chromium'?['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']:[],
    }:undefined,
    trace:'retain-on-failure',
  },
  webServer:{command:'node tests/browser-server.mjs',url:'http://127.0.0.1:4173/TimeGap/',timeout:30000,reuseExistingServer:false,
    env:{TG_BROWSER_BACKEND:'1'}},
})
