import { barBeats, clamp, endBeat, type Clip, type Fx, type Project, type Synth, type Track } from '../types'
import { db } from '../db'
import { FX, type Unit } from './fx'
import { INSTR, playSynth, type Voice } from './synth'
import { DRUM_SR, drumWave } from './drums'
import { PACKS, PART_LEN, partInst, pattern } from './packs'
import { chans, toBuffer, work } from './work'
import type { Chs } from './dsp'

// ---------- archivio dei buffer decodificati ----------
export const buffers = new Map<string, AudioBuffer>()
const loading = new Map<string, Promise<AudioBuffer | undefined>>(), derived = new Map<string, AudioBuffer | null>()
/** Recupera dall'account un file che manca su questo dispositivo. */
export const remote: { get?: (id: string) => Promise<{ id: string; name: string; blob: Blob } | undefined> } = {}
let decodeCtx: OfflineAudioContext | undefined
const offCtx = () => (decodeCtx ??= new OfflineAudioContext(2, 1, 48000))
export const decode = (b: ArrayBuffer) => offCtx().decodeAudioData(b)
export function loadFile(id: string): Promise<AudioBuffer | undefined> {
  const h = buffers.get(id); if (h) return Promise.resolve(h)
  let l = loading.get(id)
  if (!l) { l = db.files.get(id).then(async f => { f ??= await remote.get?.(id); if (!f) return; const b = await decode(await f.blob.arrayBuffer()); buffers.set(id, b); return b }).finally(() => loading.delete(id)); loading.set(id, l) }
  return l
}
const plain = (c: Clip) => Math.abs((c.stretch ?? 1) - 1) < 1e-4 && !c.pitch && !c.reverse
const dkey = (c: Clip) => `${c.file}|${(c.stretch ?? 1).toFixed(5)}|${c.pitch ?? 0}|${c.reverse ? 1 : 0}`
export function clipBuffer(c: Clip, ready?: () => void): AudioBuffer | undefined {
  if (!c.file) return
  if (plain(c)) { const b = buffers.get(c.file); if (!b) loadFile(c.file).then(x => x && ready?.()); return b }
  const k = dkey(c), d = derived.get(k); if (d) return d
  if (d === undefined) prepare(c).then(() => ready?.())
}
const pend = new Map<string, Promise<void>>()
export async function prepare(c: Clip): Promise<void> {
  if (!c.file) return
  const b = await loadFile(c.file); if (!b || plain(c)) return
  const k = dkey(c); if (derived.get(k)) return
  let p = pend.get(k)
  if (!p) { derived.set(k, null); p = work<Chs>('transform', [chans(b), c.stretch ?? 1, c.pitch ?? 0, !!c.reverse]).then(o => { if (derived.size > 60) derived.delete(derived.keys().next().value!); derived.set(k, toBuffer(offCtx(), o, b.sampleRate)) }).catch(e => { derived.delete(k); throw e }).finally(() => pend.delete(k)); pend.set(k, p) }
  return p
}
/** Durata utile della sorgente, in secondi, dopo lo stretch. */
export const srcDur = (c: Clip) => (buffers.get(c.file!)?.duration ?? Infinity) * (c.stretch ?? 1)

