/** Algoritmi puri (niente Web Audio): girano nel worker e nei test. */
export type Chs = Float32Array[]
export const mono = (c: Chs) => { if (c.length === 1) return c[0]; const o = new Float32Array(c[0].length); for (const ch of c) for (let i = 0; i < o.length; i++) o[i] += ch[i] / c.length; return o }

export function resample(x: Float32Array, ratio: number): Float32Array {
  const n = Math.max(1, Math.floor(x.length / ratio)), o = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = i * ratio, k = Math.floor(p), f = p - k
    const a = x[k - 1] ?? 0, b = x[k] ?? 0, c = x[k + 1] ?? 0, d = x[k + 2] ?? 0
    o[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))
  }
  return o
}
/** WSOLA: cambia la durata di `factor` volte senza toccare l'intonazione. */
export function stretch(chs: Chs, factor: number): Chs {
  if (Math.abs(factor - 1) < 1e-4) return chs
  const N = 2048, H = N / 2, S = 600, m = mono(chs), len = m.length
  const out = Math.max(1, Math.round(len * factor)), res = chs.map(() => new Float32Array(out + N))
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
  let prev = 0
  for (let k = 0; k * H < out; k++) {
    const ideal = Math.round((k * H) / factor)
    let pos = ideal
    if (k > 0) {
      const want = prev + H
      const score = (o: number, st: number) => { let c = 0, e = 1e-9; for (let i = 0; i < H; i += st) { const v = m[o + i] ?? 0; c += (m[want + i] ?? 0) * v; e += v * v } return c / Math.sqrt(e) }
      let best = -Infinity
      for (let d = -S; d <= S; d += 6) { const o = ideal + d; if (o < 0) continue; const s = score(o, 6); if (s > best) { best = s; pos = o } }
      const c0 = pos; best = -Infinity
      for (let o = Math.max(0, c0 - 6); o <= c0 + 6; o++) { const s = score(o, 2); if (s > best) { best = s; pos = o } }
    }
    for (let c = 0; c < chs.length; c++) { const x = chs[c], y = res[c]; for (let i = 0; i < N; i++) y[k * H + i] += (x[pos + i] ?? 0) * (k === 0 && i < H ? 1 : win[i]) }
    prev = pos
  }
  return res.map(r => r.slice(0, out))
}
export function transform(chs: Chs, factor: number, semis: number, reverse: boolean): Chs {
  const r = Math.pow(2, semis / 12)
  let o = stretch(chs, factor * r)
  if (r !== 1) o = o.map(c => resample(c, r))
  return reverse ? o.map(c => c.slice().reverse()) : o
}

export function detectBpm(chs: Chs, sr: number): number {
  const m = mono(chs), hop = 256, n = Math.min(Math.floor(m.length / hop), Math.floor((90 * sr) / hop))
  const env = new Float32Array(n)
  let pl = 0, ph = 0, last = 0
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = 0
    for (let j = i * hop; j < (i + 1) * hop; j++) { const d = m[j] - last; last = m[j]; lo += m[j] * m[j]; hi += d * d }
    const a = Math.log(1e-4 + lo), b = Math.log(1e-4 + hi)
    env[i] = i ? Math.max(0, a - pl) + Math.max(0, b - ph) : 0
    pl = a; ph = b
  }
  const avg = env.reduce((a, b) => a + b, 0) / Math.max(1, n); for (let i = 0; i < n; i++) env[i] -= avg
  const fr = sr / hop, ac = (lag: number) => { let s = 0; const k = Math.floor(lag), f = lag - k; for (let i = 0; i + k + 1 < n; i++) s += env[i] * (env[i + k] * (1 - f) + env[i + k + 1] * f); return s / Math.max(1, n - k) }
  let best = 120, bs = -Infinity
  for (let b = 65; b < 185; b += 0.5) {
    const l = (60 * fr) / b, w = Math.exp(-0.5 * (Math.log2(b / 115) / 0.7) ** 2)
    const s = (ac(l) + 0.5 * ac(l * 2) + 0.5 * ac(l * 4)) * w
    if (s > bs) { bs = s; best = b }
  }
  // rifinitura su multipli lunghi: errore piccolo anche su brani interi
  let fine = best; bs = -Infinity
  for (let b = best - 1.5; b <= best + 1.5; b += 0.05) { const l = (60 * fr) / b, s = ac(l * 4) + ac(l * 8) + ac(l * 16); if (s > bs) { bs = s; fine = b } }
  return Math.abs(fine - Math.round(fine)) < 0.2 ? Math.round(fine) : Math.round(fine * 10) / 10
}

