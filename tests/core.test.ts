import { describe, expect, it } from 'vitest'
import { detectBpm, lufs, matchTone, split, stretch, toNotes, transform, yin } from '../src/audio/dsp'
import { drumWave } from '../src/audio/drums'
import { PACKS, PART_LEN, pattern } from '../src/audio/packs'
import { parseMidi, writeMidi } from '../src/midi'
import { bpmFromName, guess, isMixdown, parsePreset } from '../src/migrate'
const sr = 44100, sine = (f: number, s: number, a = 0.5) => Float32Array.from({ length: Math.floor(s * sr) }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / sr))
const beat = (bpm: number, s: number) => { const o = new Float32Array(s * sr), k = drumWave('club', 36), h = drumWave('club', 42), sn = drumWave('club', 38), q = (60 / bpm) * sr; for (let i = 0; i * q < o.length; i++) { for (const [w, at] of [[i % 2 ? sn : k, i * q], [h, (i + 0.5) * q]] as const) for (let j = 0; j < w.length; j++) { const x = Math.round(at) + j; if (x < o.length) o[x] += w[j] * 0.5 } } return o }
describe('dsp', () => {
  it('stretch cambia la durata ma non l\'intonazione', () => { const o = stretch([sine(220, 2)], 1.5)[0]; expect(o.length / sr).toBeCloseTo(3, 2); expect(yin(o, sr, sr)).toBeCloseTo(220, 0) })
  it('pitch cambia l\'intonazione ma non la durata', () => { const o = transform([sine(220, 2)], 1, 12, false)[0]; expect(o.length / sr).toBeCloseTo(2, 2); expect(yin(o, sr, sr) / 440).toBeCloseTo(1, 2) })
  it.each([88, 120, 140])('riconosce %i BPM', b => { expect(Math.abs(detectBpm([beat(b, 20)], sr) - b)).toBeLessThan(0.6) })
  it('melodia in note', () => { const x = new Float32Array(sr * 2); x.set(sine(261.63, 0.9)); x.set(sine(392, 0.9), sr); expect(toNotes([x], sr).map(n => n.p)).toEqual([60, 67]) })
  it('LUFS di riferimento: seno 997 Hz a 0 dBFS stereo circa -0 / mono -3', () => { const s = Float32Array.from({ length: 48000 * 3 }, (_, i) => Math.sin((2 * Math.PI * 997 * i) / 48000)); expect(lufs([s], 48000)).toBeCloseTo(-3.01, 1) })
  it('le parti separate sommate ridanno l\'originale e il kick va in batteria/basso', () => { const x = beat(120, 3), v = sine(440, 3, 0.3), l = x.map((a, i) => a + v[i]), p = split([l, l.slice()], sr); let e = 0, t = 0; for (let i = 4000; i < l.length - 4000; i++) { const s = p.reduce((a, q) => a + q[0][i], 0); e += (s - l[i]) ** 2; t += l[i] ** 2 } expect(e / t).toBeLessThan(1e-3); const en = p.map(q => q[0].reduce((a, b) => a + b * b, 0)); expect(en[1]).toBeGreaterThan(en[3]) })
  it('stima un EQ applicato', () => { const n = Float32Array.from({ length: sr * 4 }, () => Math.random() - 0.5); let l = 0; const w = n.map(x => { l += 0.1 * (x - l); return l }); const m = matchTone([n], [w], sr); expect(m.eq[0]).toBeGreaterThan(m.eq[4] + 6) })
})
describe('MIDI', () => { it('andata e ritorno', () => { const n = [{ p: 60, s: 0, d: 1, v: 0.8 }, { p: 60, s: 1, d: 0.5, v: 0.5 }, { p: 64, s: 1.5, d: 2, v: 1 }], r = parseMidi(writeMidi(93, [3, 4], [{ name: 'Città', drums: false, notes: n }, { name: 'D', drums: true, notes: n }]).buffer as ArrayBuffer); expect(r.bpm).toBeCloseTo(93, 1); expect(r.sig).toEqual([3, 4]); expect(r.tracks.map(t => [t.name, t.drums])).toEqual([['Città', false], ['D', true]]); r.tracks[0].notes.forEach((x, i) => { expect(x.p).toBe(n[i].p); expect(x.s).toBeCloseTo(n[i].s, 2); expect(x.d).toBeCloseTo(n[i].d, 2) }) }) })
describe('migrazione', () => {
  it('nomi degli stem', () => { expect(guess('02_Drums.wav')).toMatchObject({ type: 'drums', label: 'Drums' }); expect(guess('808.wav').preset).toBe('b808'); expect(isMixdown('Song_Mixdown.wav')).toBe(true); expect(bpmFromName('Song 142 BPM')).toBe(142) })
  it('legge un preset scritto', () => {
    const { fx, unknown } = parsePreset('Noise gate: threshold -45\nAutoPitch: key A minor, speed 10 ms\nEQ: low cut 100 Hz, 250 Hz -3, 5 kHz +3\nCompressor: threshold -24, ratio 4:1, attack 5 ms\nDelay: time 1/8, feedback 30, mix 15\nReverb: decay 1.8 s, mix 20\nBoh misterioso: 3')
    expect(fx.map(f => f.type)).toEqual(['gate', 'autopitch', 'eq', 'comp', 'delay', 'reverb']); expect(fx[0].params.th).toBe(-45); expect(fx[1].params).toMatchObject({ key: 9, scale: 1, speed: 10 }); expect(fx[2].params).toMatchObject({ hp: 100, g2: -3, g5: 3 }); expect(fx[3].params).toMatchObject({ th: -24, ratio: 4, att: 5 }); expect(fx[4].params).toMatchObject({ time: 2, fb: 30, mix: 15 }); expect(fx[5].params).toMatchObject({ decay: 1.8, mix: 20 }); expect(unknown).toEqual(['Boh misterioso: 3'])
  })
  it('stili di scrittura diversi', () => { const { fx, unknown } = parsePreset('1. De-Esser - threshold -30\n- Reverb mix 25%\nCompressor threshold -18, ratio 3'); expect(unknown).toEqual([]); expect(fx.map(f => f.type)).toEqual(['deess', 'reverb', 'comp']); expect(fx[0].params.th).toBe(-30); expect(fx[1].params.mix).toBe(25); expect(fx[2].params).toMatchObject({ th: -18, ratio: 3 }) })
})
it('i pattern restano dentro le quattro battute', () => { for (const k of Object.values(PACKS)) for (let a = 0; a < 6; a++) for (let v = 0; v < 4; v++) { const n = pattern(k, a, v); expect(n.length).toBeGreaterThan(0); for (const x of n) { expect(x.s + x.d).toBeLessThanOrEqual(PART_LEN + 1e-6); expect(x.p).toBeGreaterThan(20); expect(x.p).toBeLessThan(109) } } })
