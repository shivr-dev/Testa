import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'

export default defineConfig(({command,mode}) => {
  if (command==='build') validateBuildEnvironment(loadEnv(mode,process.cwd(),'VITE_'))
  const prefix=(process.env.PAGES_BASE??'').split('/').filter(Boolean).join('/')
  return {
    base: prefix ? '/'+prefix+'/' : '/',
    plugins: [react()],
    build: { sourcemap: false },
    test: { include: ['tests/*.test.ts'], testTimeout: 20000 },
  }
})

function validateBuildEnvironment(env:Record<string,string>) {
  const key=(env.VITE_SUPABASE_PUBLISHABLE_KEY??'').trim()
  const url=(env.VITE_SUPABASE_URL??'').trim()
  if (!url && !key) return
  const hasPublicRole=()=>{
    if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) return true
    try {return JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role==='anon'}
    catch {return false}
  }
  if (!url || !key || !hasPublicRole()) throw new Error('Build requires a Supabase URL and public publishable/anon key. No secret key may be used in VITE settings.')
  const parsed = new URL(url)
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      !(parsed.protocol==='https:' || (parsed.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(parsed.hostname)))) {
    throw new Error('Use a valid Supabase HTTPS URL or a local development endpoint.')
  }
}