/** YIN: frequenza fondamentale di un frame, 0 se non intonato. */
export function yin(x: Float32Array, at: number, sr: number, fmin = 70, fmax = 1000): number {
  const L = Math.floor(sr / fmin), l0 = Math.floor(sr / fmax), W = L
  if (at + W + L >= x.length) return 0
  let e = 0; for (let i = 0; i < W; i++) e += x[at + i] ** 2
  if (e / W < 1e-5) return 0
  const d = new Float32Array(L + 1); let sum = 0; d[0] = 1
  for (let l = 1; l <= L; l++) { let s = 0; for (let i = 0; i < W; i++) { const v = x[at + i] - x[at + i + l]; s += v * v } sum += s; d[l] = sum ? (s * l) / sum : 1 }
  for (let l = l0; l < L; l++) if (d[l] < 0.18) {
    while (l + 1 < L && d[l + 1] < d[l]) l++
    const a = d[l - 1], b = d[l], c = d[l + 1], q = a - 2 * b + c
    return sr / (l + (q ? (0.5 * (a - c)) / q : 0))
  }
  return 0
}
/** Converte una melodia monofonica (voce, basso…) in note; tempi in secondi. */
export function toNotes(chs: Chs, sr: number): { p: number; s: number; d: number; v: number }[] {
  const q = Math.max(1, Math.round(sr / 12000)), src = mono(chs), r = sr / q, x = new Float32Array(Math.floor(src.length / q))
  for (let i = 0; i < x.length; i++) { let s = 0; for (let j = 0; j < q; j++) s += src[i * q + j]; x[i] = s / q }
  const hop = Math.round(r * 0.012), fr: { p: number; e: number }[] = []
  for (let i = 0; i + hop < x.length; i += hop) { const f = yin(x, i, r); let e = 0; for (let j = 0; j < hop; j++) e += x[i + j] ** 2; fr.push({ p: f ? Math.round(69 + 12 * Math.log2(f / 440)) : -1, e: Math.sqrt(e / hop) }) }
  const sm = fr.map((_, i) => { const w = fr.slice(Math.max(0, i - 3), i + 4).map(f => f.p).sort((a, b) => a - b); return w[w.length >> 1] })
  const out: { p: number; s: number; d: number; v: number }[] = [], dt = hop / r, peak = Math.max(1e-6, ...fr.map(f => f.e))
  for (let i = 0; i < sm.length;) {
    let j = i, e = 0; while (j < sm.length && sm[j] === sm[i]) e = Math.max(e, fr[j++].e)
    if (sm[i] >= 0 && (j - i) * dt >= 0.06) out.push({ p: sm[i], s: i * dt, d: (j - i) * dt, v: Math.min(1, 0.35 + (0.65 * e) / peak) })
    i = j
  }
  return out
}

/** Loudness integrata (ITU-R BS.1770, con gating). */
export function lufs(chs: Chs, sr: number): number {
  const bq = (x: Float32Array, b: number[], a: number[]) => { const o = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; o[i] = v } return o }
  const k = (x: Float32Array) => {
    let K = Math.tan((Math.PI * 1681.974450955533) / sr), Q = 0.7071752369554196
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416); let a0 = 1 + K / Q + K * K
    const y = bq(x, [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0])
    K = Math.tan((Math.PI * 38.13547087602444) / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K
    return bq(y, [1, -2, 1], [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0])
  }
  const f = chs.map(k), B = Math.floor(sr * 0.4), H = Math.floor(sr * 0.1), z: number[] = []
  for (let i = 0; i + B <= f[0].length; i += H) { let s = 0; for (const c of f) { let e = 0; for (let j = i; j < i + B; j++) e += c[j] * c[j]; s += e / B } z.push(s) }
  const L = (e: number) => -0.691 + 10 * Math.log10(e + 1e-12), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)
  const g = z.filter(e => L(e) > -70); if (!g.length) return -Infinity
  const th = L(mean(g)) - 10; return L(mean(g.filter(e => L(e) > th)))
}

export function fft(re: Float32Array, im: Float32Array, inv = false) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t } }
  for (let l = 2; l <= n; l <<= 1) {
    const h = l >> 1, an = ((inv ? 2 : -2) * Math.PI) / l
    for (let k = 0; k < h; k++) { const c = Math.cos(an * k), s = Math.sin(an * k); for (let i = k; i < n; i += l) { const j = i + h, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b } }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n }
}
const median = (a: Float32Array, n: number) => { for (let i = 1; i < n; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j-- } a[j + 1] = v } return a[n >> 1] }
/**
 * Separazione stimata in [voce, batteria, basso, altro] con maschere spettrali
 * (armonico/percussivo + posizione al centro). Le quattro parti sommate ridanno l'originale.
 */