// ---------- mixer ----------
class Chain {
  sig = ''; units = new Map<string, Unit>(); last = new Map<string, Fx>(); lat = 0
  constructor(private c: BaseAudioContext, private a: AudioNode, private z: AudioNode) { a.connect(z) }
  sync(fx: Fx[], bpm: number) {
    const on = fx.filter(f => f.on && FX[f.type]), sig = on.map(f => f.id + f.type).join()
    if (sig !== this.sig) {
      this.a.disconnect(); const keep = new Map<string, Unit>()
      for (const [id, u] of this.units) { u.o.disconnect(); if (on.some(f => f.id === id)) keep.set(id, u); else { u.stop?.(); this.last.delete(id) } }
      let p = this.a; this.lat = 0
      for (const f of on) { const u = keep.get(f.id) ?? FX[f.type].make(this.c, bpm); keep.set(f.id, u); p.connect(u.i); p = u.o; this.lat += u.lat ?? 0 }
      p.connect(this.z); this.units = keep; this.sig = sig
    }
    for (const f of on) { const o = this.last.get(f.id); if (o === f) continue; const u = this.units.get(f.id)!; for (const d of FX[f.type].p) { const v = f.params[d.k] ?? d.def; if (!o || (o.params[d.k] ?? d.def) !== v) u.set(d.k, v, 0) } this.last.set(f.id, f) }
  }
  bpm(b: number) { this.units.forEach((u, id) => this.last.get(id)?.type === 'delay' && u.set('bpm', b, 0)) }
}
class Strip {
  input: GainNode; post: GainNode; pan: StereoPannerNode; vol: GainNode; mute: GainNode; meter: AnalyserNode; chain: Chain; sends: GainNode[]
  live = new Set<{ kill: () => void }>()
  constructor(c: BaseAudioContext, out: AudioNode, aux: AudioNode[]) {
    this.input = c.createGain(); this.post = c.createGain(); this.pan = c.createStereoPanner(); this.vol = c.createGain(); this.mute = c.createGain(); this.meter = c.createAnalyser(); this.meter.fftSize = 1024
    this.input.channelCount = 2; this.input.channelCountMode = 'explicit'
    this.chain = new Chain(c, this.input, this.post); this.post.connect(this.pan).connect(this.vol).connect(this.mute).connect(out); this.mute.connect(this.meter)
    this.sends = aux.map(a => { const g = c.createGain(); g.gain.value = 0; this.mute.connect(g).connect(a); return g })
  }
  drop() { this.live.forEach(l => l.kill()); this.live.clear(); this.chain.units.forEach(u => u.stop?.()); this.mute.disconnect(); this.input.disconnect() }
}
export class Mix {
  strips = new Map<string, Strip>(); master: Strip; aux: Strip[]; private bpm = 0; private prev?: Project
  constructor(public c: BaseAudioContext, dest: AudioNode) { this.master = new Strip(c, dest, []); this.aux = [0, 1].map(() => new Strip(c, this.master.input, [])) }
  sync(p: Project) {
    if (p === this.prev) return
    const anySolo = p.tracks.some(t => t.solo), old = new Map(this.prev?.tracks.map(t => [t.id, t]))
    for (const [id, s] of this.strips) if (!p.tracks.some(t => t.id === id)) { s.drop(); this.strips.delete(id) }
    for (const t of p.tracks) {
      let s = this.strips.get(t.id); if (!s) this.strips.set(t.id, (s = new Strip(this.c, this.master.input, this.aux.map(a => a.input))))
      s.mute.gain.value = t.mute || (anySolo && !t.solo) ? 0 : 1
      const o = old.get(t.id); if (o === t) continue
      s.chain.sync(t.fx, p.bpm); if (o?.vol !== t.vol) s.vol.gain.value = t.vol; if (o?.pan !== t.pan) s.pan.pan.value = t.pan; t.sends.forEach((v, i) => { s!.sends[i].gain.value = v })
    }
    this.master.chain.sync(p.master.fx, p.bpm); this.master.vol.gain.value = p.master.vol
    p.aux.forEach((a, i) => { this.aux[i].chain.sync(a.fx, p.bpm); this.aux[i].vol.gain.value = a.vol })
    if (this.bpm !== p.bpm) { this.bpm = p.bpm; [...this.strips.values(), this.master, ...this.aux].forEach(s => s.chain.bpm(p.bpm)) }
    this.prev = p
  }
  setParam(t: Track, key: string, v: number, at: number) {
    const s = this.strips.get(t.id); if (!s) return
    if (key === 'vol') s.vol.gain.setTargetAtTime(v, at, 0.012); else if (key === 'pan') s.pan.pan.setTargetAtTime(v, at, 0.012)
    else { const [id, k] = key.split('.'); s.chain.units.get(id)?.set(k, v, at) }
  }
}
export function autoAt(pts: { b: number; v: number }[], b: number) { if (b <= pts[0].b) return pts[0].v; for (let i = 1; i < pts.length; i++) if (b < pts[i].b) { const a = pts[i - 1], z = pts[i]; return a.v + ((z.v - a.v) * (b - a.b)) / (z.b - a.b || 1) } return pts[pts.length - 1].v }

