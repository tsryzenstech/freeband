import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { autoAt, buffers, clipBuffer, engine, srcDur } from '../audio/engine'
import { FX, type PDef } from '../audio/fx'
import { midiOf, save, wav } from '../audio/export'
import { chans } from '../audio/work'
import * as S from '../store'
import { barBeats, clamp, COLORS, endBeat, newClip, uid, type Clip, type Project, type Track } from '../types'
import { Peers } from './Cloud'
import { Btn, Icon, drag, menu, rms, useRaf } from './bits'
export const ROW = 82, AUTO = 58
const ICON = { audio: 'mic', instrument: 'inst', drums: 'drum', sampler: 'grid', looper: 'loop' } as const
export const autoDefs = (t: Track): { k: string; d: PDef }[] => [{ k: 'vol', d: { k: 'vol', n: 'Volume', min: 0, max: 1.25, def: t.vol, step: 0.01 } }, { k: 'pan', d: { k: 'pan', n: 'Pan', min: -1, max: 1, def: t.pan, step: 0.01 } }, ...t.fx.flatMap(f => FX[f.type].p.filter(p => !p.opts).map(p => ({ k: `${f.id}.${p.k}`, d: { ...p, n: `${FX[f.type].n}: ${p.n}`, def: f.params[p.k] } })))]

