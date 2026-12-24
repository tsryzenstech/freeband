import { produce, setAutoFreeze } from 'immer'
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { buffers, decode, engine, loadFile, synthOf, type RecResult } from './audio/engine'
import { cloneFx } from './audio/fx'
import { storeAudio } from './audio/export'
import { chans, work } from './audio/work'
import { parseMidi } from './midi'
import { guess } from './migrate'
import { barBeats, clamp, newClip, newProject, newTrack, uid, type Clip, type Note, type Preset, type Project, type Track, type TrackType } from './types'
setAutoFreeze(false)
export type Panel = 'clip' | 'fx' | 'inst' | 'mix' | null
export interface UI {
  view: 'home' | 'studio'; track?: string; clips: string[]; panel: Panel; side: 'sounds' | 'ideas' | 'lyrics' | 'tuner' | 'collab' | null
  zoom: number; snap: number; dialog: null | 'export' | 'migrate' | 'versions' | 'settings' | 'keys' | 'master' | 'save' | 'account'; keys: boolean; octave: number
  metro: boolean; countIn: boolean; mic: string; offset: number; busy: string; toast: string; light: boolean; saved: boolean; fxTarget: 'track' | 'master' | 'aux0' | 'aux1'
}
const prefs = () => { try { return JSON.parse(localStorage.getItem('freeband') || '{}') } catch { return {} } }
let ui: UI = { view: 'home', clips: [], panel: null, side: null, zoom: 26, snap: 0.25, dialog: null, keys: false, octave: 4, metro: false, countIn: true, mic: '', offset: 0, busy: '', toast: '', light: false, saved: true, fxTarget: 'track', ...prefs() }
let proj: Project = newProject(), past: Project[] = [], future: Project[] = [], tag = '', tagAt = 0
const subs = new Set<() => void>(), sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }, emit = () => subs.forEach(f => f())
export const useUI = () => useSyncExternalStore(sub, () => ui)
export const useProject = () => useSyncExternalStore(sub, () => proj)
export const getUI = () => ui
export const getP = () => proj
export const subscribe = sub
export const canUndo = () => past.length > 0, canRedo = () => future.length > 0
let tt = 0
export function set(u: Partial<UI>) {
  ui = { ...ui, ...u }; engine.metro = ui.metro
  if (u.toast) { clearTimeout(tt); tt = window.setTimeout(() => set({ toast: '' }), 5000) }
  const { zoom, snap, metro, countIn, mic, offset, light } = ui; try { localStorage.setItem('freeband', JSON.stringify({ zoom, snap, metro, countIn, mic, offset, light })) } catch { /* navigazione privata */ } emit()
}
export const toast = (t: string) => set({ toast: t })
let timer = 0
function changed() { engine.load(proj); ui = { ...ui, saved: false }; clearTimeout(timer); timer = window.setTimeout(saveNow, 700); emit() }
export async function saveNow() { clearTimeout(timer); if (ui.saved) return; const p = proj; try { await db.projects.put({ ...p, updated: Date.now() }); if (p === proj) set({ saved: true }) } catch (e) { toast('Salvataggio non riuscito: ' + (e as Error).message) } }
const dirty = (n: Project) => n !== proj && proj.cloud ? { ...n, cloud: { ...proj.cloud, dirty: true } } : n
/** Applica un aggiornamento esterno anche alla cronologia: annullare non cancella il lavoro degli altri. */
export function mapAll(f: (p: Project) => Project) { proj = f(proj); past = past.map(f); future = future.map(f); tag = ''; changed(); const ids = new Set(proj.tracks.flatMap(t => t.clips.map(c => c.id))); set({ clips: ui.clips.filter(i => ids.has(i)), track: proj.tracks.some(t => t.id === ui.track) ? ui.track : proj.tracks[0]?.id }) }
export function setCloud(c: Project['cloud']) { proj = { ...proj, cloud: c }; changed() }
/** Modifica il progetto. Modifiche ravvicinate con lo stesso `key` contano come un solo passo di annulla. */
export function edit(f: (p: Project) => void, key = '') {
  const n = dirty(produce(proj, d => { f(d as Project) })); if (n === proj) return
  if (!key || key !== tag || Date.now() - tagAt > 1200) { past.push(proj); if (past.length > 200) past.shift() } tag = key; tagAt = Date.now(); future = []; proj = n; changed()
}
export function undo() { const x = past.pop(); if (x) { future.push(proj); proj = dirty(x); tag = ''; changed() } }
export function redo() { const x = future.pop(); if (x) { past.push(proj); proj = dirty(x); tag = ''; changed() } }
export const T = (p: Project, id?: string) => p.tracks.find(t => t.id === id)
export const editTrack = (id: string, f: (t: Track) => void, key = '') => edit(p => { const t = T(p, id); if (t) f(t) }, key)
export const findClip = (p: Project, id: string) => { for (const t of p.tracks) { const c = t.clips.find(c => c.id === id); if (c) return { t, c } } }
export const editClip = (id: string, f: (c: Clip, t: Track) => void, key = '') => edit(p => { const x = findClip(p, id); if (x) f(x.c, x.t) }, key)