const drumBufs = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>()
export function drumBuf(c: BaseAudioContext, kit: string, pad: number) { let m = drumBufs.get(c); if (!m) drumBufs.set(c, (m = new Map())); let b = m.get(kit + pad); if (!b) { b = toBuffer(c, [drumWave(kit, pad)], DRUM_SR); m.set(kit + pad, b) } return b }
function sample(c: BaseAudioContext, out: AudioNode, b: AudioBuffer, t: number, gain: number, rate = 1, off = 0, dur?: number, loop = false): Voice {
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = b; s.playbackRate.value = rate; g.gain.value = gain; s.connect(g).connect(out); s.loop = loop
  loop || dur === undefined ? s.start(t, off) : s.start(t, off, dur); s.onended = () => g.disconnect()
  const end = (at: number) => { try { g.gain.setTargetAtTime(0, at, 0.008); s.stop(at + 0.06) } catch { /* finito */ } }
  return { off: end, kill: () => end(c.currentTime) }
}
export const synthOf = (t: Track): Synth => ({ ...(INSTR[t.preset ?? 'piano'] ?? INSTR.piano).s, ...t.synth })
/** Suona una nota sulla traccia; `dur` in secondi, assente se suonata dal vivo. */
export function trigger(c: BaseAudioContext, out: AudioNode, t: Track, p: number, v: number, at: number, dur?: number): Voice | undefined {
  if (t.type === 'instrument') { const x = playSynth(c, out, synthOf(t), p, v, at); if (dur !== undefined) x.off(at + dur); return x }
  if (t.type === 'drums') { const x = sample(c, out, drumBuf(c, t.kit ?? 'club', p), at, v * v); return { off: () => {}, kill: x.kill } }
  if (t.type === 'sampler') {
    const d = t.pads?.[p - 36], b = d?.file && buffers.get(d.file); if (!d || !b) { if (d?.file) loadFile(d.file); return }
    const x = sample(c, out, b, at, v * d.gain, 2 ** (d.pitch / 12), d.start * b.duration, Math.max(0.01, (d.end - d.start) * b.duration))
    if (d.oneShot) return { off: () => {}, kill: x.kill }; if (dur !== undefined) x.off(at + dur); return x
  }
}

