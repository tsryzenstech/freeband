import { SCALES, uid, type Fx, type Preset } from '../types'
export interface PDef { k: string; n: string; min: number; max: number; def: number; unit?: string; step?: number; opts?: string[]; log?: boolean }
export interface Unit { i: AudioNode; o: AudioNode; set: (k: string, v: number, t: number) => void; lat?: number; gr?: () => number; stop?: () => void }
interface Def { n: string; cat: string; p: PDef[]; make: (c: BaseAudioContext, bpm: number) => Unit }
const p = (k: string, n: string, min: number, max: number, def: number, unit = '', x: Partial<PDef> = {}): PDef => ({ k, n, min, max, def, unit, ...x })
const MIX = (d = 100) => p('mix', 'Mix', 0, 100, d, '%')
const TIMES = ['1/32', '1/16', '1/8', '1/8 p.', '1/4', '1/4 p.', '1/2', '1/8 t', '1/4 t'], TB = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 1 / 3, 2 / 3]
const KEYS = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si']
const to = (a: AudioParam, v: number, t: number) => t > 0 ? a.setTargetAtTime(v, t, 0.012) : (a.value = v)
const lin = (d: number) => Math.pow(10, d / 20)
const G = (c: BaseAudioContext, v = 1) => { const g = c.createGain(); g.gain.value = v; return g }
const BQ = (c: BaseAudioContext, type: BiquadFilterType, f: number, q = 0.7) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b }
const chain = (...n: AudioNode[]) => { n.reduce((a, b) => (a.connect(b), b)); return n[n.length - 1] }
/** Ingresso/uscita con miscelazione dry/wet. */
function wet(c: BaseAudioContext) { const i = G(c), o = G(c), dry = G(c, 0), w = G(c, 1); i.connect(dry).connect(o); w.connect(o); return { i, o, w, mix: (v: number, t: number) => { to(w.gain, v / 100, t); to(dry.gain, 1 - v / 100, t) } } }
function lfo(c: BaseAudioContext, dest: AudioParam[], shape: OscillatorType = 'sine') { const o = c.createOscillator(), d = G(c, 0); o.type = shape; o.connect(d); dest.forEach(x => d.connect(x)); o.start(); return { o, d, stop: () => { try { o.stop() } catch { /* già fermo */ } } } }
function worklet(c: BaseAudioContext, name: string, options: object = {}) { const n = new AudioWorkletNode(c, name, { outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: options }); return { n, set: (k: string, v: number, t: number) => { const a = n.parameters.get(k); if (a) t > 0 ? a.setValueAtTime(v, t) : (a.value = v) } } }
function dyn(mode: string, map: Record<string, string>, lat = 0) {
  return (c: BaseAudioContext): Unit => { const w = worklet(c, 'fb-dyn', { mode }); let gr = 0; w.n.port.onmessage = e => { gr = e.data }; return { i: w.n, o: w.n, lat, gr: () => gr, set: (k, v, t) => map[k] && w.set(map[k], v, t) } }
}
const curve = (amt: number, kind: number) => Float32Array.from({ length: 2049 }, (_, i) => { const x = i / 1024 - 1, g = 1 + amt * 0.4; if (kind === 1) return Math.max(-0.8, Math.min(0.8, x * g)); if (kind === 2) return x >= 0 ? Math.tanh(x * g) : Math.tanh(x * g * 0.6) * 0.9; if (kind === 3) return Math.sin(x * g); return Math.tanh(x * g) / Math.tanh(Math.min(g, 3)) })
function shaper(c: BaseAudioContext) { const s = c.createWaveShaper(); s.oversample = '2x'; let a = 20, k = 0; const up = () => { s.curve = curve(a, k) as Float32Array<ArrayBuffer> }; up(); return { s, amt: (v: number) => { if (v !== a) { a = v; up() } }, kind: (v: number) => { if (v !== k) { k = v; up() } } } }
function impulse(c: BaseAudioContext, decay: number, size = 1) {
  const n = Math.max(256, Math.floor(c.sampleRate * decay * 1.15)), b = c.createBuffer(2, n, c.sampleRate); let s = 9301
  const rnd = () => (s = (s * 16807) % 2147483647) / 1073741823.5 - 1
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let e = 0; for (let i = 0; i < n; i++) { const t = i / c.sampleRate; d[i] = rnd() * Math.exp((-6.9 * t) / decay) * Math.min(1, t / (0.008 * size)); e += d[i] ** 2 } const g = 1 / Math.sqrt(e); for (let i = 0; i < n; i++) d[i] *= g } return b
}
const mask = (key: number, scale: number) => SCALES[scale].iv.reduce((m, i) => m | (1 << ((i + key) % 12)), 0)
const KS = (d = 2) => [p('key', 'Tonalità', 0, 11, 0, '', { opts: KEYS }), p('scale', 'Scala', 0, SCALES.length - 1, d, '', { opts: SCALES.map(s => s.name) })]
function tuner(deg: boolean) {
  return (c: BaseAudioContext): Unit => { const w = worklet(c, 'fb-pitch'); let key = 0, sc = 2; if (deg) w.set('speed', 15, 0); return { i: w.n, o: w.n, lat: 0.012, set: (k, v, t) => { if (k === 'key') key = Math.round(v); else if (k === 'scale') sc = Math.round(v); else return w.set(k, v, t); w.set('mask', mask(key, sc), t) } } }
}
function modDelay(c: BaseAudioContext, base: number, max: number) {
  const m = wet(c), sp = c.createChannelSplitter(2), mg = c.createChannelMerger(2), a = c.createDelay(0.1), b = c.createDelay(0.1), fb = G(c, 0), st = G(c); st.channelCount = 2; st.channelCountMode = 'explicit'
  a.delayTime.value = base; b.delayTime.value = base; m.i.connect(st).connect(sp); sp.connect(a, 0); sp.connect(b, 1); a.connect(mg, 0, 0); b.connect(mg, 0, 1); mg.connect(m.w); mg.connect(fb).connect(st)
  const l = lfo(c, [a.delayTime]), inv = G(c, -1); l.d.connect(inv).connect(b.delayTime)
  return { m, l, fb, depth: (v: number, t: number) => to(l.d.gain, (v / 100) * max, t) }
}