export async function openProject(p: Project) { engine.stop(); engine.pos = 0; proj = p; past = []; future = []; tag = ''; engine.load(p); set({ view: 'studio', track: p.tracks[0]?.id, clips: [], panel: null, saved: true, fxTarget: 'track' }); for (const t of p.tracks) for (const c of t.clips) if (c.file && !buffers.has(c.file)) loadFile(c.file).then(b => { if (!b) toast(`Manca il file audio di "${c.name}"`); emit() }).catch(() => toast(`Audio non leggibile: "${c.name}"`)) }
export async function createProject(name?: string, f?: (p: Project) => void) { const p = newProject(name); f?.(p); await db.projects.put(p); navigator.storage?.persist?.(); await openProject(p) }
export async function goHome() { engine.stop(); await saveNow(); set({ view: 'home', dialog: null, side: null, panel: null }) }
export async function snapshot(label: string) { await db.versions.put({ id: uid(), project: proj.id, at: Date.now(), label, data: proj }) }

export function addTrack(type: TrackType, o: Partial<Track> = {}) { const t = newTrack(type, proj.tracks.length, o); edit(p => { p.tracks.push(t) }); set({ track: t.id, clips: [], ...(type === 'audio' ? {} : { panel: 'inst' as Panel }) }); return t.id }
export function delTrack(id: string) { edit(p => { p.tracks = p.tracks.filter(t => t.id !== id) }); if (ui.track === id) set({ track: proj.tracks[0]?.id, clips: [] }) }
export function dupTrack(id: string) { edit(p => { const i = p.tracks.findIndex(t => t.id === id); if (i < 0) return; const s: Track = JSON.parse(JSON.stringify(p.tracks[i])), map: Record<string, string> = {}; s.id = uid(); s.name += ' copia'; s.clips.forEach(c => { c.id = uid() }); s.fx.forEach(f => { const n = uid(); map[f.id] = n; f.id = n }); s.auto = Object.fromEntries(Object.entries(s.auto).map(([k, v]) => { const [a, b] = k.split('.'); return [b ? `${map[a]}.${b}` : k, v] })); p.tracks.splice(i + 1, 0, s) }) }
export function applyPreset(x: Preset) { const fx = cloneFx(x.fx), k = ui.fxTarget; edit(p => { if (k === 'track') { const t = T(p, ui.track); if (!t) return; for (const a of Object.keys(t.auto)) if (a.includes('.')) delete t.auto[a]; if (t.autoShow?.includes('.')) t.autoShow = 'vol'; t.fx = fx } else if (k === 'master') p.master.fx = fx; else p.aux[k === 'aux0' ? 0 : 1].fx = fx }) }

