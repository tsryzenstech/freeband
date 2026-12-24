export const DRUM_PADS: { p: number; n: string }[] = [
  { p: 36, n: 'Cassa' }, { p: 38, n: 'Rullante' }, { p: 39, n: 'Clap' }, { p: 37, n: 'Rim' }, { p: 42, n: 'Hi-hat chiuso' }, { p: 46, n: 'Hi-hat aperto' },
  { p: 54, n: 'Shaker' }, { p: 45, n: 'Tom basso' }, { p: 48, n: 'Tom alto' }, { p: 56, n: 'Campanaccio' }, { p: 49, n: 'Crash' }, { p: 51, n: 'Ride' }]
interface Kit { n: string; kf: number; kd: number; kp: number; sf: number; sd: number; sn: number; hd: number; hf: number; dr: number; lo?: number }
export const KITS: Record<string, Kit> = {
  club: { n: 'Club', kf: 50, kd: 0.32, kp: 190, sf: 190, sd: 0.18, sn: 0.8, hd: 0.04, hf: 7500, dr: 1.6 },
  sub: { n: 'Sub profondo', kf: 42, kd: 0.9, kp: 110, sf: 175, sd: 0.2, sn: 0.65, hd: 0.035, hf: 8000, dr: 1.2 },
  trap: { n: 'Trap', kf: 45, kd: 0.6, kp: 260, sf: 220, sd: 0.15, sn: 1, hd: 0.025, hf: 9500, dr: 2.4 },
  acustica: { n: 'Acustica', kf: 62, kd: 0.22, kp: 120, sf: 200, sd: 0.24, sn: 0.75, hd: 0.06, hf: 6000, dr: 1 },
  lofi: { n: 'Lo-fi', kf: 55, kd: 0.25, kp: 90, sf: 170, sd: 0.2, sn: 0.6, hd: 0.05, hf: 5000, dr: 2, lo: 3500 },
  industria: { n: 'Industriale', kf: 48, kd: 0.4, kp: 420, sf: 150, sd: 0.3, sn: 1, hd: 0.07, hf: 6500, dr: 6 }
}
const cache = new Map<string, Float32Array>()
export const DRUM_SR = 44100
/** Suoni di batteria sintetizzati: niente campioni di terzi. */
export function drumWave(kit: string, pad: number): Float32Array {
  const id = kit + pad; let o = cache.get(id); if (o) return o
  const k = KITS[kit] ?? KITS.club, sr = DRUM_SR; let seed = pad * 7919 + 17; const rnd = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1
  const gen = (dur: number, f: (t: number, n: number) => number) => Float32Array.from({ length: Math.floor(dur * sr) }, (_, i) => f(i / sr, rnd()))
  const hp = (fc: number) => { let l = 0; const a = 1 - Math.exp((-2 * Math.PI * fc) / sr); return (x: number) => { l += a * (x - l); return x - l } }
  const sweep = (f0: number, fp: number, tau: number) => { let ph = 0; return (t: number) => { ph += (2 * Math.PI * (f0 + fp * Math.exp(-t / tau))) / sr; return Math.sin(ph) } }
  const metal = (t: number, b: number) => [1, 1.34, 1.79, 2.13, 2.57, 3.01].reduce((s, r) => s + Math.sign(Math.sin(2 * Math.PI * b * r * t)), 0) / 6
  const E = (t: number, d: number) => Math.exp(-t / d)
  if (pad === 36) { const s = sweep(k.kf, k.kp, 0.03); o = gen(k.kd * 3, (t, n) => s(t) * E(t, k.kd * 0.6) + n * 0.25 * E(t, 0.003)) }
  else if (pad === 38) { const s = sweep(k.sf, 90, 0.02), h = hp(1200); o = gen(k.sd * 4, (t, n) => s(t) * 0.6 * E(t, k.sd * 0.5) + h(n) * k.sn * 0.7 * E(t, k.sd * 0.7)) }
  else if (pad === 39) { const h = hp(900); o = gen(0.45, (t, n) => h(n) * (t < 0.033 ? E(t % 0.011, 0.004) : E(t - 0.033, 0.09)) * 0.9) }
  else if (pad === 37) { const s = sweep(1700, 500, 0.004); o = gen(0.09, (t, n) => (s(t) + n * 0.3) * E(t, 0.012)) }
  else if (pad === 42 || pad === 46) { const h = hp(k.hf), d = pad === 42 ? k.hd : k.hd * 7; o = gen(d * 5, (t, n) => h(n * 0.6 + metal(t, 540) * 0.7) * E(t, d)) }
  else if (pad === 54) { const h = hp(5500); o = gen(0.16, (t, n) => h(n) * Math.min(1, t / 0.02) * E(t, 0.035) * 0.8) }
  else if (pad === 45 || pad === 48) { const s = sweep(pad === 45 ? 85 : 145, 70, 0.05); o = gen(0.7, (t, n) => s(t) * E(t, 0.17) + n * 0.12 * E(t, 0.01)) }
  else if (pad === 56) o = gen(0.35, t => (Math.sign(Math.sin(2 * Math.PI * 562 * t)) + Math.sign(Math.sin(2 * Math.PI * 845 * t))) * 0.35 * E(t, 0.07))
  else { const h = hp(pad === 49 ? 3500 : 5500), d = pad === 49 ? 0.55 : 0.4; o = gen(d * 4, (t, n) => h(n * (pad === 49 ? 0.8 : 0.25) + metal(t, 420) * 0.6) * E(t, d)) }
  let l = 0, m = 1e-6; const a = k.lo ? 1 - Math.exp((-2 * Math.PI * k.lo) / sr) : 1
  for (let i = 0; i < o.length; i++) { l += a * (Math.tanh(o[i] * k.dr) - l); o[i] = l; m = Math.max(m, Math.abs(l)) }
  const lv = pad === 36 ? 0.95 : pad === 38 || pad === 39 ? 0.8 : pad === 42 || pad === 46 || pad === 54 || pad === 51 ? 0.4 : 0.6, tail = Math.min(400, o.length)
  for (let i = 0; i < o.length; i++) o[i] *= (lv / m) * Math.min(1, (o.length - i) / tail)
  cache.set(id, o); return o
}