export const FX: Record<string, Def> = {
  gate: { n: 'Noise gate', cat: 'Dinamica', p: [p('th', 'Soglia', -80, 0, -45, 'dB'), p('range', 'Riduzione', 1, 80, 40, 'dB'), p('att', 'Attacco', 0.1, 100, 2, 'ms', { log: true }), p('rel', 'Rilascio', 5, 1000, 120, 'ms', { log: true })], make: dyn('gate', { th: 'th', range: 'ratio', att: 'att', rel: 'rel' }) },
  comp: { n: 'Compressore', cat: 'Dinamica', p: [p('th', 'Soglia', -60, 0, -20, 'dB'), p('ratio', 'Rapporto', 1, 20, 4, ':1', { step: 0.1 }), p('att', 'Attacco', 0.1, 200, 8, 'ms', { log: true }), p('rel', 'Rilascio', 5, 1500, 120, 'ms', { log: true }), p('knee', 'Knee', 0, 40, 6, 'dB'), p('gain', 'Guadagno', -12, 30, 4, 'dB')], make: dyn('comp', { th: 'th', ratio: 'ratio', att: 'att', rel: 'rel', knee: 'knee', gain: 'gain' }) },
  deess: { n: 'De-esser', cat: 'Dinamica', p: [p('freq', 'Frequenza', 2000, 12000, 6000, 'Hz', { log: true }), p('th', 'Soglia', -60, 0, -30, 'dB'), p('ratio', 'Intensità', 1, 20, 4, ':1')], make: c => { const u = dyn('deess', { freq: 'freq', th: 'th', ratio: 'ratio' })(c); (u.i as AudioWorkletNode).parameters.get('att')!.value = 1; (u.i as AudioWorkletNode).parameters.get('rel')!.value = 50; return u } },
  limiter: { n: 'Limiter', cat: 'Dinamica', p: [p('gain', 'Spinta', 0, 30, 0, 'dB'), p('th', 'Tetto', -20, 0, -1, 'dB', { step: 0.1 }), p('rel', 'Rilascio', 5, 1000, 80, 'ms', { log: true })], make: dyn('limit', { gain: 'gain', th: 'th', rel: 'rel' }, 0.005) },
  eq: {
    n: 'Equalizzatore', cat: 'Tono', p: [p('hp', 'Taglia bassi', 20, 1000, 20, 'Hz', { log: true }), p('g1', '90 Hz', -18, 18, 0, 'dB'), p('g2', '250 Hz', -18, 18, 0, 'dB'), p('g3', '700 Hz', -18, 18, 0, 'dB'), p('g4', '2 kHz', -18, 18, 0, 'dB'), p('g5', '5 kHz', -18, 18, 0, 'dB'), p('g6', '11 kHz', -18, 18, 0, 'dB'), p('lp', 'Taglia alti', 1000, 20000, 20000, 'Hz', { log: true })],
    make: c => { const f = [90, 250, 700, 2000, 5000, 11000], b = f.map((x, i) => BQ(c, i === 0 ? 'lowshelf' : i === 5 ? 'highshelf' : 'peaking', x, 0.9)), hp = BQ(c, 'highpass', 20), lp = BQ(c, 'lowpass', 20000); chain(hp, ...b, lp); return { i: hp, o: lp, set: (k, v, t) => k === 'hp' ? to(hp.frequency, v, t) : k === 'lp' ? to(lp.frequency, v, t) : to(b[+k[1] - 1].gain, v, t) } }
  },
  peq: {
    n: 'EQ parametrico', cat: 'Tono', p: [1, 2, 3, 4].flatMap((n, i) => [p('f' + n, `Freq ${n}`, 20, 20000, [120, 500, 2500, 9000][i], 'Hz', { log: true }), p('g' + n, `Gain ${n}`, -24, 24, 0, 'dB', { step: 0.1 }), p('q' + n, `Q ${n}`, 0.1, 12, 1, '', { step: 0.1 })]),
    make: c => { const b = [0, 1, 2, 3].map(() => BQ(c, 'peaking', 1000, 1)); chain(...b); return { i: b[0], o: b[3], set: (k, v, t) => { const x = b[+k[1] - 1]; to(k[0] === 'f' ? x.frequency : k[0] === 'g' ? x.gain : x.Q, v, t) } } }
  },
  filter: {
    n: 'Filtro', cat: 'Tono', p: [p('type', 'Tipo', 0, 2, 0, '', { opts: ['Passa-basso', 'Passa-alto', 'Passa-banda'] }), p('freq', 'Frequenza', 20, 20000, 2000, 'Hz', { log: true }), p('q', 'Risonanza', 0.1, 20, 1, '', { step: 0.1 }), p('rate', 'LFO', 0.05, 12, 0.5, 'Hz', { log: true }), p('depth', 'Profondità', 0, 100, 0, '%')],
    make: c => { const f = BQ(c, 'lowpass', 2000), l = lfo(c, [f.detune]); return { i: f, o: f, stop: l.stop, set: (k, v, t) => { if (k === 'type') f.type = (['lowpass', 'highpass', 'bandpass'] as const)[Math.round(v)]; else if (k === 'freq') to(f.frequency, v, t); else if (k === 'q') to(f.Q, v, t); else if (k === 'rate') to(l.o.frequency, v, t); else if (k === 'depth') to(l.d.gain, v * 30, t) } } }
  },
  air: {
    n: 'Eccitatore', cat: 'Tono', p: [p('amt', 'Aria', 0, 100, 30, '%'), p('warm', 'Calore', 0, 100, 0, '%')],
    make: c => { const i = G(c), o = G(c), hp = BQ(c, 'highpass', 4500), s = shaper(c), g = G(c, 0), lp = BQ(c, 'lowpass', 400), s2 = shaper(c), g2 = G(c, 0); s.amt(25); i.connect(o); chain(i, hp, s.s, g, o); chain(i, lp, s2.s, g2, o); return { i, o, set: (k, v, t) => to(k === 'amt' ? g.gain : g2.gain, v / 200, t) } }
  },
  radio: {
    n: 'Radio / Telefono', cat: 'Tono', p: [p('low', 'Da', 100, 1500, 400, 'Hz', { log: true }), p('high', 'A', 1500, 8000, 3000, 'Hz', { log: true }), p('drive', 'Sporco', 0, 100, 30), MIX()],
    make: c => { const m = wet(c), h = BQ(c, 'highpass', 400, 1), l = BQ(c, 'lowpass', 3000, 1), s = shaper(c); chain(m.i, h, l, s.s, m.w); return { i: m.i, o: m.o, set: (k, v, t) => { if (k === 'low') to(h.frequency, v, t); else if (k === 'high') to(l.frequency, v, t); else if (k === 'drive') s.amt(v); else if (k === 'mix') m.mix(v, t) } } }
  },
  autopitch: { n: 'Intonazione automatica', cat: 'Voce', p: [...KS(0), p('amt', 'Intensità', 0, 100, 100, '%'), p('speed', 'Velocità', 0, 400, 20, 'ms'), MIX()], make: tuner(false) },
  harmony: { n: 'Armonizzatore', cat: 'Voce', p: [...KS(0), p('deg', 'Gradi', -7, 7, 2, '', { step: 1 }), MIX(40)], make: tuner(true) },
  pitch: { n: 'Pitch shifter', cat: 'Voce', p: [p('semi', 'Semitoni', -24, 24, -5, '', { step: 0.1 }), MIX()], make: c => { const w = worklet(c, 'fb-pitch'); w.set('amt', 0, 0); return { i: w.n, o: w.n, lat: 0.012, set: w.set } } },
  doubler: {
    n: 'Raddoppio voce', cat: 'Voce', p: [p('det', 'Scordatura', 0, 50, 12, 'cent'), p('time', 'Ritardo', 5, 50, 18, 'ms'), MIX(40)],
    make: c => { const i = G(c), o = G(c), g = G(c); i.connect(o); const v = [-1, 1].map(s => { const w = worklet(c, 'fb-pitch'), d = c.createDelay(0.1), pn = c.createStereoPanner(); w.set('amt', 0, 0); pn.pan.value = s * 0.8; chain(i, w.n, d, pn, g); return { w, d, s } }); g.connect(o); return { i, o, set: (k, x, t) => { if (k === 'mix') to(g.gain, x / 100, t); else v.forEach(q => k === 'det' ? q.w.set('semi', (q.s * x) / 100, t) : to(q.d.delayTime, (x * (q.s > 0 ? 1.3 : 1)) / 1000, t)) } } }
  },
  robot: {
    n: 'Robot (ring mod)', cat: 'Voce', p: [p('freq', 'Frequenza', 10, 2000, 60, 'Hz', { log: true }), MIX(70)],
    make: c => { const m = wet(c), g = G(c, 0), l = lfo(c, [g.gain]); l.d.gain.value = 1; m.i.connect(g).connect(m.w); return { i: m.i, o: m.o, stop: l.stop, set: (k, v, t) => k === 'freq' ? to(l.o.frequency, v, t) : k === 'mix' && m.mix(v, t) } }
  },
  reverb: {
    n: 'Riverbero', cat: 'Spazio', p: [p('decay', 'Coda', 0.2, 10, 1.8, 's', { log: true, step: 0.1 }), p('pre', 'Pre-delay', 0, 200, 15, 'ms'), p('low', 'Taglia bassi', 20, 1000, 200, 'Hz', { log: true }), p('tone', 'Taglia alti', 1000, 18000, 7000, 'Hz', { log: true }), MIX(25)],
    make: c => { const m = wet(c), d = c.createDelay(0.3), cv = c.createConvolver(), h = BQ(c, 'highpass', 200), l = BQ(c, 'lowpass', 7000); cv.normalize = false; let q = 0; chain(m.i, d, h, l, cv, m.w); return { i: m.i, o: m.o, set: (k, v, t) => { if (k === 'decay') { const r = Math.round(v * 10) / 10; if (r !== q) { q = r; cv.buffer = impulse(c, r) } } else if (k === 'pre') to(d.delayTime, v / 1000, t); else if (k === 'low') to(h.frequency, v, t); else if (k === 'tone') to(l.frequency, v, t); else if (k === 'mix') m.mix(v, t) } } }
  },
  delay: {
    n: 'Delay', cat: 'Spazio', p: [p('time', 'Tempo', 0, TIMES.length - 1, 3, '', { opts: TIMES }), p('fb', 'Ripetizioni', 0, 95, 35, '%'), p('tone', 'Taglia alti', 500, 18000, 6000, 'Hz', { log: true }), p('pp', 'Ping-pong', 0, 1, 0, '', { opts: ['No', 'Sì'] }), MIX(25)],
    make: (c, bpm) => {
      const m = wet(c), a = c.createDelay(6), b = c.createDelay(6), f = G(c, 0.35), l = BQ(c, 'lowpass', 6000), pa = c.createStereoPanner(), pb = c.createStereoPanner(); let tm = 3
      m.i.connect(l); l.connect(a); a.connect(pa).connect(m.w); a.connect(b); b.connect(pb).connect(m.w); b.connect(f).connect(l)
      const up = (t: number) => { const s = Math.min(3, (TB[tm] * 60) / bpm); for (const d of [a, b]) t > 0 ? d.delayTime.setTargetAtTime(s, t, 0.03) : (d.delayTime.value = s) }
      let fbv = 0.35; const ga = G(c, 1); a.disconnect(b); a.connect(ga).connect(b)
      return { i: m.i, o: m.o, set: (k, v, t) => { if (k === 'time') { tm = Math.round(v); up(t) } else if (k === 'bpm') { bpm = v; up(t) } else if (k === 'fb') { fbv = v / 100; to(f.gain, fbv, t); to(ga.gain, fbv, t) } else if (k === 'tone') to(l.frequency, v, t); else if (k === 'pp') { to(pa.pan, v ? -0.85 : 0, t); to(pb.pan, v ? 0.85 : 0, t) } else if (k === 'mix') m.mix(v, t) } }
    }
  },
  widener: {
    n: 'Ampiezza stereo', cat: 'Spazio', p: [p('width', 'Ampiezza', 0, 200, 130, '%')],
    make: c => { const i = G(c), sp = c.createChannelSplitter(2), mg = c.createChannelMerger(2); i.channelCount = 2; i.channelCountMode = 'explicit'; i.connect(sp); const x = [0, 1].map(o => [0, 1].map(s => { const g = G(c); sp.connect(g, s); g.connect(mg, 0, o); return g })); return { i, o: mg, set: (_k, v, t) => { const w = v / 100; x.forEach((r, o) => r.forEach((g, s) => to(g.gain, o === s ? (1 + w) / 2 : (1 - w) / 2, t))) } } }
  },
  chorus: { n: 'Chorus', cat: 'Modulazione', p: [p('rate', 'Velocità', 0.05, 8, 0.8, 'Hz', { log: true, step: 0.01 }), p('depth', 'Profondità', 0, 100, 40, '%'), MIX(50)], make: c => { const d = modDelay(c, 0.018, 0.008); return { i: d.m.i, o: d.m.o, stop: d.l.stop, set: (k, v, t) => k === 'rate' ? to(d.l.o.frequency, v, t) : k === 'depth' ? d.depth(v, t) : k === 'mix' && d.m.mix(v, t) } } },
  flanger: { n: 'Flanger', cat: 'Modulazione', p: [p('rate', 'Velocità', 0.02, 5, 0.25, 'Hz', { log: true, step: 0.01 }), p('depth', 'Profondità', 0, 100, 70, '%'), p('fb', 'Feedback', 0, 90, 50, '%'), MIX(50)], make: c => { const d = modDelay(c, 0.0065, 0.003); return { i: d.m.i, o: d.m.o, stop: d.l.stop, set: (k, v, t) => k === 'rate' ? to(d.l.o.frequency, v, t) : k === 'depth' ? d.depth(v, t) : k === 'fb' ? to(d.fb.gain, v / 100, t) : k === 'mix' && d.m.mix(v, t) } } },
  phaser: {
    n: 'Phaser', cat: 'Modulazione', p: [p('rate', 'Velocità', 0.02, 8, 0.4, 'Hz', { log: true, step: 0.01 }), p('depth', 'Profondità', 0, 100, 60, '%'), MIX(50)],
    make: c => { const m = wet(c), a = [300, 600, 1100, 1900, 3200, 5200].map(f => BQ(c, 'allpass', f, 0.6)), l = lfo(c, a.map(x => x.detune)); chain(m.i, ...a, m.w); return { i: m.i, o: m.o, stop: l.stop, set: (k, v, t) => k === 'rate' ? to(l.o.frequency, v, t) : k === 'depth' ? to(l.d.gain, v * 18, t) : k === 'mix' && m.mix(v, t) } }
  },
  tremolo: { n: 'Tremolo', cat: 'Modulazione', p: [p('rate', 'Velocità', 0.1, 20, 5, 'Hz', { log: true, step: 0.1 }), p('depth', 'Profondità', 0, 100, 60, '%')], make: c => { const g = G(c), l = lfo(c, [g.gain]); return { i: g, o: g, stop: l.stop, set: (k, v, t) => { if (k === 'rate') to(l.o.frequency, v, t); else if (k === 'depth') { to(l.d.gain, v / 200, t); to(g.gain, 1 - v / 200, t) } } } } },
  autopan: { n: 'Auto-pan', cat: 'Modulazione', p: [p('rate', 'Velocità', 0.05, 10, 0.5, 'Hz', { log: true, step: 0.01 }), p('depth', 'Ampiezza', 0, 100, 70, '%')], make: c => { const n = c.createStereoPanner(), l = lfo(c, [n.pan]); return { i: n, o: n, stop: l.stop, set: (k, v, t) => k === 'rate' ? to(l.o.frequency, v, t) : k === 'depth' && to(l.d.gain, v / 100, t) } } },
  drive: {
    n: 'Distorsione', cat: 'Carattere', p: [p('kind', 'Tipo', 0, 3, 0, '', { opts: ['Morbida', 'Dura', 'Valvola', 'Fold'] }), p('amt', 'Drive', 0, 100, 25), p('tone', 'Tono', 500, 18000, 9000, 'Hz', { log: true }), p('out', 'Uscita', -30, 6, -6, 'dB'), MIX()],
    make: c => { const m = wet(c), s = shaper(c), l = BQ(c, 'lowpass', 9000), dc = BQ(c, 'highpass', 15), g = G(c, 0.5); chain(m.i, s.s, dc, l, g, m.w); return { i: m.i, o: m.o, set: (k, v, t) => { if (k === 'kind') s.kind(Math.round(v)); else if (k === 'amt') s.amt(v); else if (k === 'tone') to(l.frequency, v, t); else if (k === 'out') to(g.gain, lin(v), t); else if (k === 'mix') m.mix(v, t) } } }
  },
  amp: {
    n: 'Amplificatore', cat: 'Carattere', p: [p('gain', 'Gain', 0, 100, 40), p('bass', 'Bassi', -15, 15, 0, 'dB'), p('mid', 'Medi', -15, 15, 2, 'dB'), p('treb', 'Alti', -15, 15, 0, 'dB'), p('cab', 'Cassa', 1500, 9000, 4500, 'Hz', { log: true }), p('out', 'Volume', -30, 6, -8, 'dB')],
    make: c => { const hp = BQ(c, 'highpass', 80), s = shaper(c), b = BQ(c, 'lowshelf', 150), md = BQ(c, 'peaking', 800, 0.8), t1 = BQ(c, 'highshelf', 3000), l1 = BQ(c, 'lowpass', 4500, 1), l2 = BQ(c, 'lowpass', 4500), g = G(c, 0.4); s.kind(2); chain(hp, s.s, b, md, t1, l1, l2, g); return { i: hp, o: g, set: (k, v, t) => { if (k === 'gain') s.amt(v * 1.5); else if (k === 'bass') to(b.gain, v, t); else if (k === 'mid') to(md.gain, v, t); else if (k === 'treb') to(t1.gain, v, t); else if (k === 'cab') { to(l1.frequency, v, t); to(l2.frequency, v, t) } else if (k === 'out') to(g.gain, lin(v), t) } } }
  },
  crush: { n: 'Bitcrusher', cat: 'Carattere', p: [p('bits', 'Bit', 1, 16, 8, '', { step: 0.5 }), p('down', 'Riduzione', 1, 50, 4, 'x'), MIX()], make: c => { const m = wet(c), w = worklet(c, 'fb-crush'); m.i.connect(w.n).connect(m.w); return { i: m.i, o: m.o, set: (k, v, t) => k === 'mix' ? m.mix(v, t) : w.set(k, v, t) } } },
  util: {
    n: 'Utilità', cat: 'Carattere', p: [p('gain', 'Guadagno', -40, 24, 0, 'dB', { step: 0.1 }), p('pan', 'Pan', -100, 100, 0), p('inv', 'Inverti fase', 0, 1, 0, '', { opts: ['No', 'Sì'] })],
    make: c => { const g = G(c), n = c.createStereoPanner(); g.connect(n); let v0 = 0, inv = 0; return { i: g, o: n, set: (k, v, t) => { if (k === 'pan') return to(n.pan, v / 100, t); if (k === 'gain') v0 = v; else if (k === 'inv') inv = Math.round(v); else return; to(g.gain, lin(v0) * (inv ? -1 : 1), t) } } }
  }
}
export const fxDefaults = (type: string) => Object.fromEntries(FX[type].p.map(d => [d.k, d.def]))
export const mkFx = (type: string, params: Record<string, number> = {}): Fx => ({ id: uid(), type, on: true, params: { ...fxDefaults(type), ...params } })
export const cloneFx = (f: Fx[]) => f.map(x => ({ ...x, id: uid(), params: { ...x.params } }))