// ---------- modifica clip ----------
const spb = () => 60 / proj.bpm
export const snap = (b: number) => ui.snap ? Math.round(b / ui.snap) * ui.snap : b
let board: { ti: number; c: Clip }[] = []
export const hasBoard = () => board.length > 0
export function copy() { const o: typeof board = []; proj.tracks.forEach((t, ti) => t.clips.forEach(c => ui.clips.includes(c.id) && o.push({ ti, c }))); if (o.length) board = o }
export function delClips() { edit(p => { for (const t of p.tracks) t.clips = t.clips.filter(c => !ui.clips.includes(c.id)) }); set({ clips: [] }) }
const okOn = (c: Clip, t: Track) => c.file ? t.type === 'audio' : t.type !== 'audio'
export function paste(at = engine.now()) { if (!board.length) return; const m = Math.min(...board.map(b => b.c.start)), ids: string[] = [], base = board.length === 1 && T(proj, ui.track) && okOn(board[0].c, T(proj, ui.track)!) ? proj.tracks.findIndex(t => t.id === ui.track) - board[0].ti : 0; edit(p => { for (const b of board) { const t = p.tracks[b.ti + base]; if (!t || !okOn(b.c, t)) continue; const c = { ...structuredClone(b.c), id: uid(), start: snap(at) + b.c.start - m }; ids.push(c.id); t.clips.push(c) } }); set({ clips: ids }) }
export function duplicate() { const s = proj.tracks.flatMap(t => t.clips.filter(c => ui.clips.includes(c.id))); if (!s.length) return; const a = Math.min(...s.map(c => c.start)), w = Math.max(...s.map(c => c.start + c.len)) - a, ids: string[] = []; edit(p => { for (const t of p.tracks) for (const c of t.clips.filter(c => ui.clips.includes(c.id))) { const n = { ...structuredClone(c), id: uid(), start: c.start + w }; ids.push(n.id); t.clips.push(n) } }); set({ clips: ids }) }
/** Sposta l'inizio di una clip di `d` beat mantenendo il contenuto fermo. */
export function trimStart(c: Clip, d: number) { const k = c.file ? spb() : 1; if (c.loop) { c.offset = c.offset + 0; const full = Math.floor(d / c.loop); if (Math.abs(d - full * c.loop) > 1e-6) { delete c.loop; c.offset += d * k } } else c.offset += d * k; c.start += d; c.len -= d }
export function split(at = engine.now()) {
  const sel = ui.clips.length ? ui.clips : (T(proj, ui.track)?.clips.map(c => c.id) ?? []); let n = 0
  edit(p => { for (const t of p.tracks) for (const c of [...t.clips]) { if (!sel.includes(c.id) || at <= c.start + 0.01 || at >= c.start + c.len - 0.01) continue; n++; if (c.loop) { for (const x of unloop(c)) if (at > x.start + 0.01 && at < x.start + x.len - 0.01) cut(t, x, at); else t.clips.push(x); t.clips.splice(t.clips.indexOf(c), 1) } else cut(t, c, at) } })
  if (!n) toast('Porta il cursore sopra una clip per dividerla')
}
function cut(t: Track, c: Clip, at: number) { const r: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid(), fadeIn: 0 }; trimStart(r, at - c.start); if (r.notes) r.notes = r.notes.filter(n => n.s >= r.offset - 1e-6); c.len = at - c.start; c.fadeOut = 0; if (!t.clips.includes(c)) t.clips.push(c); t.clips.push(r) }
const unloop = (c: Clip): Clip[] => { const o: Clip[] = []; for (let a = 0; a < c.len - 1e-6; a += c.loop!) o.push({ ...JSON.parse(JSON.stringify(c)), id: uid(), start: c.start + a, len: Math.min(c.loop!, c.len - a), loop: undefined, fadeIn: 0, fadeOut: 0 }); return o }
/** Unisce le clip MIDI selezionate di ogni traccia. */
export async function merge() { const { flatNotes } = await import('./audio/export'); edit(p => { for (const t of p.tracks) { const s = t.clips.filter(c => ui.clips.includes(c.id) && c.notes); if (s.length < 2) continue; const a = Math.min(...s.map(c => c.start)), z = Math.max(...s.map(c => c.start + c.len)); const n = s.flatMap(flatNotes).map(x => ({ ...x, s: x.s - a })); t.clips = t.clips.filter(c => !s.includes(c)); t.clips.push(newClip({ name: s[0].name, start: a, len: z - a, notes: n })) } }) }
export function setBpm(b: number) { b = clamp(Math.round(b * 100) / 100, 30, 300); edit(p => { const r = b / p.bpm; for (const t of p.tracks) for (const c of t.clips) if (c.file) { if (c.follow) { c.stretch = (c.stretch ?? 1) / r; c.offset /= r } else { c.len *= r; if (c.loop) c.loop *= r; c.fadeIn *= r; c.fadeOut *= r } } p.bpm = b }, 'bpm') }