/** Programma gli eventi di una traccia fra b0 e b1. `seg` = inizio di un segmento (play, salto di loop). */
function schedule(m: Mix, p: Project, t: Track, b0: number, b1: number, segEnd: number, seg: boolean, at: (b: number) => number, ready: () => void) {
  const s = m.strips.get(t.id); if (!s) return
  const c = m.c, spb = 60 / p.bpm, lat = s.chain.lat, T = (b: number) => Math.max(c.currentTime, at(b) - lat)
  const add = (v?: Voice, until = Infinity) => { if (!v) return; const l = { kill: v.kill, until }; s.live.add(l); if (s.live.size > 300) for (const x of s.live) if ((x as typeof l).until < c.currentTime) s.live.delete(x) }
  for (const [k, pts] of Object.entries(t.auto)) if (pts.length) m.setParam(t, k, autoAt(pts, b1), Math.max(c.currentTime, at(b0)))
  for (const cl of t.clips) {
    const end = cl.start + cl.len; if (cl.muted || end <= b0 || cl.start >= b1) continue
    const L = cl.loop && cl.loop > 0.05 ? cl.loop : Infinity
    for (let a = L === Infinity ? cl.start : cl.start + Math.max(0, Math.floor((b0 - cl.start) / L)) * L; a < Math.min(end, b1); a += L) {
      const z = Math.min(a + L, end)
      if (cl.file) {
        if (!(a >= b0 || seg)) continue
        const buf = clipBuffer(cl, ready); if (!buf) continue
        const s0 = Math.max(a, b0), off = cl.offset + (s0 - a) * spb, d = Math.min((Math.min(z, segEnd) - s0) * spb, buf.duration - off); if (d <= 0 || off < 0) continue
        const g = c.createGain(), n = c.createBufferSource(), t0 = T(s0), G = (b: number) => cl.gain * Math.min(1, cl.fadeIn ? (b - cl.start) / cl.fadeIn : 1, cl.fadeOut ? (end - b) / cl.fadeOut : 1)
        n.buffer = buf; n.connect(g).connect(s.input)
        const e = s0 + d / spb, dc = Math.min(0.004, d / 4); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(Math.max(0, G(s0 + dc / spb)), t0 + dc)
        for (const b of [cl.start + cl.fadeIn, end - cl.fadeOut].sort((x, y) => x - y)) if (b > s0 + dc / spb && b < e - dc / spb) g.gain.linearRampToValueAtTime(Math.max(0, G(b)), t0 + (b - s0) * spb)
        g.gain.linearRampToValueAtTime(Math.max(0, G(e - dc / spb)), t0 + d - dc); g.gain.linearRampToValueAtTime(0, t0 + d)
        n.start(t0, off, d); n.onended = () => g.disconnect()
        add({ off: () => {}, kill: () => { try { g.gain.cancelScheduledValues(0); g.gain.setTargetAtTime(0, c.currentTime, 0.004); n.stop(c.currentTime + 0.03) } catch { /* finito */ } } }, t0 + d)
      } else for (const n of cl.notes ?? []) {
        const x = a + n.s - cl.offset; if (n.s < cl.offset - 1e-6 || x >= z) continue
        const e = Math.min(x + n.d, z, segEnd)
        if (t.type === 'looper') { looper(m, p, t, s, n.p, x, e, b0, b1, seg, T, spb, add); continue }
        const chase = seg && t.type === 'instrument' && x < b0 && e > b0 + 0.05
        if ((x >= b0 && x < b1) || chase) { const q = Math.max(x, b0), tt = T(q), dd = (e - q) * spb; add(trigger(c, s.input, t, n.p, n.v, tt, dd), tt + dd + 3) }
      }
    }
  }
}
function looper(m: Mix, p: Project, t: Track, s: Strip, cell: number, x: number, e: number, b0: number, b1: number, seg: boolean, T: (b: number) => number, spb: number, add: (v?: Voice, u?: number) => void) {
  if (e <= b0 || x >= b1) return
  const own = t.cells?.[cell], k = PACKS[t.pack ?? 'notturno'] ?? PACKS.notturno, part = Math.floor(cell / 8), v = cell % 8
  if (own) { const b = buffers.get(own.file); if (!b) { loadFile(own.file); return } if ((x >= b0 && x < b1) || (seg && x < b0)) { const q = Math.max(x, b0), len = Math.max(1, Math.round(b.duration / spb)), rate = b.duration / (len * spb), y = sample(m.c, s.input, b, T(q), 0.9, rate, (((q - x) % len) * spb * rate) % b.duration, undefined, true); y.off(T(q) + (e - q) * spb); add(y, T(q) + (e - q) * spb) } return }
  const notes = pattern(k, part, v), inst = partInst(k, part)
  for (let a = x + Math.floor(Math.max(0, b0 - x) / PART_LEN) * PART_LEN; a < Math.min(e, b1); a += PART_LEN) for (const n of notes) {
    const q = a + n.s; if (q < b0 || q >= b1 || q >= e) continue
    const d = Math.min(n.d, e - q) * spb, tt = T(q)
    if (inst) { const y = playSynth(m.c, s.input, INSTR[inst].s, n.p, n.v, tt); y.off(tt + d); add(y, tt + d + 3) } else add(sample(m.c, s.input, drumBuf(m.c, k.kit, n.p), tt, n.v * n.v), tt + 1)
  }
}