const pr = (name: string, group: string, ...c: [string, Record<string, number>?][]): Preset => ({ id: 'f-' + name, name, group, fx: c.map(([t, v]) => mkFx(t, v)) })
export const PRESETS: Preset[] = [
  pr('Voce pulita', 'Voce', ['gate', { th: -50 }], ['eq', { hp: 90, g2: -2, g5: 2 }], ['comp', { th: -22, ratio: 3 }], ['deess'], ['reverb', { mix: 10, decay: 1.2 }]),
  pr('Voce in primo piano', 'Voce', ['eq', { hp: 110, g2: -3, g4: 2, g5: 3, g6: 3 }], ['comp', { th: -28, ratio: 5, att: 3, gain: 8 }], ['deess', { th: -34 }], ['air', { amt: 35 }], ['delay', { mix: 8, time: 2 }]),
  pr('Trap intonata', 'Voce', ['gate', { th: -48 }], ['autopitch', { speed: 0, scale: 1 }], ['eq', { hp: 130, g2: -4, g5: 4, g6: 4 }], ['comp', { th: -28, ratio: 6, att: 2, gain: 8 }], ['deess'], ['delay', { mix: 16, time: 4 }], ['reverb', { mix: 18, decay: 2.4 }]),
  pr('Intonazione naturale', 'Voce', ['autopitch', { speed: 90, amt: 80 }], ['eq', { hp: 85 }], ['comp', { ratio: 3 }], ['reverb', { mix: 14 }]),
  pr('Coro largo', 'Voce', ['eq', { hp: 180, g5: 3 }], ['comp', { th: -26, ratio: 5 }], ['harmony', { deg: 2, mix: 45 }], ['doubler', { mix: 60 }], ['reverb', { mix: 28, decay: 3 }]),
  pr('Raddoppi', 'Voce', ['eq', { hp: 200, g3: -3 }], ['comp', { th: -28, ratio: 6 }], ['doubler', { mix: 80, det: 18 }], ['widener', { width: 160 }]),
  pr('Eterea', 'Voce', ['eq', { hp: 200, g6: 5 }], ['chorus', { mix: 35 }], ['delay', { mix: 25, pp: 1 }], ['reverb', { mix: 45, decay: 6 }]),
  pr('Telefono', 'Voce', ['radio'], ['comp', { ratio: 8 }]), pr('Grave demoniaca', 'Voce', ['pitch', { semi: -7 }], ['drive', { amt: 20 }], ['reverb', { mix: 20 }]), pr('Robot', 'Voce', ['autopitch', { speed: 0 }], ['robot', { freq: 90, mix: 45 }], ['chorus']),
  pr('Podcast', 'Voce', ['gate'], ['eq', { hp: 80, g2: -2, g4: 2 }], ['comp', { th: -24, ratio: 4 }], ['deess'], ['limiter', { gain: 3 }]),
  pr('Chitarra clean', 'Chitarra', ['comp', { ratio: 3 }], ['amp', { gain: 8, out: -2 }], ['chorus', { mix: 25 }], ['reverb', { mix: 20 }]), pr('Crunch', 'Chitarra', ['gate'], ['amp', { gain: 45 }], ['reverb', { mix: 12 }]), pr('Lead satura', 'Chitarra', ['gate', { th: -50 }], ['amp', { gain: 90, mid: 5, out: -12 }], ['delay', { mix: 22, time: 4 }]),
  pr('Basso DI', 'Basso', ['comp', { th: -24, ratio: 5 }], ['eq', { g1: 3, g2: -2, g4: 2 }], ['drive', { kind: 2, amt: 12, mix: 40 }]),
  pr('Batteria incollata', 'Batteria', ['comp', { ratio: 4, att: 20, rel: 80 }], ['drive', { kind: 2, amt: 8, mix: 30, out: -2 }]), pr('Lo-fi', 'Batteria', ['crush', { bits: 9, down: 3, mix: 60 }], ['filter', { freq: 5000 }], ['comp']),
  pr('Pad in movimento', 'Synth', ['phaser'], ['autopan', { depth: 40 }], ['reverb', { mix: 40, decay: 5 }])
]
/** Catene di mastering: vanno sul canale master. */
export const MASTERS: Preset[] = [
  pr('Bilanciato', 'Master', ['eq', { hp: 25, g6: 1 }], ['comp', { th: -16, ratio: 2, att: 25, rel: 200, gain: 1.5 }], ['limiter', { gain: 3 }]),
  pr('Caldo', 'Master', ['eq', { hp: 25, g1: 1.5, g5: -1 }], ['air', { amt: 0, warm: 20 }], ['comp', { th: -18, ratio: 2, att: 30, gain: 2 }], ['limiter', { gain: 3 }]),
  pr('Brillante', 'Master', ['eq', { hp: 30, g2: -1, g5: 1.5, g6: 2.5 }], ['air', { amt: 15 }], ['widener', { width: 115 }], ['limiter', { gain: 4 }]),
  pr('Potente', 'Master', ['eq', { hp: 28, g1: 2, g2: -1.5, g5: 1.5 }], ['comp', { th: -20, ratio: 3, att: 15, rel: 100, gain: 3 }], ['drive', { kind: 2, amt: 5, mix: 25, out: -1 }], ['limiter', { gain: 6, th: -0.8 }]),
  pr('Nastro', 'Master', ['drive', { kind: 2, amt: 6, tone: 14000, mix: 60, out: -2 }], ['eq', { g1: 1, lp: 16000 }], ['limiter', { gain: 3 }])
]