// ---------- file ----------
export const AUDIO = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff|webm|mp4|mov)$/i
export async function addAudioFile(f: File | Blob, name: string) { const b = await decode(await f.arrayBuffer()).catch(() => { throw new Error(`"${name}": formato non leggibile da questo browser`) }), id = uid(); await db.files.put({ id, name, blob: f }); buffers.set(id, b); return { id, b } }
export async function importFiles(files: File[], at = 0, track?: string) {
  set({ busy: 'Importazione…' }); const err: string[] = []
  for (const f of files) try {
    if (/\.midi?$/i.test(f.name)) importMidi(await f.arrayBuffer(), f.name, at)
    else if (AUDIO.test(f.name) || f.type.startsWith('audio/') || f.type.startsWith('video/')) { const { id, b } = await addAudioFile(f, f.name), c = newClip({ name: f.name.replace(/\.\w+$/, ''), start: at, len: b.duration / spb(), file: id }); const t = T(proj, track); if (t?.type === 'audio') { editTrack(t.id, x => { x.clips.push(c) }); at += c.len } else addTrack('audio', { name: guess(f.name).label, clips: [c] }) }
    else err.push(`"${f.name}" non è un file audio o MIDI`)
  } catch (e) { err.push((e as Error).message) }
  set({ busy: '', toast: err.join(' · ') || 'Importato' })
}
export function midiTracks(buf: ArrayBuffer, name: string, at: number, n0: number): { bpm: number; tracks: Track[] } { const m = parseMidi(buf); return { bpm: m.bpm, tracks: m.tracks.map((x, i) => { const g = guess(x.name.startsWith('Traccia ') ? name : x.name), len = Math.ceil(Math.max(1, ...x.notes.map(q => q.s + q.d)) / 4) * 4; return newTrack(x.drums ? 'drums' : g.type, n0 + i, { name: g.label, ...(x.drums || !g.preset ? {} : { preset: g.preset }), clips: [newClip({ name: g.label, start: at, len, notes: x.notes })] }) }) } }
function importMidi(b: ArrayBuffer, name: string, at: number) { const m = midiTracks(b, name, at, proj.tracks.length); edit(p => { if (!p.tracks.length) p.bpm = m.bpm; p.tracks.push(...m.tracks) }) }

// ---------- operazioni audio ----------
export async function busy<X>(label: string, f: () => Promise<X>): Promise<X | undefined> { set({ busy: label }); try { return await f() } catch (e) { toast((e as Error).message || 'Qualcosa è andato storto') } finally { set({ busy: '' }) } }
export const normalize = (c: Clip) => { const b = buffers.get(c.file!); if (!b) return; let m = 0; const r = 1 / (c.stretch ?? 1), a = Math.floor(c.offset * r * b.sampleRate), z = Math.min(b.length, a + Math.ceil(c.len * spb() * r * b.sampleRate)); for (const x of chans(b)) for (let i = c.reverse ? 0 : a; i < (c.reverse ? b.length : z); i++) m = Math.max(m, Math.abs(x[i])); if (m) editClip(c.id, k => { k.gain = Math.min(8, 0.95 / m) }) }
export const splitStems = (c: Clip) => busy('Separazione delle parti…', async () => { const b = (await loadFile(c.file!))!, r = await work<Float32Array[][]>('split', [chans(b), b.sampleRate], q => set({ busy: `Separazione delle parti… ${Math.round(q * 100)}%` })), n = ['Voce', 'Batteria', 'Basso', 'Altro'], ids: string[] = []; for (let i = 0; i < 4; i++) ids.push(await storeAudio(r[i], b.sampleRate, `${c.name} – ${n[i]}`)); edit(p => { const x = findClip(p, c.id); if (!x) return; x.c.muted = true; const i = p.tracks.indexOf(x.t); p.tracks.splice(i + 1, 0, ...ids.map((f, j) => newTrack('audio', i + 1 + j, { name: n[j], clips: [{ ...JSON.parse(JSON.stringify(x.c)), id: uid(), muted: false, file: f, takes: undefined, name: `${c.name} – ${n[j]}` }] }))) }); toast('Quattro nuove tracce create; la clip originale è in muto') })
export const audioToMidi = (c: Clip) => busy('Ascolto della melodia…', async () => { const b = (await loadFile(c.file!))!, k = c.stretch ?? 1, n = (await work<Note[]>('notes', [chans(b), b.sampleRate])).map(x => ({ ...x, p: x.p + (c.pitch ?? 0), s: (x.s * k - c.offset) / spb(), d: (x.d * k) / spb() })).filter(x => x.s >= 0 && x.s < c.len); if (!n.length) throw new Error('Nessuna melodia riconosciuta: serve una sola voce o strumento alla volta'); edit(p => { const i = p.tracks.findIndex(t => t.clips.some(x => x.id === c.id)); p.tracks.splice(i + 1, 0, newTrack('instrument', i + 1, { name: c.name + ' (MIDI)', clips: [newClip({ name: c.name, start: c.start, len: c.len, notes: n })] })) }) })
export const fitTempo = (c: Clip) => busy('Rilevamento del tempo…', async () => { const b = (await loadFile(c.file!))!, bpm = await work<number>('bpm', [chans(b), b.sampleRate]); return bpm })
export const bounce = (id: string) => busy('Conversione in audio…', async () => { const { render } = await import('./audio/engine'), t = T(proj, id)!, b = await render(proj, { track: id }), f = await storeAudio(chans(b), b.sampleRate, t.name); edit(p => { const i = p.tracks.findIndex(x => x.id === id); p.tracks[i].mute = true; p.tracks.splice(i + 1, 0, newTrack('audio', i + 1, { name: t.name + ' (audio)', vol: 1, clips: [newClip({ name: t.name, len: b.duration / spb(), file: f })] })) }) })