// ---------- trasporto in tempo reale ----------
export interface Seg { t: number; b: number; end: number }
export interface RecResult { trackId: string; notes?: { p: number; s: number; d: number; v: number }[]; start: number; len: number; audio?: { chs: Chs; sr: number; t0: number }; segs: Seg[] }
type L = () => void
export class Engine {
  ctx!: AudioContext; mix!: Mix; p!: Project; playing = false; recording = false; pos = 0; metro = false
  segs: Seg[] = []; private sb = 0; private st = 0; private fresh = true; private timer = 0; private listeners = new Set<L>(); private dirty = new Set<string>()
  private click!: GainNode; private held = new Map<string, Voice>(); private rec?: { track: string; from: number; notes: { p: number; s: number; d: number; v: number }[]; open: Map<number, { s: number; v: number }>; chunks: { t: number; d: Float32Array[] }[]; node?: AudioWorkletNode; t0: number }
  mic?: { stream: MediaStream; src: MediaStreamAudioSourceNode; an: AnalyserNode; mon: GainNode; dev: string; monTrack?: string }
  private boot?: Promise<void>
  on(f: L) { this.listeners.add(f); return () => { this.listeners.delete(f) } }
  private emit() { this.listeners.forEach(f => f()) }
  init() {
    return (this.boot ??= (async () => {
      this.ctx = new AudioContext({ latencyHint: 'interactive' }); await this.ctx.audioWorklet.addModule(import.meta.env.BASE_URL + 'worklets.js')
      this.mix = new Mix(this.ctx, this.ctx.destination); this.click = this.ctx.createGain(); this.click.gain.value = 0.5; this.click.connect(this.ctx.destination); if (this.p) this.mix.sync(this.p)
    })().catch(e => { this.boot = undefined; throw e }))
  }
  async ready() { await this.init(); if (this.ctx.state !== 'running') await this.ctx.resume() }
  load(p: Project) {
    const o = this.p; this.p = p
    if (this.mix) {
      this.mix.sync(p)
      if (this.playing && o) {
        if (o.bpm !== p.bpm || o.loop !== p.loop) this.seek(this.now())
        else { const m = new Map(o.tracks.map(t => [t.id, t])); for (const t of p.tracks) { const q = m.get(t.id); if (!q || q.clips !== t.clips || q.auto !== t.auto || q.pack !== t.pack || q.cells !== t.cells || q.preset !== t.preset || q.synth !== t.synth || q.kit !== t.kit) this.dirty.add(t.id) } }
      }
    }
  }
  now(): number {
    if (!this.playing) return this.pos
    const t = this.ctx.currentTime - (this.ctx.outputLatency || 0); let s = this.segs[0]; for (const x of this.segs) if (x.t <= t) s = x
    return s ? Math.max(0, s.b + Math.max(0, ((t - s.t) * this.p.bpm) / 60)) : this.pos
  }
  async play(o: { countIn?: number; record?: boolean } = {}) {
    await this.ready(); if (this.playing) return
    for (const t of this.p.tracks) for (const c of t.clips) if (c.file && !buffers.has(c.file)) loadFile(c.file).then(() => this.dirty.add(t.id)).catch(() => {})
    const spb = 60 / this.p.bpm, ci = (o.countIn ?? 0) * spb, lat = Math.max(0, ...[...this.mix.strips.values()].map(s => s.chain.lat)), t0 = this.ctx.currentTime + 0.08 + lat + ci
    for (let i = 0; i < (o.countIn ?? 0); i++) this.tick(t0 - ci + i * spb, i % barBeats(this.p) === 0)
    this.start(this.pos, t0); if (o.record) this.recording = true; this.emit()
  }
  private start(b: number, t: number) { this.playing = true; this.sb = b; this.st = t; this.fresh = true; this.segs = [{ t, b, end: Infinity }]; clearInterval(this.timer); this.timer = window.setInterval(() => this.pump(), 40); this.pump() }
  private pump() {
    const p = this.p, spb = 60 / p.bpm, c = this.ctx, lp = p.loop, maxLat = Math.max(0, ...[...this.mix.strips.values()].map(s => s.chain.lat)), ahead = 0.22 + maxLat
    if (this.dirty.size) {
      const s = this.segs.at(-1)!, b = Math.min(this.sb, Math.max(s.b, s.b + (c.currentTime + 0.03 + maxLat - s.t) / spb))
      for (const id of this.dirty) { const t = p.tracks.find(x => x.id === id), k = this.mix.strips.get(id); if (!t || !k) continue; k.live.forEach(l => l.kill()); k.live.clear(); schedule(this.mix, p, t, b, this.sb, lp.on && b < lp.b ? lp.b : Infinity, true, x => s.t + (x - s.b) * spb, () => this.dirty.add(id)) }
      this.dirty.clear()
    }
    while (this.st < c.currentTime + ahead) {
      const looping = lp.on && lp.b > lp.a + 0.1 && this.sb < lp.b, segEnd = looping ? lp.b : Infinity, b0 = this.sb, b1 = Math.min(b0 + 0.05 / spb, segEnd), t0 = this.st, at = (b: number) => t0 + (b - b0) * spb
      for (const t of p.tracks) schedule(this.mix, p, t, b0, b1, segEnd, this.fresh, at, () => this.dirty.add(t.id))
      if (this.metro || this.recording) for (let b = Math.ceil(b0 - 1e-6); b < b1 - 1e-6; b++) if (this.metro) this.tick(at(b), Math.abs(b % barBeats(p)) < 1e-6)
      this.fresh = false; this.sb = b1; this.st = at(b1)
      if (b1 === segEnd) { this.segs.at(-1)!.end = this.st; this.sb = lp.a; this.fresh = true; this.segs.push({ t: this.st, b: lp.a, end: Infinity }); if (this.segs.length > 200 && !this.recording) this.segs.shift() }
    }
    if (!this.recording && !lp.on && this.now() > Math.max(endBeat(p), this.pos) + barBeats(p) * 2 && endBeat(p) > 0) { this.stop(); this.pos = 0; this.emit() }
  }
  private tick(t: number, hi: boolean) { const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.frequency.value = hi ? 1600 : 1050; g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g).connect(this.click); o.start(t); o.stop(t + 0.06) }
  private silence() { this.mix?.strips.forEach(s => { s.live.forEach(l => l.kill()); s.live.clear() }) }
  stop() {
    if (!this.playing) return
    this.pos = this.now(); this.playing = false; clearInterval(this.timer); this.silence()
    for (const t of this.p.tracks) for (const k of Object.keys(t.auto)) if (t.auto[k].length) this.mix.setParam(t, k, autoAt(t.auto[k], this.pos), this.ctx.currentTime)
    this.emit()
  }
  seek(b: number) { b = Math.max(0, b); if (this.recording) return; this.pos = b; if (this.playing) { this.silence(); this.start(b, this.ctx.currentTime + 0.06 + Math.max(0, ...[...this.mix.strips.values()].map(s => s.chain.lat))) } this.emit() }

  // --- note dal vivo ---
  async noteOn(id: string, p: number, v = 0.8) {
    await this.ready(); const t = this.p.tracks.find(x => x.id === id), s = this.mix.strips.get(id); if (!t || !s) return
    this.held.get(id + p)?.off(this.ctx.currentTime); const x = trigger(this.ctx, s.input, t, p, v, this.ctx.currentTime); if (x) this.held.set(id + p, x)
    if (this.rec?.track === id && this.rec.chunks && !this.rec.node) this.rec.open.set(p, { s: this.ctx.currentTime, v })
  }
  noteOff(id: string, p: number) {
    this.held.get(id + p)?.off(this.ctx.currentTime); this.held.delete(id + p)
    const o = this.rec?.open.get(p); if (o && this.rec) { this.rec.notes.push({ p, s: o.s, d: this.ctx.currentTime - o.s, v: o.v }); this.rec.open.delete(p) }
  }
  async hit(id: string, p: number, v = 0.8) { await this.noteOn(id, p, v); setTimeout(() => this.noteOff(id, p), 180) }
  async preview(f: (c: AudioContext, out: AudioNode) => void) { await this.ready(); this.stopPreview(); this.pv = this.ctx.createGain(); this.pv.connect(this.ctx.destination); f(this.ctx, this.pv) }
  private pv?: GainNode
  stopPreview() { this.pv?.disconnect(); this.pv = undefined }

  // --- ingresso e registrazione ---
  async openMic(dev = '', force = false) {
    await this.ready(); if (this.mic && this.mic.dev === dev && !force && this.mic.stream.active) return this.mic
    this.closeMic()
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: dev ? { exact: dev } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    const src = this.ctx.createMediaStreamSource(stream), an = this.ctx.createAnalyser(), mon = this.ctx.createGain(); an.fftSize = 4096; mon.gain.value = 0; src.connect(an); src.connect(mon)
    return (this.mic = { stream, src, an, mon, dev })
  }
  closeMic() { this.mic?.stream.getTracks().forEach(t => t.stop()); this.mic?.src.disconnect(); this.mic?.mon.disconnect(); this.mic = undefined }
  monitor(track: string | undefined) { const m = this.mic; if (!m) return; m.mon.disconnect(); m.monTrack = track; const s = track && this.mix.strips.get(track); if (s) { m.mon.gain.value = 1; m.mon.connect(s.input) } }
  async record(t: Track, dev: string, countIn: number) {
    await this.ready(); const audio = t.type === 'audio'; this.rec = { track: t.id, from: this.pos, notes: [], open: new Map(), chunks: [], t0: 0 }
    if (audio) { const m = await this.openMic(dev); this.monitor(t.monitor ? t.id : undefined); const n = new AudioWorkletNode(this.ctx, 'fb-rec', { numberOfOutputs: 1 }); m.src.connect(n); n.connect(this.ctx.destination); const r = this.rec; n.port.onmessage = e => r.chunks.push(e.data); r.node = n }
    await this.play({ countIn, record: true })
  }
  recPeaks() { return this.rec?.chunks }
  async stopRecord(offsetMs: number): Promise<RecResult | undefined> {
    const r = this.rec; if (!r) return
    const tEnd = this.ctx.currentTime; for (const [p] of [...r.open]) this.noteOff(r.track, p)
    if (r.node) { await new Promise(f => setTimeout(f, 60)); r.node.port.postMessage(0); this.mic?.src.disconnect(r.node); r.node.disconnect() }
    const segs = this.segs.map(s => ({ ...s, end: Math.min(s.end, tEnd) })).filter(s => s.end > s.t + 0.02), spb = 60 / this.p.bpm
    this.recording = false; this.rec = undefined; this.stop(); if (!segs.length) return
    const ol = this.ctx.outputLatency || 0, beat = (t: number) => { let s = segs[0]; for (const x of segs) if (x.t <= t + 0.02) s = x; return s.b + (t - s.t) / spb }
    if (!r.node) { const notes = r.notes.map(n => ({ p: n.p, s: Math.max(0, beat(n.s - ol)), d: Math.max(0.05, n.d / spb), v: n.v })).filter(n => n.s >= segs[0].b - 0.1); return { trackId: r.track, start: segs[0].b, len: Math.max(...segs.map(s => s.b + (s.end - s.t) / spb)) - Math.min(...segs.map(s => s.b)), notes, segs } }
    if (!r.chunks.length) return
    const nc = Math.max(...r.chunks.map(c => c.d.length)), sr = this.ctx.sampleRate, n = r.chunks.reduce((a, c) => a + c.d[0].length, 0), chs = Array.from({ length: nc }, () => new Float32Array(n)); let o = 0
    for (const c of r.chunks) { chs.forEach((x, i) => x.set(c.d[i] ?? c.d[0], o)); o += c.d[0].length }
    // il suono arriva in ritardo di uscita + ingresso: si sposta indietro della stessa quantità
    const lat = ol + (this.ctx.baseLatency || 0) + offsetMs / 1000
    return { trackId: r.track, start: segs[0].b, len: 0, audio: { chs, sr, t0: r.chunks[0].t - lat }, segs }
  }
}
export const engine = new Engine()

