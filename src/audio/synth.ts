import type { Synth } from '../types'
const S = (o: Partial<Synth>): Synth => ({ w1: 'sawtooth', w2: 'sawtooth', oct2: 0, det: 8, mix2: 0.5, fmR: 1, fmA: 0, fmD: 0.3, noise: 0, cut: 6000, q: 1, env: 0, a: 0.005, d: 0.3, s: 0.7, r: 0.2, vib: 0, ...o })
export const INSTR: Record<string, { n: string; g: string; s: Synth }> = {
  piano: { n: 'Piano', g: 'Tasti', s: S({ w1: 'triangle', w2: 'sine', oct2: 1, mix2: 0.25, det: 2, fmR: 1, fmA: 0.9, fmD: 0.25, cut: 2600, env: 3500, d: 1.6, s: 0, r: 0.25 }) },
  felt: { n: 'Piano feltro', g: 'Tasti', s: S({ w1: 'triangle', w2: 'sine', mix2: 0.4, det: 3, cut: 900, env: 700, a: 0.012, d: 1.8, s: 0, r: 0.35, noise: 0.01 }) },
  epiano: { n: 'Piano elettrico', g: 'Tasti', s: S({ w1: 'sine', w2: 'sine', mix2: 0.2, oct2: 1, fmR: 1, fmA: 1.6, fmD: 0.5, cut: 5000, d: 2, s: 0.05, r: 0.3 }) },
  organ: { n: 'Organo', g: 'Tasti', s: S({ w1: 'sine', w2: 'square', oct2: 1, mix2: 0.25, det: 3, cut: 3500, d: 0.1, s: 1, r: 0.06, vib: 5 }) },
  clav: { n: 'Clavinet', g: 'Tasti', s: S({ w1: 'square', w2: 'sawtooth', mix2: 0.4, det: 2, cut: 900, q: 5, env: 3500, d: 0.35, s: 0.05, r: 0.08 }) },
  bells: { n: 'Campane', g: 'Tasti', s: S({ w1: 'sine', w2: 'sine', oct2: 2, mix2: 0.15, fmR: 3.5, fmA: 3, fmD: 0.9, cut: 9000, d: 2.2, s: 0, r: 0.9 }) },
  kalimba: { n: 'Kalimba', g: 'Tasti', s: S({ w1: 'sine', w2: 'triangle', oct2: 1, mix2: 0.1, fmR: 5, fmA: 1.2, fmD: 0.05, cut: 5000, d: 0.7, s: 0, r: 0.3 }) },
  bass: { n: 'Basso dito', g: 'Bassi', s: S({ w1: 'triangle', w2: 'sawtooth', mix2: 0.25, det: 2, cut: 500, env: 1200, d: 0.6, s: 0.4, r: 0.08 }) },
  sub: { n: 'Sub', g: 'Bassi', s: S({ w1: 'sine', w2: 'sine', mix2: 0, cut: 400, d: 0.4, s: 0.9, r: 0.08 }) },
  b808: { n: 'Basso 808', g: 'Bassi', s: S({ w1: 'sine', w2: 'triangle', mix2: 0.15, det: 0, fmR: 0.5, fmA: 2.5, fmD: 0.04, cut: 1200, d: 2.2, s: 0.1, r: 0.25 }) },
  acid: { n: 'Basso acido', g: 'Bassi', s: S({ w1: 'sawtooth', w2: 'square', mix2: 0, cut: 260, q: 14, env: 3200, d: 0.25, s: 0.2, r: 0.05 }) },
  reese: { n: 'Reese', g: 'Bassi', s: S({ det: 28, mix2: 1, cut: 900, q: 2, d: 0.4, s: 1, r: 0.12 }) },
  lead: { n: 'Lead sega', g: 'Synth', s: S({ det: 14, mix2: 0.9, cut: 5500, env: 2500, s: 0.75, r: 0.15, vib: 6 }) },
  square: { n: 'Lead quadra', g: 'Synth', s: S({ w1: 'square', w2: 'square', det: 5, cut: 4500, s: 0.7, vib: 8, r: 0.1 }) },
  chip: { n: 'Chiptune', g: 'Synth', s: S({ w1: 'square', w2: 'square', mix2: 0, cut: 14000, d: 0.2, s: 0.6, r: 0.03 }) },
  pluck: { n: 'Pluck', g: 'Synth', s: S({ w2: 'square', det: 10, cut: 700, q: 3, env: 5500, d: 0.28, s: 0, r: 0.18 }) },
  whistle: { n: 'Fischio', g: 'Synth', s: S({ w1: 'sine', w2: 'triangle', mix2: 0.1, noise: 0.03, cut: 6000, a: 0.05, s: 0.9, r: 0.15, vib: 14 }) },
  pad: { n: 'Pad caldo', g: 'Pad', s: S({ det: 16, mix2: 1, cut: 1300, env: 600, a: 0.7, d: 1.5, s: 0.8, r: 1.4 }) },
  glass: { n: 'Pad vetro', g: 'Pad', s: S({ w1: 'sine', w2: 'triangle', oct2: 1, det: 9, fmR: 2, fmA: 1, fmD: 2, cut: 7000, a: 0.5, s: 0.7, r: 1.8 }) },
  strings: { n: 'Archi', g: 'Orchestra', s: S({ det: 11, mix2: 1, cut: 2900, a: 0.22, d: 0.8, s: 0.85, r: 0.5, vib: 7 }) },
  pizz: { n: 'Pizzicato', g: 'Orchestra', s: S({ w1: 'triangle', w2: 'sawtooth', mix2: 0.3, det: 4, cut: 1200, env: 1800, d: 0.22, s: 0, r: 0.15 }) },
  brass: { n: 'Ottoni', g: 'Orchestra', s: S({ det: 9, mix2: 0.8, cut: 900, env: 2800, a: 0.06, d: 0.5, s: 0.7, r: 0.15, vib: 4 }) },
  flute: { n: 'Flauto', g: 'Orchestra', s: S({ w1: 'triangle', w2: 'sine', oct2: 1, mix2: 0.15, noise: 0.05, cut: 3000, a: 0.07, s: 0.85, r: 0.15, vib: 9 }) },
  guitar: { n: 'Chitarra', g: 'Corde', s: S({ w1: 'triangle', w2: 'sawtooth', mix2: 0.35, det: 3, cut: 1500, env: 3500, d: 1.1, s: 0, r: 0.2, noise: 0.01 }) },
  choir: { n: 'Coro', g: 'Pad', s: S({ w1: 'sawtooth', w2: 'triangle', det: 18, mix2: 1, cut: 1100, q: 3.5, a: 0.3, s: 0.9, r: 0.7, vib: 11, noise: 0.015 }) }
}
const noise = new WeakMap<BaseAudioContext, AudioBuffer>()
function noiseBuf(c: BaseAudioContext) { let b = noise.get(c); if (!b) { b = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; noise.set(c, b) } return b }
export interface Voice { off: (t: number) => void; kill: () => void }
/** Avvia una nota; `off` la rilascia, `kill` la spegne subito. */
export function playSynth(c: BaseAudioContext, out: AudioNode, s: Synth, pitch: number, vel: number, t: number): Voice {
  const f = 440 * Math.pow(2, (pitch - 69) / 12), amp = c.createGain(), flt = c.createBiquadFilter(), src: AudioScheduledSourceNode[] = []
  const pk = vel * vel * 0.32, top = Math.min(20000, s.cut + s.env * vel)
  flt.type = 'lowpass'; flt.Q.value = s.q; flt.frequency.setValueAtTime(top, t); if (s.env) flt.frequency.setTargetAtTime(s.cut, t + s.a, s.d / 3)
  amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(pk, t + s.a); amp.gain.setTargetAtTime(pk * s.s, t + s.a, Math.max(0.01, s.d / 3)); flt.connect(amp).connect(out)
  const osc = (type: OscillatorType, fr: number, det: number, g: number) => { const o = c.createOscillator(), v = c.createGain(); o.type = type; o.frequency.value = fr; o.detune.value = det; v.gain.value = g; o.connect(v).connect(flt); o.start(t); src.push(o); return o }
  const os = [osc(s.w1, f, -s.det / 2, 1 / (1 + s.mix2 * 0.6))]; if (s.mix2) os.push(osc(s.w2, f * 2 ** s.oct2, s.det / 2, s.mix2 / (1 + s.mix2 * 0.6)))
  if (s.fmA) { const m = c.createOscillator(), g = c.createGain(); m.frequency.value = f * s.fmR; g.gain.setValueAtTime(f * s.fmA * vel, t); g.gain.setTargetAtTime(0, t, s.fmD); m.connect(g).connect(os[0].frequency); m.start(t); src.push(m) }
  if (s.vib) { const m = c.createOscillator(), g = c.createGain(); m.frequency.value = 5.2; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(s.vib, t + 0.5); m.connect(g); os.forEach(o => g.connect(o.detune)); m.start(t); src.push(m) }
  if (s.noise) { const n = c.createBufferSource(), g = c.createGain(); n.buffer = noiseBuf(c); n.loop = true; g.gain.value = s.noise * 4; n.connect(g).connect(flt); n.start(t); src.push(n) }
  src[0].onended = () => amp.disconnect()
  return {
    off: at => { const e = Math.max(at, t + 0.01); amp.gain.cancelAndHoldAtTime ? amp.gain.cancelAndHoldAtTime(e) : amp.gain.cancelScheduledValues(e); amp.gain.setTargetAtTime(0, e, s.r / 4 + 0.004); src.forEach(o => o.stop(e + s.r * 1.6 + 0.05)) },
    kill: () => { try { amp.gain.cancelScheduledValues(0); amp.gain.setTargetAtTime(0, c.currentTime, 0.005); src.forEach(o => o.stop(c.currentTime + 0.04)) } catch { /* già finita */ } }
  }
}
