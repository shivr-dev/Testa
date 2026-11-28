import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { Landing, Join, Resume, Information, DemoEntry } from './participant/Entry'
import './styles.css'

const Runner = lazy(() => import('./participant/Runner'))
const Admin = lazy(() => import('./admin/Admin'))
createRoot(document.getElementById('root')!).render(<HashRouter>
  <Suspense fallback={<main className="small-page"><p role="status">正在载入 testa…</p></main>}>
    <Routes>
      <Route path="/" element={<Landing/>}/>
      <Route path="/join" element={<Join/>}/>
      <Route path="/consent" element={<Join/>}/>
      <Route path="/resume" element={<Resume/>}/>
      <Route path="/preview" element={<DemoEntry/>}/>
      <Route path="/study/session/:id" element={<Runner/>}/>
      <Route path="/help" element={<Information kind="help"/>}/>
      <Route path="/privacy" element={<Information kind="privacy"/>}/>
      <Route path="/admin/*" element={<Admin/>}/>
      <Route path="*" element={<Landing/>}/>
    </Routes>
  </Suspense>
</HashRouter>)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(import.meta.env.BASE_URL+'sw.js',{updateViaCache:'none'}).catch(() => {})
  })
}