// ---------- rendering offline ----------
export async function render(p: Project, o: { track?: string; from?: number; to?: number; dry?: boolean; raw?: boolean; tail?: number; sr?: number } = {}): Promise<AudioBuffer> {
  const sr = o.sr ?? 48000, from = o.from ?? 0, to = o.to ?? endBeat(p), spb = 60 / p.bpm, pre = 0.3
  // `track`: solo quella traccia, senza master. `raw`: anche senza fader ed effetti.
  let q = p; if (o.track) q = { ...p, master: { name: '', vol: 1, fx: [] }, tracks: p.tracks.filter(t => t.id === o.track).map(t => ({ ...t, mute: false, solo: false, ...(o.raw ? { fx: [], vol: 1, pan: 0, sends: [0, 0] as [number, number], auto: {} } : {}) })) }; else if (o.dry) q = { ...p, master: { ...p.master, fx: [] } }
  for (const t of q.tracks) { for (const c of t.clips) await prepare(c); for (const d of t.pads ?? []) if (d.file) await loadFile(d.file); for (const x of Object.values(t.cells ?? {})) await loadFile(x.file) }
  const len = Math.max(0.05, (to - from) * spb + (o.tail ?? 2)), c = new OfflineAudioContext(2, Math.ceil((pre + len) * sr), sr)
  await c.audioWorklet.addModule(import.meta.env.BASE_URL + 'worklets.js')
  const m = new Mix(c, c.destination); m.sync(q); const ml = m.master.chain.lat, at = (b: number) => pre + (b - from) * spb, st = 0.05 / spb
  let first = true; for (let b = from; b < to; b += st) { const e = Math.min(to, b + st); for (const t of q.tracks) schedule(m, q, t, b, e, to, first, at, () => {}); first = false }
  const r = await c.startRendering(), cut = Math.round((pre + ml) * sr), out = chans(r).map(x => x.slice(cut, cut + Math.ceil((len - ml) * sr)))
  return toBuffer(offCtx(), out, sr)
}
export { clamp }
