import { unzipSync } from 'fflate'
import { buffers, decode } from './audio/engine'
import { chans, work } from './audio/work'
import { db } from './db'
import { bpmFromName, guess, isMixdown } from './migrate'
import * as S from './store'
import { newClip, newProject, newTrack, uid, type Project } from './types'
export interface Item { path: string; blob: Blob; stamp?: string }
export interface Group { name: string; items: Item[]; stamps: string[] }
const isMidi = (n: string) => /\.midi?$/i.test(n), usable = (n: string) => (S.AUDIO.test(n) || isMidi(n)) && !/__MACOSX|(^|\/)\._/.test(n), isZip = (n: string) => /\.zip$/i.test(n)
const file = (n: string) => n.split('/').pop()!, stem = (n: string) => file(n).replace(/\.[^.]+$/, '')

/** Lists a zip's file names from its directory at the end, without reading the whole file. */
export async function zipNames(b: Blob): Promise<string[]> {
  const from = Math.max(0, b.size - 65557), t = new DataView(await b.slice(from).arrayBuffer()); let e = t.byteLength - 22; while (e >= 0 && t.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) return []
  const size = t.getUint32(e + 12, true), at = t.getUint32(e + 16, true), d = new DataView(await b.slice(at, at + size).arrayBuffer()), o: string[] = []
  for (let i = 0; i + 46 <= d.byteLength && d.getUint32(i, true) === 0x02014b50;) { const n = d.getUint16(i + 28, true); o.push(new TextDecoder().decode(new Uint8Array(d.buffer, i + 46, n))); i += 46 + n + d.getUint16(i + 30, true) + d.getUint16(i + 32, true) } return o
}
/** "Song - Vocals.wav" and "Song - Drums.wav" belong together. Returns the shared song name, if any. */
const songOf = (n: string) => { const m = /^(.*\p{L}{2,}.*?)(?:\s[-–]\s|_)[^-–_]+$/u.exec(stem(n))?.[1]?.trim(); return m && !/^(drums?|bass|vocals?|vox|voice|guitars?|synth|piano|lead|pad|keys|perc\w*|fx|audio|track|new recording|recording)\b/i.test(m) ? m : '' }

/** One zip = one project, one folder = one project; loose files are grouped by song name. */
export async function group(items: Item[]): Promise<{ groups: Group[]; rest: Group | null }> {
  const g = new Map<string, Group>(), put = (k: string, name: string, i: Item) => { if (!g.has(k)) g.set(k, { name, items: [], stamps: [] }); const x = g.get(k)!; x.items.push(i); if (i.stamp) x.stamps.push(i.stamp) }, loose: Item[] = []
  for (const i of items) { if (isZip(i.path)) { if ((await zipNames(i.blob)).some(usable)) put('z' + i.path + (i.stamp ?? uid()), stem(i.path), i) } else if (usable(i.path)) { const d = i.path.split('/').slice(0, -1); if (d.length) put('d' + d.join('/'), d.at(-1)!, i); else loose.push(i) } }
  const songs = new Map<string, Item[]>(); for (const i of loose) { const s = songOf(i.path); songs.set(s, [...(songs.get(s) ?? []), i]) }
  const rest: Item[] = []; for (const [s, l] of songs) if (s && l.length > 1) l.forEach(i => put('s' + s, s, i)); else rest.push(...l)
  return { groups: [...g.values()], rest: rest.length ? { name: 'Imported project', items: rest, stamps: rest.flatMap(i => i.stamp ?? []) } : null }
}