function Wave({ c, w, bpm }: { c: Clip; w: number; bpm: number }) {
  const r = useRef<HTMLCanvasElement>(null), [, up] = useState(0), W = Math.min(6000, Math.max(1, Math.round(w)))
  const b = c.file ? clipBuffer(c, () => up(x => x + 1)) : undefined
  useLayoutEffect(() => {
    const cv = r.current!, g = cv.getContext('2d')!, H = 100; cv.width = W; cv.height = H; g.fillStyle = '#0c1512'
    if (c.notes) {
      const ps = c.notes.map(n => n.p), lo = Math.min(...ps) - 1, hi = Math.max(...ps) + 1, h = Math.max(3, Math.min(9, H / (hi - lo + 1))), L = c.loop || c.len
      for (let a = 0; a < c.len; a += L) for (const n of c.notes) { const s = n.s - c.offset; if (s < -1e-6 || s >= L || a + s >= c.len) continue; g.fillRect(((a + s) / c.len) * W, H - ((n.p - lo + 0.5) / (hi - lo)) * (H - 12) - 6, Math.max(2, (Math.min(n.d, c.len - a - s) / c.len) * W - 1), h) }
      return
    }
    if (!b) return
    const x = b.getChannelData(0), sp = 60 / bpm, per = ((c.len * sp) / W) * b.sampleRate, Lp = c.loop ? c.loop * sp * b.sampleRate : Infinity, o = c.offset * b.sampleRate, st = Math.max(1, Math.floor(per / 24))
    for (let i = 0; i < W; i++) { const a = Math.floor(o + ((i * per) % Lp)); let m = 0; for (let j = a; j < a + per; j += st) { const v = Math.abs(x[j] ?? 0); if (v > m) m = v } m = Math.min(1, m * c.gain); g.fillRect(i, H / 2 - m * 47, 1, Math.max(1, m * 94)) }
  }, [b, c.notes, c.offset, c.len, c.loop, c.gain, W, bpm])
  return <canvas ref={r} className="wave" />
}
function clipMenu(e: React.MouseEvent, c: Clip, t: Track) {
  if (!S.getUI().clips.includes(c.id)) S.set({ clips: [c.id], track: t.id }); const a = !!c.file, one = S.getUI().clips.length === 1
  menu(e, [{ n: 'Modifica', f: () => S.set({ panel: 'clip' }), off: !one }, { n: 'Dividi al cursore', k: 'S', f: () => S.split() }, { n: 'Duplica', k: 'Ctrl D', f: S.duplicate }, { n: 'Copia', k: 'Ctrl C', f: S.copy }, { n: 'Taglia', k: 'Ctrl X', f: () => { S.copy(); S.delClips() } }, ...(!a ? [{ n: 'Unisci clip', f: S.merge, off: one }] : []), null,
    { n: c.loop ? 'Togli ripetizione' : 'Ripeti (trascina il bordo)', f: () => S.editClip(c.id, x => { x.loop = x.loop ? undefined : x.len }), off: !one }, { n: c.muted ? 'Riattiva' : 'Silenzia', f: () => S.edit(p => p.tracks.forEach(q => q.clips.forEach(x => { if (S.getUI().clips.includes(x.id)) x.muted = !c.muted }))) }, null,
    ...(a ? [{ n: 'Inverti', f: () => S.editClip(c.id, x => { const d = srcDur(x); x.reverse = !x.reverse; if (isFinite(d)) x.offset = Math.max(0, d - x.offset - (x.len * 60) / S.getP().bpm) }), off: !one }, { n: 'Normalizza', f: () => S.normalize(c), off: !one }, { n: 'Separa in voce, batteria, basso, altro', f: () => S.splitStems(c), off: !one }, { n: 'Converti la melodia in MIDI', f: () => S.audioToMidi(c), off: !one }, { n: 'Esporta WAV', f: () => { const b = clipBuffer(c); if (!b) return S.toast('Audio non ancora pronto'); const i = Math.floor(c.offset * b.sampleRate), z = i + Math.ceil(((c.len * 60) / S.getP().bpm) * b.sampleRate); save(wav(chans(b).map(x => x.slice(i, z).map(v => v * c.gain)), b.sampleRate), c.name + '.wav') }, off: !one || !!c.loop }] : [{ n: 'Esporta MIDI', f: () => save(midiOf(S.getP(), { ...t, clips: [{ ...c, start: 0 }] }), c.name + '.mid'), off: !one }]), null, { n: 'Elimina', k: 'Canc', f: S.delClips }])
}
const ClipView = memo(function ClipView({ c, t, z, sel, bpm }: { c: Clip; t: Track; z: number; sel: boolean; bpm: number }) {
  const grab = (e: React.PointerEvent, mode: 'move' | 'l' | 'r' | 'fi' | 'fo') => {
    if (e.button) return; e.stopPropagation(); const u = S.getUI(), was = u.clips.includes(c.id)
    if (e.shiftKey || e.ctrlKey || e.metaKey) { S.set({ track: t.id, clips: was ? u.clips.filter(i => i !== c.id) : [...u.clips, c.id] }); return }
    if (!was) S.set({ clips: [c.id], track: t.id }); else S.set({ track: t.id })
    const P0 = S.getP(), ids = S.getUI().clips, key = 'd' + uid(); let copied = false, dt0 = 0
    drag(e, (dx, dy, ev) => {
      const d = dx / z, sn = (v: number) => ev.altKey && mode !== 'move' ? v : S.snap(v)
      if (mode === 'move') {
        if (ev.altKey && !copied) { copied = true; S.edit(p => p.tracks.forEach(x => x.clips.filter(k => ids.includes(k.id)).forEach(k => x.clips.push({ ...structuredClone(k), id: uid() }))), key) }
        const m = Math.min(...P0.tracks.flatMap(x => x.clips.filter(k => ids.includes(k.id)).map(k => k.start))), nd = Math.max(-m, sn(c.start + d) - c.start), dt = ids.length === 1 ? Math.round(dy / ROW) : 0
        S.edit(p => {
          for (const x of p.tracks) for (const k of x.clips) if (ids.includes(k.id)) k.start = S.findClip(P0, k.id)!.c.start + nd
          if (ids.length === 1 && dt !== dt0) { const from = p.tracks.findIndex(x => x.clips.some(k => k.id === c.id)), o = P0.tracks.findIndex(x => x.id === t.id), to = p.tracks[o + dt]; if (to && to !== p.tracks[from] && (to.type === 'audio') === !!c.file) { const k = p.tracks[from].clips.find(k => k.id === c.id)!; p.tracks[from].clips = p.tracks[from].clips.filter(x => x !== k); to.clips.push(k); dt0 = dt } }
        }, key)
      } else S.editClip(c.id, k => {
        Object.assign(k, { start: c.start, len: c.len, offset: c.offset, loop: c.loop, fadeIn: c.fadeIn, fadeOut: c.fadeOut }); const sp = 60 / P0.bpm
        if (mode === 'l') S.trimStart(k, clamp(sn(c.start + d) - c.start, Math.max(-c.start, c.loop ? 0 : -c.offset / (c.file ? sp : 1)), c.len - 0.1))
        else if (mode === 'r') k.len = clamp(sn(c.start + c.len + d) - c.start, 0.1, c.file && !c.loop ? Math.max(0.1, (srcDur(c) - c.offset) / sp) : Infinity)
        else if (mode === 'fi') k.fadeIn = clamp(c.fadeIn + d, 0, c.len - c.fadeOut); else k.fadeOut = clamp(c.fadeOut - d, 0, c.len - c.fadeIn)
      }, key)
    }, moved => { if (!moved && was && ids.length > 1) S.set({ clips: [c.id] }) })
  }
  const w = c.len * z
  return <div className={`clip ${sel ? 'sel' : ''} ${c.muted ? 'muted' : ''}`} data-clip={c.id} style={{ left: c.start * z, width: Math.max(3, w - 1), background: t.color }} onPointerDown={e => grab(e, 'move')} onDoubleClick={() => S.set({ clips: [c.id], track: t.id, panel: 'clip' })} onContextMenu={e => clipMenu(e, c, t)}>
    <Wave c={c} w={w} bpm={bpm} />{c.loop && Array.from({ length: Math.min(200, Math.ceil(c.len / c.loop) - 1) }, (_, i) => <i key={i} className="rep" style={{ left: (i + 1) * c.loop! * z }} />)}
    <svg className="fades" preserveAspectRatio="none" viewBox={`0 0 ${Math.max(1, w)} 10`}>{c.fadeIn > 0 && <path d={`M0 0H${c.fadeIn * z}L0 10z`} />}{c.fadeOut > 0 && <path d={`M${w} 0H${w - c.fadeOut * z}L${w} 10z`} />}</svg>
    <b>{c.takes ? `${c.name} · ${c.takes.length} take` : c.name}</b><i className="edge l" onPointerDown={e => grab(e, 'l')} /><i className="edge r" onPointerDown={e => grab(e, 'r')} />{w > 50 && <><i className="fh" title="Dissolvenza in entrata" style={{ left: c.fadeIn * z }} onPointerDown={e => grab(e, 'fi')} /><i className="fh" title="Dissolvenza in uscita" style={{ left: w - c.fadeOut * z - 11 }} onPointerDown={e => grab(e, 'fo')} /></>}
  </div>
})
function AutoLane({ t, z, W }: { t: Track; z: number; W: number }) {
  const def = autoDefs(t).find(x => x.k === t.autoShow) ?? autoDefs(t)[0], { k, d } = def, pts = t.auto[k] ?? [], h = AUTO - 12, r = useRef<SVGSVGElement>(null)
  const y = (v: number) => 6 + h * (1 - (d.log ? Math.log(v / d.min) / Math.log(d.max / d.min) : (v - d.min) / (d.max - d.min))), val = (py: number) => { const f = clamp(1 - (py - 6) / h, 0, 1); return d.log ? d.min * (d.max / d.min) ** f : d.min + f * (d.max - d.min) }
  const move = (e: React.PointerEvent, i: number) => { e.stopPropagation(); if (e.button) return; const o = S.T(S.getP(), t.id)!.auto[k][i], key = 'a' + uid(), y0 = y(o.v); drag(e, (dx, dy) => S.editTrack(t.id, x => { const a = x.auto[k], lo = a[i - 1]?.b ?? 0, hi = a[i + 1]?.b ?? Infinity; a[i] = { b: clamp(S.snap(o.b + dx / z), lo, hi), v: val(y0 + dy) } }, key)) }
  const add = (e: React.PointerEvent) => { if (e.button) return; const b = r.current!.getBoundingClientRect(), q = { b: Math.max(0, S.snap((e.clientX - b.left) / z)), v: val(e.clientY - b.top) }; S.editTrack(t.id, x => { x.auto[k] = [...(x.auto[k] ?? []).filter(p => p.b !== q.b), q].sort((a, c) => a.b - c.b) }); move(e, S.T(S.getP(), t.id)!.auto[k].findIndex(p => p.b === q.b)) }
  const line = pts.length ? `M0 ${y(pts[0].v)}` + pts.map(p => `L${p.b * z} ${y(p.v)}`).join('') + `H${W}` : `M0 ${y(d.def)}H${W}`
  return <svg ref={r} className="auto" width={W} height={AUTO} onPointerDown={add}><path d={line} stroke={t.color} strokeDasharray={pts.length ? '' : '4 5'} />{pts.map((p, i) => <circle key={i} cx={p.b * z} cy={y(p.v)} r="5" fill={t.color} onPointerDown={e => move(e, i)} onDoubleClick={() => S.editTrack(t.id, x => { x.auto[k].splice(i, 1) })} onContextMenu={e => { e.preventDefault(); S.editTrack(t.id, x => { x.auto[k].splice(i, 1) }) }}><title>Doppio clic per eliminare</title></circle>)}</svg>
}
function Head({ t, i, p }: { t: Track; i: number; p: Project }) {
  const u = S.useUI(), m = useRef<HTMLElement>(null), sel = u.track === t.id, vol = useRef<HTMLInputElement>(null)
  useRaf(() => { const s = engine.mix?.strips.get(t.id); if (m.current) m.current.style.transform = `scaleX(${Math.min(1, rms(s?.meter))})`; const a = t.auto.vol; if (a?.length && engine.playing && vol.current) vol.current.value = String(autoAt(a, engine.now())) })
  const opts = (e: React.MouseEvent) => menu(e, [{ n: 'Rinomina', f: () => { const n = prompt('Nome della traccia', t.name); if (n) S.editTrack(t.id, x => { x.name = n }) } }, { n: 'Cambia colore', f: () => S.editTrack(t.id, x => { x.color = COLORS[(COLORS.indexOf(x.color) + 1) % COLORS.length] }) }, { n: 'Duplica traccia', f: () => S.dupTrack(t.id) }, { n: 'Sposta su', off: !i, f: () => S.edit(q => { q.tracks.splice(i - 1, 0, q.tracks.splice(i, 1)[0]) }) }, { n: 'Sposta giù', off: i === p.tracks.length - 1, f: () => S.edit(q => { q.tracks.splice(i + 1, 0, q.tracks.splice(i, 1)[0]) }) }, null, { n: 'Converti in audio', off: !t.clips.length, f: () => S.bounce(t.id) }, { n: 'Esporta traccia MIDI', off: t.type === 'audio', f: () => save(midiOf(p, t), t.name + '.mid') }, null, { n: 'Elimina traccia', f: () => S.delTrack(t.id) }])
  return <div className={`head ${sel ? 'sel' : ''}`} style={{ height: ROW + (t.autoShow ? AUTO : 0) }} onPointerDown={() => u.track !== t.id && S.set({ track: t.id, fxTarget: 'track' })} onContextMenu={opts}>
    <div className="hmain" style={{ borderColor: t.color }}>
      <div className="hrow"><button className="ticon" style={{ color: t.color }} title={t.type === 'audio' ? 'Effetti' : 'Strumento'} onClick={() => S.set({ track: t.id, fxTarget: 'track', panel: t.type === 'audio' ? 'fx' : 'inst' })}><Icon n={ICON[t.type]} /></button><input className="tname" aria-label="Nome traccia" value={t.name} onChange={e => S.editTrack(t.id, x => { x.name = e.target.value }, 'name' + t.id)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur() }} /><Btn i="more" label="Opzioni traccia" onClick={opts} /></div>
      <div className="hrow"><button className={`ms ${t.mute ? 'm' : ''}`} aria-pressed={t.mute} title="Muto" onClick={() => S.editTrack(t.id, x => { x.mute = !x.mute })}>M</button><button className={`ms ${t.solo ? 's' : ''}`} aria-pressed={t.solo} title="Solo" onClick={() => S.editTrack(t.id, x => { x.solo = !x.solo })}>S</button><button className={`ms ${t.fx.length ? 'f' : ''}`} title="Effetti" onClick={() => S.set({ track: t.id, fxTarget: 'track', panel: 'fx' })}>Fx</button><button className={`ms ${t.autoShow ? 'f' : ''}`} title="Automazione" onClick={() => S.editTrack(t.id, x => { x.autoShow = x.autoShow ? undefined : 'vol' })}><Icon n="auto" s={15} /></button>
        <input ref={vol} type="range" min="0" max="1.25" step="0.01" aria-label="Volume" title="Volume (doppio clic: default)" value={t.vol} onDoubleClick={() => S.editTrack(t.id, x => { x.vol = 0.8 })} onChange={e => S.editTrack(t.id, x => { x.vol = +e.target.value }, 'vol' + t.id)} /></div><div className="meter"><i ref={m} style={{ background: t.color }} /></div></div>
    {t.autoShow && <div className="hauto"><select aria-label="Parametro automazione" value={t.autoShow} onChange={e => S.editTrack(t.id, x => { x.autoShow = e.target.value })}>{autoDefs(t).map(x => <option key={x.k} value={x.k}>{x.d.n}{t.auto[x.k]?.length ? ' •' : ''}</option>)}</select><button className="link" onClick={() => S.editTrack(t.id, x => { delete x.auto[t.autoShow!] })}>Azzera</button></div>}
  </div>
}
export function addMenu(e: React.MouseEvent) { menu(e, [{ n: 'Voce / Audio', f: () => S.addTrack('audio') }, { n: 'Strumento', f: () => S.addTrack('instrument') }, { n: 'Batteria', f: () => S.addTrack('drums') }, { n: 'Sampler', f: () => S.addTrack('sampler') }, { n: 'Looper', f: () => S.addTrack('looper') }, null, { n: 'Importa audio o MIDI…', f: () => pick(f => S.importFiles(f, S.snap(engine.now()))) }]) }
export function pick(f: (x: File[]) => void, accept = 'audio/*,video/mp4,.mid,.midi,.wav,.mp3,.m4a,.ogg,.flac,.aac', multiple = true) { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.onchange = () => i.files?.length && f([...i.files]); i.click() }

