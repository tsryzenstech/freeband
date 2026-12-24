import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { db, filesOf } from '../db'
import { COLORS, SCALES, uid, type Clip, type Note, type Preset, type Project, type Track } from '../types'
import { writeMidi } from '../midi'
import { PACKS, PART_LEN, partInst, pattern } from './packs'
import { buffers, render } from './engine'
import { FX } from './fx'
import { chans, work } from './work'

export function wav(chs: Float32Array[], sr: number, bits: 16 | 24 | 32 = 24): Blob {
  const n = chs[0].length, B = bits / 8, C = chs.length, b = new ArrayBuffer(44 + n * C * B), d = new DataView(b), S = (o: number, s: string) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)))
  S(0, 'RIFF'); d.setUint32(4, 36 + n * C * B, true); S(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, bits === 32 ? 3 : 1, true); d.setUint16(22, C, true); d.setUint32(24, sr, true); d.setUint32(28, sr * C * B, true); d.setUint16(32, C * B, true); d.setUint16(34, bits, true); S(36, 'data'); d.setUint32(40, n * C * B, true)
  let o = 44
  for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) { const x = chs[c][i]; if (bits === 32) d.setFloat32(o, x, true); else { const y = Math.max(-1, Math.min(1, x)); if (bits === 16) d.setInt16(o, Math.round(y * 32767 + (Math.random() - Math.random()) * 0.5) | 0, true); else { const v = Math.round(y * 8388607); d.setUint8(o, v & 255); d.setInt16(o + 1, v >> 8, true) } } o += B }
  return new Blob([b], { type: 'audio/wav' })
}
export async function mp3(chs: Float32Array[], sr: number, kbps: number, prog?: (p: number) => void): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs'), e = new Mp3Encoder(2, sr, kbps), out: Uint8Array[] = [], L = chs[0], R = chs[1] ?? L, N = 1152
  const q = (x: Float32Array, i: number) => Int16Array.from(x.subarray(i, i + N), v => Math.max(-1, Math.min(1, v)) * 32767)
  for (let i = 0, k = 0; i < L.length; i += N, k++) { const b = e.encodeBuffer(q(L, i), q(R, i)); if (b.length) out.push(new Uint8Array(b)); if (k % 400 === 0) { prog?.(i / L.length); await new Promise(r => setTimeout(r)) } }
  const b = e.flush(); if (b.length) out.push(new Uint8Array(b)); return new Blob(out as BlobPart[], { type: 'audio/mpeg' })
}
export async function storeAudio(chs: Float32Array[], sr: number, name: string) { const b = wav(chs, sr, 32), id = uid(); await db.files.put({ id, name, blob: b }); const a = new AudioBuffer({ length: Math.max(1, chs[0].length), numberOfChannels: chs.length, sampleRate: sr }); chs.forEach((c, i) => a.copyToChannel(c as Float32Array<ArrayBuffer>, i)); buffers.set(id, a); return id }
export function save(b: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name.replace(/[\\/:*?"<>|]/g, '_'); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000) }

/** Note di una clip in beat assoluti, con ripetizioni e tagli applicati. */
export function flatNotes(c: Clip): Note[] { const o: Note[] = [], L = c.loop || Infinity, end = c.start + c.len; for (let a = c.start; a < end; a += L) { const z = Math.min(a + L, end); for (const n of c.notes ?? []) { const s = a + n.s - c.offset; if (n.s >= c.offset - 1e-6 && s < z) o.push({ ...n, s, d: Math.min(n.d, z - s) }) } } return o }
export function midiOf(p: Project, only?: Track) {
  const tr = (only ? [only] : p.tracks).filter(t => t.type !== 'audio').flatMap(t => {
    const n = t.clips.filter(c => !c.muted).flatMap(flatNotes)
    if (t.type !== 'looper') return [{ name: t.name, drums: t.type !== 'instrument', notes: n }]
    const k = PACKS[t.pack ?? 'notturno'], parts = new Map<number, Note[]>()
    for (const x of n) { if (t.cells?.[x.p]) continue; const q = Math.floor(x.p / 8); if (!parts.has(q)) parts.set(q, []); for (let a = 0; a < x.d; a += PART_LEN) for (const m of pattern(k, q, x.p % 8)) if (a + m.s < x.d) parts.get(q)!.push({ ...m, s: x.s + a + m.s, d: Math.min(m.d, x.d - a - m.s) }) }
    return [...parts].map(([q, notes]) => ({ name: `${t.name} ${q + 1}`, drums: !partInst(k, q), notes }))
  })
  return new Blob([writeMidi(p.bpm, p.sig, tr) as BlobPart], { type: 'audio/midi' })
}
export async function mixdown(p: Project, o: { fmt: 'wav16' | 'wav24' | 'mp3'; lufs?: number; from?: number; to?: number }, prog: (s: string) => void) {
  prog('Rendering del mix…'); const b = await render(p, { from: o.from, to: o.to }), chs = chans(b)
  let l = await work<number>('lufs', [chs, b.sampleRate]), peak = 0; for (const c of chs) for (const v of c) peak = Math.max(peak, Math.abs(v))
  if (o.lufs !== undefined && isFinite(l)) { const want = 10 ** ((o.lufs - l) / 20); await gainLimit(chs, want, b.sampleRate); l = await work<number>('lufs', [chs, b.sampleRate]) } else if (peak > 0.99) await gainLimit(chs, 1, b.sampleRate)
  const blob = o.fmt === 'mp3' ? await mp3(chs, b.sampleRate, 320, x => prog(`Codifica MP3 ${Math.round(x * 100)}%`)) : wav(chs, b.sampleRate, o.fmt === 'wav16' ? 16 : 24)
  return { blob, lufs: l, ext: o.fmt === 'mp3' ? 'mp3' : 'wav' }
}
/** Guadagno con limiter lookahead a -1 dBFS: niente clipping quando si alza il volume. */
export async function gainLimit(chs: Float32Array[], g: number, sr: number) {
  const n = chs[0].length, W = Math.floor(sr * 0.005), C = 0.89, need = new Float32Array(n); for (let i = 0; i < n; i++) { let m = 0; for (const c of chs) m = Math.max(m, Math.abs(c[i] * g)); need[i] = m > C ? C / m : 1 }
  const dq = new Int32Array(n + W + 1); let h = 0, t = 0, e = 1, acc = 0; const rel = Math.exp(-1 / (sr * 0.08)), mn = new Float32Array(n), box = new Float32Array(n)
  for (let i = n - 1; i >= 0; i--) { while (t > h && need[dq[t - 1]] >= need[i]) t--; dq[t++] = i; if (dq[h] > i + W) h++; mn[i] = need[dq[h]] }
  for (let i = 0; i < n; i++) { e = mn[i] < e ? mn[i] : Math.min(mn[i], 1 - (1 - e) * rel); mn[i] = e }
  for (let i = 0; i < n; i++) { acc += mn[i] - (i > W ? mn[i - W - 1] : i === 0 ? -W * mn[0] : mn[0]); box[i] = Math.min(need[i], acc / (W + 1)) }
  for (const c of chs) for (let i = 0; i < n; i++) c[i] *= g * box[i]
}
export async function stems(p: Project, wet: boolean, prog: (s: string) => void) {
  const z: Record<string, Uint8Array> = {}; let i = 0
  for (const t of p.tracks.filter(t => t.clips.length)) { prog(`Stem ${++i}: ${t.name}`); const b = await render(p, { track: t.id, raw: !wet }); z[`${String(i).padStart(2, '0')} ${t.name.replace(/[\\/:*?"<>|]/g, '_')}.wav`] = new Uint8Array(await wav(chans(b), b.sampleRate).arrayBuffer()) }
  z['midi.mid'] = new Uint8Array(await midiOf(p).arrayBuffer()); return new Blob([zipSync(z, { level: 0 }) as BlobPart], { type: 'application/zip' })
}
/** Ripulisce un documento scritto da altri: effetti sconosciuti e colori che non sono colori. */
export function sanitize(p: Project): Project {
  const fx = (l: unknown) => (Array.isArray(l) ? l : []).filter(f => f && Object.hasOwn(FX, f.type)).map(f => ({ ...f, params: { ...f.params } })), bus = (b: any, name: string) => ({ name: String(b?.name ?? name), vol: Number(b?.vol ?? 1) || 0, fx: fx(b?.fx) })
  return { ...p, name: String(p.name ?? 'Progetto'), lyrics: String(p.lyrics ?? ''), bpm: Math.max(30, Math.min(300, Number(p.bpm) || 120)), sig: Array.isArray(p.sig) ? p.sig : [4, 4], loop: p.loop ?? { on: false, a: 0, b: 16 }, scale: SCALES[p.scale] ? p.scale : 0, key: Number(p.key) || 0, master: bus(p.master, 'Master'), aux: [bus(p.aux?.[0], 'Aux A'), bus(p.aux?.[1], 'Aux B')], tracks: p.tracks.map(cleanTrack) }
}
export const cleanTrack = (t: Track): Track => ({ ...t, name: String(t.name), monitor: undefined, color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : COLORS[0], fx: t.fx.filter(f => f && Object.hasOwn(FX, f.type)), sends: Array.isArray(t.sends) ? t.sends : [0, 0], auto: t.auto && typeof t.auto === 'object' ? t.auto : {} })
export async function packProject(p: Project) {
  const z: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify({ format: 'freeband', version: 1, project: { ...p, cloud: undefined } })) }, names: Record<string, string> = {}
  for (const id of filesOf(p)) { const f = await db.files.get(id); if (f) { z['audio/' + id] = new Uint8Array(await f.blob.arrayBuffer()); names[id] = f.name } }
  z['files.json'] = strToU8(JSON.stringify(names)); return new Blob([zipSync(z, { level: 1 }) as BlobPart], { type: 'application/zip' })
}
export async function unpackProject(b: ArrayBuffer): Promise<Project | undefined> {
  const z = unzipSync(new Uint8Array(b)); if (!z['project.json']) return
  const j = JSON.parse(strFromU8(z['project.json'])); if (j.format !== 'freeband' || !Array.isArray(j.project?.tracks)) throw new Error('File progetto non riconosciuto')
  const names = z['files.json'] ? JSON.parse(strFromU8(z['files.json'])) : {}, map: Record<string, string> = {}
  for (const k of Object.keys(z)) if (k.startsWith('audio/')) { const o = k.slice(6), id = uid(); map[o] = id; await db.files.put({ id, name: names[o] ?? o, blob: new Blob([z[k] as BlobPart]) }) }
  const p = JSON.parse(JSON.stringify(j.project), (k, v) => k === 'file' && typeof v === 'string' ? map[v] ?? v : v) as Project
  return { ...sanitize(p), id: uid(), updated: Date.now(), cloud: undefined }
}
export const packPreset = (p: Preset) => new Blob([JSON.stringify({ format: 'freeband-preset', version: 1, name: p.name, fx: p.fx.map(({ type, on, params }) => ({ type, on, params })) }, null, 2)], { type: 'application/json' })
export function unpackPreset(s: string): Preset { const j = JSON.parse(s); if (j.format !== 'freeband-preset' || !Array.isArray(j.fx)) throw new Error('Preset non riconosciuto'); return { id: uid(), name: String(j.name || 'Preset importato'), group: 'I miei preset', user: true, fx: j.fx.filter((f: any) => FX[f.type]).map((f: any) => ({ id: uid(), type: f.type, on: f.on !== false, params: Object.fromEntries(FX[f.type].p.map(d => [d.k, Math.max(d.min, Math.min(d.max, Number(f.params?.[d.k] ?? d.def) || 0))])) })) } }