export async function build(g: Group, say: (s: string) => void): Promise<{ project: Project; skipped: string[] }> {
  let l: { name: string; blob: Blob }[] = []
  for (const i of g.items) if (isZip(i.path)) { say('Unpacking'); for (const [n, d] of Object.entries(unzipSync(new Uint8Array(await i.blob.arrayBuffer()), { filter: e => usable(e.name) }))) l.push({ name: file(n), blob: new Blob([d as BlobPart]) }) } else l.push({ name: file(i.path), blob: i.blob })
  if (l.length > 1 && l.some(f => !isMixdown(f.name))) l = l.filter(f => !isMixdown(f.name)) // a mixdown next to its stems would double everything
  const wavs = new Set(l.filter(f => /\.wav$/i.test(f.name)).map(f => stem(f.name))); l = l.filter(f => !(/\.(m4a|mp3)$/i.test(f.name) && wavs.has(stem(f.name)))) // same stem in two formats: keep the WAV
  const p = newProject(g.name.replace(/[_\s]*(stems?|tracks?|\(\d+\))$/i, '') || g.name), audio: { name: string; id: string; b: AudioBuffer }[] = [], skipped: string[] = [], mids: { b: ArrayBuffer; n: string }[] = []; let bpm = bpmFromName(g.name) || l.map(f => bpmFromName(f.name)).find(Boolean) || 0, midiBpm = 0
  for (const f of l) try {
    if (isMidi(f.name)) { const b = await f.blob.arrayBuffer(); midiBpm ||= S.midiTracks(b, f.name, 0, 0).bpm; mids.push({ b, n: f.name }) }
    else { say(`Reading ${f.name}`); const b = await decode(await f.blob.arrayBuffer()), id = uid(); await db.files.put({ id, name: f.name, blob: f.blob }); buffers.set(id, b); audio.push({ name: f.name, id, b }) }
  } catch { skipped.push(f.name) }
  bpm ||= midiBpm; if (!bpm && audio.length) { say('Detecting tempo'); const a = audio.find(x => guess(x.name).type === 'drums') ?? audio[0]; bpm = await work<number>('bpm', [chans(a.b), a.b.sampleRate]) }
  p.bpm = Math.min(300, Math.max(30, bpm || 120)); const strip = (n: string) => { const s = songOf(n); return s && g.name.includes(s) ? stem(n).slice(s.length).replace(/^[\s\-–_]+/, '') + '.wav' : n }
  for (const a of audio) { const n = guess(strip(a.name)).label; p.tracks.push(newTrack('audio', p.tracks.length, { name: n, clips: [newClip({ name: n, len: (a.b.duration * p.bpm) / 60, file: a.id })] })) }
  for (const m of mids) p.tracks.push(...S.midiTracks(m.b, m.n, 0, p.tracks.length).tracks.map(t => ({ ...t, mute: audio.length > 0 })))
  if (!p.tracks.length) throw new Error('no readable files'); await db.projects.put(p); if (g.stamps.length) await remember(g.stamps); return { project: p, skipped }
}
/** Corrects the tempo of a fresh import: audio keeps its length in seconds. */
export async function retempo(p: Project, bpm: number) { const q = { ...p, bpm, tracks: p.tracks.map(t => ({ ...t, clips: t.clips.map(c => c.file ? { ...c, len: (c.len * bpm) / p.bpm } : c) })) }; await db.projects.put(q); return q }

// ---------- connected folder ----------
type Dir = FileSystemDirectoryHandle & { queryPermission?(o: object): Promise<string>; requestPermission?(o: object): Promise<string>; entries(): AsyncIterable<[string, FileSystemHandle]> }
export const canConnect = () => 'showDirectoryPicker' in window
export const folder = async () => (await db.meta.get('folder'))?.value as Dir | undefined
export const disconnect = () => db.meta.del('folder')
export async function connect() { const d = await (window as any).showDirectoryPicker({ id: 'bandlab', startIn: 'downloads', mode: 'read' }) as Dir; await db.meta.put({ id: 'folder', value: d }); return d }
const seen = async () => new Set((await db.meta.get('seen'))?.value as string[] ?? []), remember = async (s: string[]) => { await db.meta.put({ id: 'seen', value: [...(await seen()), ...s].slice(-20000) }) }
/** New files in the connected folder, or null when the browser needs a click to allow reading it. */
export async function scan(ask: boolean): Promise<Item[] | null> {
  const d = await folder(); if (!d) return null; const o = { mode: 'read' }; if (d.queryPermission && await d.queryPermission(o) !== 'granted' && !(ask && await d.requestPermission?.(o) === 'granted')) return null
  const old = await seen(), out: Item[] = [], walk = async (h: Dir, path: string, depth: number) => { for await (const [n, x] of h.entries()) { if (x.kind === 'directory') { if (depth < 2 && !n.startsWith('.')) await walk(x as Dir, path + n + '/', depth + 1) } else if (isZip(n) || usable(n)) { const f = await (x as FileSystemFileHandle).getFile(), stamp = `${path}${n}|${f.size}|${f.lastModified}`; if (f.size && !old.has(stamp) && Date.now() - f.lastModified > 1500) out.push({ path: path + n, blob: f, stamp }) } } }
  await walk(d, '', 0); return out
}