export function Timeline() {
  const p = S.useProject(), u = S.useUI(), z = u.zoom, sc = useRef<HTMLDivElement>(null), ph = useRef<HTMLDivElement>(null), rec = useRef<HTMLDivElement>(null), [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null), bar = barBeats(p), beats = Math.max(endBeat(p) + bar * 8, bar * 32, 1600 / z), W = beats * z, zr = useRef(z), HW = innerWidth < 700 ? 150 : 236
  useRaf(() => {
    const b = engine.now(), x = b * u.zoom, s = sc.current; if (ph.current) ph.current.style.transform = `translateX(${x}px)`
    if (s && engine.playing) { const vw = s.clientWidth - HW; if (x > s.scrollLeft + vw - 40 || x < s.scrollLeft) s.scrollLeft = Math.max(0, x - 60) }
    if (rec.current) { const g = engine.recording && engine.segs.at(-1); rec.current.style.display = g ? 'block' : 'none'; if (g) { rec.current.style.left = g.b * u.zoom + 'px'; rec.current.style.width = Math.max(0, (b - g.b) * u.zoom) + 'px'; const i = p.tracks.findIndex(t => t.id === u.track); rec.current.style.top = 30 + p.tracks.slice(0, i).reduce((a, t) => a + ROW + (t.autoShow ? AUTO : 0), 0) + 'px' } }
  })
  useLayoutEffect(() => { const s = sc.current!; if (zr.current !== z) { const b = engine.now(), vx = b * zr.current - s.scrollLeft, k = vx >= 0 && vx < s.clientWidth ? vx : 0, at = (s.scrollLeft + k) / zr.current; s.scrollLeft = at * z - k; zr.current = z } }, [z])
  useEffect(() => { const s = sc.current!, w = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); S.set({ zoom: clamp(S.getUI().zoom * Math.exp(-e.deltaY * 0.004), 2, 400) }) } }; s.addEventListener('wheel', w, { passive: false }); return () => s.removeEventListener('wheel', w) }, [])
  const beatAt = (e: { clientX: number }) => { const s = sc.current!; return Math.max(0, (e.clientX - s.getBoundingClientRect().left - HW + s.scrollLeft) / z) }
  const every = [1, 2, 4, 8, 16, 32].find(n => n * bar * z > 46) ?? 64
  const ruler = (e: React.PointerEvent) => { if (e.button) return; const a = S.snap(beatAt(e)), el = e.currentTarget as HTMLElement, top = e.clientY - el.getBoundingClientRect().top < 12; if (!top) { engine.seek(a); drag(e, (_x, _y, v) => engine.seek(S.snap(beatAt(v)))) } else { const key = 'l' + uid(); drag(e, (_x, _y, v) => { const b = S.snap(beatAt(v)); if (Math.abs(b - a) > 0.2) S.edit(q => { q.loop = { on: true, a: Math.min(a, b), b: Math.max(a, b) } }, key) }) } }
  const edge = (e: React.PointerEvent, k: 'a' | 'b') => { e.stopPropagation(); const key = 'l' + uid(); drag(e, (_x, _y, v) => S.edit(q => { const b = S.snap(beatAt(v)); q.loop = { ...q.loop, [k]: k === 'a' ? Math.min(b, q.loop.b - 0.25) : Math.max(b, q.loop.a + 0.25) } }, key)) }
  const lane = (e: React.PointerEvent, t: Track) => {
    if (e.button) return; const u = S.getUI(); if (!e.shiftKey) S.set({ track: t.id, clips: [], fxTarget: 'track' }); const s = sc.current!, r = s.getBoundingClientRect(), x0 = e.clientX - r.left + s.scrollLeft - HW, y0 = e.clientY - r.top + s.scrollTop
    drag(e, (dx, dy) => { const b = { x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), w: Math.abs(dx), h: Math.abs(dy) }; setBox(b); let y = 30; const ids: string[] = e.shiftKey ? [...u.clips] : []; for (const q of p.tracks) { if (y < b.y + b.h && y + ROW > b.y) for (const c of q.clips) if (c.start * z < b.x + b.w && (c.start + c.len) * z > b.x) ids.push(c.id); y += ROW + (q.autoShow ? AUTO : 0) } S.set({ clips: [...new Set(ids)] }) }, m => { setBox(null); if (!m) engine.seek(S.snap(beatAt(e))) })
  }
  const dbl = (e: React.MouseEvent, t: Track) => { if (e.target !== e.currentTarget) return; if (t.type === 'audio') return pick(f => S.importFiles(f, S.snap(beatAt(e)), t.id)); if (t.type === 'looper') return S.set({ panel: 'inst' }); const c = newClip({ name: t.name, start: Math.floor(beatAt(e) / bar) * bar, len: bar, notes: [] }); S.editTrack(t.id, x => { x.clips.push(c) }); S.set({ clips: [c.id], track: t.id, panel: 'clip' }) }
  return <div className="tl" ref={sc} style={{ '--hw': HW + 'px' } as React.CSSProperties} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = [...e.dataTransfer.files]; if (f.length) S.importFiles(f, S.snap(beatAt(e)), (e.target as HTMLElement).closest<HTMLElement>('[data-lane]')?.dataset.lane) }}>
    <div className="tin" style={{ width: HW + W }}>
      <div className="rrow"><div className="corner"><button className="add" onClick={addMenu}><Icon n="plus" s={17} />Aggiungi traccia</button></div><div className="ruler" onPointerDown={ruler} title="Trascina in alto per creare un loop, in basso per spostare il cursore">{Array.from({ length: Math.ceil(beats / bar / every) }, (_, i) => <span key={i} style={{ left: i * every * bar * z }}>{i * every + 1}</span>)}<div className={`lreg ${p.loop.on ? 'on' : ''}`} style={{ left: p.loop.a * z, width: (p.loop.b - p.loop.a) * z }}><i onPointerDown={e => edge(e, 'a')} /><i onPointerDown={e => edge(e, 'b')} /></div></div></div>
      {p.tracks.map((t, i) => <div className={`trow ${u.track === t.id ? 'sel' : ''}`} key={t.id}><Head t={t} i={i} p={p} /><div className="lanes" style={{ backgroundSize: `${bar * z}px 100%, ${(z >= 14 ? 1 : bar) * z}px 100%` }}><div className="lane" data-lane={t.id} style={{ height: ROW }} onPointerDown={e => lane(e, t)} onDoubleClick={e => dbl(e, t)} onContextMenu={e => { if (e.target === e.currentTarget) menu(e, [{ n: 'Incolla qui', off: !S.hasBoard(), f: () => { S.set({ track: t.id }); S.paste(beatAt(e)) } }, { n: 'Importa file…', f: () => pick(f => S.importFiles(f, S.snap(beatAt(e)), t.id)) }]) }}>{t.clips.map(c => <ClipView key={c.id} c={c} t={t} z={z} sel={u.clips.includes(c.id)} bpm={p.bpm} />)}</div>{t.autoShow && <AutoLane t={t} z={z} W={W} />}</div></div>)}
      <div className="empty" style={{ width: `min(100%, 100vw)` }}>{p.tracks.length ? <p>Trascina qui file audio o MIDI per creare nuove tracce.</p> : <><h2>Da dove cominciamo?</h2><div className="starts"><button onClick={() => S.addTrack('audio')}><Icon n="mic" s={28} />Registra la voce</button><button onClick={() => S.addTrack('drums')}><Icon n="drum" s={28} />Crea un beat</button><button onClick={() => S.addTrack('instrument')}><Icon n="inst" s={28} />Suona uno strumento</button><button onClick={() => S.set({ side: 'ideas' })}><Icon n="idea" s={28} />Genera un'idea</button></div><p>Oppure trascina qui i tuoi file audio e MIDI.</p></>}</div>
      <div className="phbox" style={{ left: HW }}><Peers z={z} /><div className="ph" ref={ph} /><div className="recbox" ref={rec} style={{ height: ROW }} />{box && <div className="marq" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}</div>
    </div></div>
}
export { buffers }