// ---------- registrazione ----------
export async function toggleRecord() {
  if (engine.recording) { const r = await engine.stopRecord(ui.offset); if (r) await commit(r); return }
  if (engine.playing) engine.stop()
  let t = T(proj, ui.track); if (!t) { const id = addTrack('audio'); t = T(proj, id)! } if (t.type === 'looper') return toast('Sul Looper usa "Registra scene" nel pannello')
  try { await engine.record(t, ui.mic, ui.countIn ? barBeats(proj) : 0) } catch (e) { toast((e as Error).name === 'NotAllowedError' ? 'Il browser non ha il permesso di usare il microfono' : 'Microfono non disponibile: ' + (e as Error).message) }
}
async function commit(r: RecResult) {
  const t = T(proj, r.trackId); if (!t) return
  if (r.notes) { if (!r.notes.length) return; const m = barBeats(proj), a = Math.max(0, Math.floor(Math.min(...r.notes.map(n => n.s)) / m) * m), z = Math.ceil(Math.max(...r.notes.map(n => n.s + n.d)) / m) * m, c = newClip({ name: t.name, start: a, len: Math.max(m, z - a), notes: r.notes.map(n => ({ ...n, s: Math.max(0, n.s - a) })) }); editTrack(t.id, x => { x.clips.push(c) }); return set({ clips: [c.id] }) }
  const { chs, sr, t0 } = r.audio!, id = await storeAudio(chs, sr, `${t.name} ${new Date().toLocaleTimeString('it')}`), dur = chs[0].length / sr
  // in loop ogni passaggio diventa un take della stessa clip
  const segs = r.segs.map(s => ({ b: s.b, off: s.t - t0, len: Math.min(s.end - s.t, dur - (s.t - t0)) })).filter(s => s.len > 0.05); if (!segs.length) return
  const lp = segs.filter(s => Math.abs(s.b - segs.at(-1)!.b) < 0.01), out: Clip[] = [], mk = (s: typeof segs, main: typeof segs[0]) => newClip({ name: t.name, start: main.b + Math.max(0, -main.off) / spb(), len: (main.len - Math.max(0, -main.off)) / spb(), offset: Math.max(0, main.off), file: id, takes: s.length > 1 ? s.map(x => ({ file: id, offset: Math.max(0, x.off) })) : undefined })
  if (segs.length === 1 || lp.length === segs.length) out.push(mk(segs, segs.reduce((a, b) => (b.len >= a.len - 0.05 ? b : a)))); else { out.push(mk([segs[0]], segs[0])); const q = segs.slice(1); out[0].len = Math.min(out[0].len, q[0].b > out[0].start ? q[0].b - out[0].start : out[0].len); if (q[0].b <= out[0].start) out.length = 0; out.push(mk(q, q.reduce((a, b) => (b.len >= a.len - 0.05 ? b : a)))) }
  editTrack(t.id, x => { x.clips.push(...out) }); set({ clips: [out.at(-1)!.id] })
}
export { synthOf }
