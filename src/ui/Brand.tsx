import { Link } from 'react-router-dom'
import { ArrowDownRight } from 'lucide-react'
export function Brand({ light = false }: { light?: boolean }) {
  return <Link className={'brand'+(light?' brand-light':'')} to="/" aria-label="TimeGap 首页">
    <span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><span>TimeGap<small>研究平台</small></span>
  </Link>
}
export function Orbit() {
  return <div className="orbit-art" aria-hidden="true">
    <div className="orbit-grid"/>
    <div className="orbit-lines">
      {Array.from({length:11},(_,i) => <span key={i} style={{ inset:`${i * 3.65}%`, transform:`rotate(${i * 7-21}deg)` }}/>)}
      <div className="orbit-core"/>
    </div>
    <span className="orbit-point point-a"/><span className="orbit-point point-b"/><span className="orbit-cross cross-a">+</span><span className="orbit-cross cross-b">+</span>
    <div className="art-caption"><span>时间感知 · 自主掌控</span><ArrowDownRight size={18}/></div>
  </div>
}