export function split(chs: Chs, sr: number, progress?: (p: number) => void): Chs[] {
  const N = 2048, H = 512, B = N / 2 + 1, L = chs[0], R = chs[1] ?? chs[0], len = L.length, T = Math.ceil(len / H) + 4
  const win = Float32Array.from({ length: N }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)))
  const spec = (t: number) => { const re = new Float32Array(N), im = new Float32Array(N), o = (t - 3) * H; for (let i = 0; i < N; i++) { re[i] = (L[o + i] ?? 0) * win[i]; im[i] = (R[o + i] ?? 0) * win[i] } fft(re, im); return [re, im] }
  const mag = new Float32Array(T * B)
  for (let t = 0; t < T; t++) { const [re, im] = spec(t); for (let k = 0; k < B; k++) { const j = (N - k) % N; mag[t * B + k] = Math.sqrt((re[k] ** 2 + im[k] ** 2 + re[j] ** 2 + im[j] ** 2) / 2) } if (t % 200 === 0) progress?.((0.3 * t) / T) }
  const out = [0, 1, 2, 3].map(() => [new Float32Array(len), new Float32Array(len)]), M = 8, w = new Float32Array(17), hz = sr / N
  for (let t = 0; t < T; t++) {
    const [re, im] = spec(t), ms = [0, 1, 2, 3].map(() => new Float32Array(B))
    for (let k = 0; k < B; k++) {
      let n = 0; for (let d = -M; d <= M; d++) { const u = t + d; if (u >= 0 && u < T) w[n++] = mag[u * B + k] } const h = median(w, n) ** 2
      n = 0; for (let d = -M; d <= M; d++) { const u = k + d; if (u >= 0 && u < B) w[n++] = mag[t * B + u] } const p = median(w, n) ** 2
      const perc = p / (h + p + 1e-12), f = k * hz, j = (N - k) % N
      const lr = (re[k] + re[j]) / 2, li = (im[k] - im[j]) / 2, rr = (im[k] + im[j]) / 2, ri = (re[j] - re[k]) / 2
      const side = (lr - rr) ** 2 + (li - ri) ** 2, mid = (lr + rr) ** 2 + (li + ri) ** 2, center = Math.max(0, 1 - 4 * (side / (mid + 1e-12)))
      const low = f < 110 ? 1 : f < 220 ? (220 - f) / 110 : 0, voc = f > 130 && f < 9000 ? center * (chs[1] ? 0.95 : 0.6) : 0
      const harm = 1 - perc; ms[1][k] = perc; ms[2][k] = harm * low; ms[0][k] = harm * (1 - low) * voc; ms[3][k] = harm * (1 - low) * (1 - voc)
    }
    const o = (t - 3) * H
    for (let s = 0; s < 4; s++) {
      const a = new Float32Array(N), b = new Float32Array(N); for (let k = 0; k < N; k++) { const g = ms[s][k < B ? k : N - k]; a[k] = re[k] * g; b[k] = im[k] * g }
      fft(a, b, true); for (let i = 0; i < N; i++) { const q = o + i; if (q >= 0 && q < len) { out[s][0][q] += (a[i] * win[i]) / 2; out[s][1][q] += (b[i] * win[i]) / 2 } }
    }
    if (t % 100 === 0) progress?.(0.3 + (0.7 * t) / T)
  }
  return out
}

export const EQ_BANDS = [90, 250, 700, 2000, 5000, 11000]
/** Confronta la stessa voce prima e dopo: stima l'EQ e quanta compressione è stata usata. */
export function matchTone(dry: Chs, wet: Chs, sr: number) {
  const bands = (x: Float32Array) => {
    const N = 4096, e = EQ_BANDS.map(() => 0)
    for (let o = 0; o + N < x.length; o += N) { const re = x.slice(o, o + N), im = new Float32Array(N); for (let i = 0; i < N; i++) re[i] *= 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); fft(re, im); EQ_BANDS.forEach((f, b) => { const lo = Math.max(1, Math.floor(((f / 1.5) * N) / sr)), hi = Math.min(N / 2, Math.ceil((f * 1.5 * N) / sr)); for (let k = lo; k < hi; k++) e[b] += re[k] ** 2 + im[k] ** 2 }) }
    return e.map(v => 10 * Math.log10(v + 1e-9))
  }
  const dyn = (x: Float32Array) => { const W = Math.floor(sr * 0.05), l: number[] = []; for (let i = 0; i + W < x.length; i += W) { let e = 0; for (let j = 0; j < W; j++) e += x[i + j] ** 2; const d = 10 * Math.log10(e / W + 1e-12); if (d > -55) l.push(d) } l.sort((a, b) => a - b); return { p50: l[l.length >> 1] ?? -30, range: (l[Math.floor(l.length * 0.95)] ?? 0) - (l[Math.floor(l.length * 0.3)] ?? 0) } }
  const a = mono(dry), b = mono(wet), A = bands(a), W = bands(b), diff = W.map((v, i) => v - A[i])
  const avg = [...diff].sort((x, y) => x - y).slice(2, 4).reduce((x, y) => x + y, 0) / 2
  const da = dyn(a), dw = dyn(b), ratio = Math.min(12, Math.max(1, da.range / Math.max(1, dw.range)))
  return { eq: diff.map(d => Math.round(Math.max(-15, Math.min(15, d - avg)) * 10) / 10), ratio: Math.round(ratio * 10) / 10, threshold: Math.round(da.p50), gain: Math.round(avg * 10) / 10 }
}
