import { useEffect, useRef, useState, type ReactNode } from 'react'
import { clamp } from '../types'
import type { PDef } from '../audio/fx'
const I: Record<string, string> = {
  play: 'M7 4.5v15l12-7.5z', stop: 'M6 6h12v12H6z', start: 'M6 5v14M19 5.5v13L9 12z', loop: 'M5 11V9a3 3 0 0 1 3-3h10m-3-3 3 3-3 3M19 13v2a3 3 0 0 1-3 3H6m3 3-3-3 3-3', undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3', redo: 'm16 5 4 4-4 4M20 9H10a5 5 0 0 0 0 10h3',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6 6 18', more: 'M6 12h.01M12 12h.01M18 12h.01', cut: 'M12 4v16M8 9l-4 3 4 3M16 9l4 3-4 3', metro: 'M8 20 10 4h4l2 16zM12 15l6-9', keys: 'M4 6h16v12H4zM9 6v7M14 6v7M9 13v5M14 13v5',
  people: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 3-5 6-5s6 2 6 5M16 11a2.5 2.5 0 1 0-1-4.8M17 14c2.5 .4 4 2.2 4 4.5',
  mix: 'M6 4v16M12 4v16M18 4v16M4 9h4M10 15h4M16 8h4', fx: 'M4 16c3 0 3-8 6-8s3 8 6 8 2-4 4-4', edit: 'M4 20h4L19 9l-4-4L4 16z', sound: 'M5 9v6h3l5 4V5L8 9zM16 9a4 4 0 0 1 0 6', idea: 'M9 18h6M10 21h4M8 14a6 6 0 1 1 8 0l-1 2H9z', text: 'M5 6h14M5 11h14M5 16h9', tune: 'M12 20v-6M7 4v5a5 5 0 0 0 10 0V4', down: 'M12 4v11m-5-5 5 5 5-5M5 20h14', up: 'M12 20V9m-5 5 5-5 5 5M5 4h14', gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1', clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2', auto: 'M4 17l5-7 5 4 6-8', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', drum: 'M4 8c0-2 4-3 8-3s8 1 8 3-4 3-8 3-8-1-8-3zM4 8v8c0 2 4 3 8 3s8-1 8-3V8', grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', inst: 'M4 19V9l8-5 8 5v10zM9 19v-6M15 19v-6'
}
export const Icon = ({ n, s = 20 }: { n: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill={n === 'play' || n === 'stop' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={n === 'more' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={I[n]} /></svg>
export const Logo = ({ s = 30 }: { s?: number }) => <span className="logo" style={{ fontSize: s * 0.72 }}><svg width={s} height={s} viewBox="4 8 54 48" fill="none" strokeLinecap="round" strokeWidth="6.5" aria-hidden><path d="M41 13.5A21 21 0 1 0 41 50.5" stroke="var(--acc)" /><path d="M27 27v10M38 22v20M49 28v8" stroke="currentColor" /></svg>FreeBand</span>
export function Btn({ i, label, on, text, ...r }: { i?: string; label: string; on?: boolean; text?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) { return <button type="button" title={label} aria-label={label} aria-pressed={on} {...r} className={`btn ${on ? 'on' : ''} ${r.className ?? ''}`}>{i && <Icon n={i} />}{text && <span>{label}</span>}</button> }

const toX = (d: PDef, v: number) => d.log ? Math.log(v / d.min) / Math.log(d.max / d.min) : (v - d.min) / (d.max - d.min)
const fromX = (d: PDef, x: number) => { x = clamp(x, 0, 1); const v = d.log ? d.min * (d.max / d.min) ** x : d.min + x * (d.max - d.min), s = d.step ?? (d.max - d.min > 30 ? 1 : 0.1); return clamp(Math.round(v / s) * s, d.min, d.max) }
/** Knob: drag vertically, double-click for the default, arrow keys or a typed value. */
export function Knob({ d, v, set }: { d: PDef; v: number; set: (v: number) => void }) {
  const [txt, setTxt] = useState<string | null>(null), g = useRef<{ y: number; x: number } | null>(null), x = toX(d, v), show = String(Math.round(v * 100) / 100)
  if (d.opts) return <label className="knob"><select value={Math.round(v)} onChange={e => set(+e.target.value)}>{d.opts.map((o, i) => <option key={o} value={i}>{o}</option>)}</select><small>{d.n}</small></label>
  const a = (t: number) => { const r = ((t * 270 - 225) * Math.PI) / 180; return `${20 + 15 * Math.cos(r)} ${20 + 15 * Math.sin(r)}` }, done = () => { if (txt !== null && txt.trim() && !isNaN(+txt.replace(',', '.'))) set(clamp(+txt.replace(',', '.'), d.min, d.max)); setTxt(null) }
  return <div className="knob">
    <svg width="44" height="44" viewBox="0 0 40 40" role="slider" tabIndex={0} aria-label={d.n} aria-valuemin={d.min} aria-valuemax={d.max} aria-valuenow={v} aria-valuetext={show + (d.unit ?? '')}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); g.current = { y: e.clientY, x } }} onPointerMove={e => g.current && set(fromX(d, g.current.x + (g.current.y - e.clientY) / (e.shiftKey ? 700 : 170)))} onPointerUp={() => { g.current = null }} onDoubleClick={() => set(d.def)}
      onKeyDown={e => { const s = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0; if (s) { e.preventDefault(); e.stopPropagation(); set(fromX(d, x + s * 0.02)) } }}>
      <path d={`M${a(0)}A15 15 0 1 1 ${a(1)}`} className="kt" /><path d={`M${a(0)}A15 15 0 ${x * 270 > 180 ? 1 : 0} 1 ${a(Math.max(0.001, x))}`} className="kv" /><circle cx="20" cy="20" r="9" className="kc" /><path d={`M20 20L${a(x)}`} className="kn" pathLength={1} strokeDasharray=".55 1" /></svg>
    <span className="kval"><input aria-label={d.n + ' value'} value={txt ?? show} onFocus={e => { setTxt(show); e.target.select() }} onChange={e => setTxt(e.target.value)} onBlur={done} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur() }} />{d.unit}</span><small>{d.n}</small></div>
}
export function Num({ v, set, label, min, max, step = 1, w = 64 }: { v: number; set: (v: number) => void; label: string; min: number; max: number; step?: number; w?: number }) {
  const [t, setT] = useState<string | null>(null), done = () => { if (t !== null && t !== '' && !isNaN(+t)) set(clamp(+t, min, max)); setT(null) }
  return <input className="num" type="number" style={{ width: w }} aria-label={label} title={label} min={min} max={max} step={step} value={t ?? Math.round(v * 100) / 100} onChange={e => setT(e.target.value)} onBlur={done} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set(clamp((t !== null ? +t : v) + (e.key === 'ArrowUp' ? step : -step), min, max)); setT(null) } }} />
}
export function Dialog({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const r = useRef<HTMLDialogElement>(null); useEffect(() => { const d = r.current!; if (!d.open) d.showModal() }, [])
  return <dialog ref={r} className={wide ? 'wide' : ''} onCancel={e => { e.preventDefault(); close() }} onKeyDown={e => e.stopPropagation()} onPointerDown={e => e.target === r.current && close()}><header><h2>{title}</h2><Btn i="x" label="Close" onClick={close} /></header><div className="dbody">{children}</div></dialog>
}
export interface Item { n: string; f: () => void; k?: string; off?: boolean }
let openMenu: (m: { x: number; y: number; items: (Item | null)[] } | null) => void = () => {}
export const menu = (e: { clientX: number; clientY: number; preventDefault: () => void }, items: (Item | null)[]) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY, items }) }
export function MenuHost() {
  const [m, set] = useState<{ x: number; y: number; items: (Item | null)[] } | null>(null), r = useRef<HTMLDivElement>(null); openMenu = set
  useEffect(() => { if (!m) return; const el = r.current!, b = el.getBoundingClientRect(); el.style.left = Math.max(6, Math.min(m.x, innerWidth - b.width - 6)) + 'px'; el.style.top = Math.max(6, Math.min(m.y, innerHeight - b.height - 6)) + 'px'; el.querySelector('button')?.focus(); const h = (e: Event) => { if (!(e.target instanceof Node && el.contains(e.target))) set(null) }; addEventListener('pointerdown', h, true); return () => removeEventListener('pointerdown', h, true) }, [m])
  if (!m) return null
  return <div className="menu" ref={r} role="menu" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') set(null); const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d) { e.preventDefault(); const b = [...r.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]; b[(b.indexOf(document.activeElement as HTMLButtonElement) + d + b.length) % b.length]?.focus() } }}>{m.items.map((x, i) => x ? <button key={i} role="menuitem" disabled={x.off} onClick={() => { set(null); x.f() }}>{x.n}{x.k && <kbd>{x.k}</kbd>}</button> : <hr key={i} />)}</div>
}
export function useRaf(f: () => void) { const r = useRef(f); r.current = f; useEffect(() => { let id = 0; const l = () => { r.current(); id = requestAnimationFrame(l) }; l(); return () => cancelAnimationFrame(id) }, []) }
/** Drag helper: calls `move` with the offset from the starting point. */
export function drag(e: React.PointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, up?: (moved: boolean) => void) { const x = e.clientX, y = e.clientY, id = e.pointerId; let m = false; const mv = (v: PointerEvent) => { if (v.pointerId !== id) return; if (!m && Math.hypot(v.clientX - x, v.clientY - y) < 4) return; m = true; move(v.clientX - x, v.clientY - y, v) }, end = (v: PointerEvent) => { if (v.pointerId !== id) return; removeEventListener('pointermove', mv); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); up?.(m) }; addEventListener('pointermove', mv); addEventListener('pointerup', end); addEventListener('pointercancel', end) }
export const rms = (() => { const b = new Float32Array(1024); return (a?: AnalyserNode) => { if (!a) return 0; a.getFloatTimeDomainData(b); let m = 0; for (let i = 0; i < 1024; i++) m = Math.max(m, Math.abs(b[i])); return m } })()
export const Field = ({ label, ...r }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => <label className="field">{label}<input className="tname" {...r} /></label>
