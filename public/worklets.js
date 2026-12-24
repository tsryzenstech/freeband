// Processori AudioWorklet di FreeBand
const P = (name, d, min, max) => ({ name, defaultValue: d, minValue: min, maxValue: max, automationRate: 'k-rate' })
const db = x => 20 * Math.log10(x + 1e-9), lin = d => Math.pow(10, d / 20)

class Dyn extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [P('th', -20, -80, 0), P('ratio', 4, 1, 100), P('att', 5, 0.05, 500), P('rel', 100, 1, 3000), P('knee', 6, 0, 40), P('gain', 0, -40, 40), P('freq', 6000, 500, 16000)] }
  constructor(o) { super(); this.mode = o.processorOptions.mode; this.env = -90; this.g = 1; this.hold = 0; this.lp = [0, 0]; this.buf = [new Float32Array(1024), new Float32Array(1024)]; this.w = 0; this.n = 0; this.min = 0 }
  process([i], [o], p) {
    const L = o[0], n = L.length, sr = sampleRate, m = this.mode
    const th = p.th[0], ra = p.ratio[0], a = Math.exp(-1 / (sr * p.att[0] / 1000)), r = Math.exp(-1 / (sr * p.rel[0] / 1000)), kn = p.knee[0], mk = lin(p.gain[0])
    const c = 1 - Math.exp(-2 * Math.PI * p.freq[0] / sr), la = m === 'limit' ? Math.floor(sr * 0.005) : 0
    const x0 = i[0], x1 = i[1] || i[0]
    for (let s = 0; s < n; s++) {
      let l = x0 ? x0[s] : 0, q = x1 ? x1[s] : 0
      if (m === 'deess') {
        this.lp[0] += c * (l - this.lp[0]); this.lp[1] += c * (q - this.lp[1])
        const hl = l - this.lp[0], hr = q - this.lp[1], lv = db(Math.max(Math.abs(hl), Math.abs(hr)))
        this.env = lv > this.env ? lv + (this.env - lv) * a : lv + (this.env - lv) * r
        const gr = Math.min(0, (th - this.env) * (1 - 1 / ra)), g = lin(gr); this.min = Math.min(this.min, gr)
        o[0][s] = this.lp[0] + hl * g; if (o[1]) o[1][s] = this.lp[1] + hr * g
        continue
      }
      if (m === 'limit') { l *= mk; q *= mk }
      const pk = Math.max(Math.abs(l), Math.abs(q))
      if (m === 'gate') {
        if (db(pk) > th) this.hold = sr * 0.03; else if (this.hold > 0) this.hold--
        const t = this.hold > 0 ? 1 : lin(-ra); this.g = t > this.g ? t + (this.g - t) * a : t + (this.g - t) * r
        this.min = Math.min(this.min, db(this.g)); l *= this.g; q *= this.g
      } else if (m === 'comp') {
        const v = db(pk); this.env = v > this.env ? v + (this.env - v) * a : v + (this.env - v) * r
        const ov = this.env - th; let gr = 0
        if (ov > kn / 2) gr = ov * (1 / ra - 1); else if (ov > -kn / 2) gr = (1 / ra - 1) * (ov + kn / 2) ** 2 / (2 * kn || 1)
        this.min = Math.min(this.min, gr); const g = lin(gr) * mk; l *= g; q *= g
      } else {
        const cl = lin(th), t = pk > cl ? cl / pk : 1
        if (t < this.g) { this.hold = la * 2; this.tgt = Math.min(this.tgt ?? 1, t) } else if (this.hold > 0) this.hold--; else this.tgt = 1
        const tg = this.tgt ?? 1, k = tg < this.g ? Math.exp(-5 / la) : r; this.g = tg + (this.g - tg) * k
        const w = this.w, rd = (w - la + 1024) & 1023; this.buf[0][w] = l; this.buf[1][w] = q; this.w = (w + 1) & 1023
        l = Math.max(-cl, Math.min(cl, this.buf[0][rd] * this.g)); q = Math.max(-cl, Math.min(cl, this.buf[1][rd] * this.g)); this.min = Math.min(this.min, db(this.g))
      }
      o[0][s] = l; if (o[1]) o[1][s] = q
    }
    if (++this.n % 12 === 0) { this.port.postMessage(this.min); this.min = 0 }
    return true
  }
}
registerProcessor('fb-dyn', Dyn)

// Correttore/trasportatore: testina di lettura che salta di periodi interi (niente "voce robot" involontaria)
class Pitch extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [P('mask', 4095, 0, 4095), P('speed', 20, 0, 500), P('amt', 100, 0, 100), P('semi', 0, -24, 24), P('deg', 0, -14, 14), P('mix', 100, 0, 100)] }
  constructor() { super(); this.N = 16384; this.b = [new Float32Array(this.N), new Float32Array(this.N)]; this.m = new Float32Array(4096); this.mw = 0; this.w = 0; this.acc = 0; this.an = 0; this.q = Math.max(1, Math.round(sampleRate / 12000)); this.r = sampleRate / this.q; this.base = Math.floor(sampleRate * 0.012); this.d = this.base; this.d2 = 0; this.x = 0; this.per = sampleRate * 0.01; this.semi = 0; this.f = 0; this.t = 0 }
  detect() {
    const L = Math.floor(this.r / 75), l0 = Math.floor(this.r / 1000), W = L, b = this.m, s = this.mw - W - L - 1 + 8192
    let e = 0, sum = 0; const d = this.D || (this.D = new Float32Array(L + 2))
    for (let i = 0; i < W; i++) { const v = b[(s + i) & 4095]; e += v * v }
    if (e / W < 1e-5) return 0
    for (let l = 1; l <= L; l++) { let c = 0; for (let i = 0; i < W; i++) { const v = b[(s + i) & 4095] - b[(s + i + l) & 4095]; c += v * v } sum += c; d[l] = c * l / (sum + 1e-12) }
    for (let l = l0; l < L; l++) if (d[l] < 0.2) { while (l + 1 < L && d[l + 1] < d[l]) l++; const a = d[l - 1], c = d[l + 1], q = a - 2 * d[l] + c; return this.r / (l + (q ? 0.5 * (a - c) / q : 0)) }
    return 0
  }
  rd(b, d) { const p = this.w - d + this.N, k = Math.floor(p), f = p - k, M = this.N - 1; const y0 = b[(k - 1) & M], y1 = b[k & M], y2 = b[(k + 1) & M], y3 = b[(k + 2) & M]; return y1 + 0.5 * f * (y2 - y0 + f * (2 * y0 - 5 * y1 + 4 * y2 - y3 + f * (3 * (y1 - y2) + y3 - y0))) }
  process([i], [o], p) {
    const n = o[0].length, x0 = i[0], x1 = i[1] || i[0], mask = Math.round(p.mask[0]) || 4095, mix = p.mix[0] / 100
    const k = p.speed[0] <= 0 ? 0 : Math.exp(-n / (sampleRate * p.speed[0] / 1000))
    this.an += n
    if (this.an >= 512) {
      this.an = 0; const f = this.detect()
      if (f) {
        this.per = sampleRate / f; const s = 69 + 12 * Math.log2(f / 440); let best = Math.round(s), bd = 99
        for (let c = Math.floor(s) - 7; c <= s + 7; c++) if (mask >> (((c % 12) + 12) % 12) & 1) { const q = Math.abs(c - s) - (c === this.last ? 0.15 : 0); if (q < bd) { bd = q; best = c } }
        this.last = best; let deg = Math.round(p.deg[0]), t = best; const st = Math.sign(deg)
        while (deg) { t += st; if (mask >> (((t % 12) + 12) % 12) & 1) deg -= st }
        this.t = (best - s) * p.amt[0] / 100 + (t - best); this.voiced = 1
      } else { this.t = this.hold ?? 0; this.voiced = 0 }
      if (this.voiced) this.hold = p.deg[0] ? Math.round(this.t) : 0
    }
    this.semi = this.t + (this.semi - this.t) * k
    const ratio = Math.pow(2, (this.semi + p.semi[0]) / 12), F = 256, lo = 40
    for (let s = 0; s < n; s++) {
      const l = x0 ? x0[s] : 0, r = x1 ? x1[s] : 0; this.b[0][this.w] = l; this.b[1][this.w] = r
      this.acc += (l + r) / 2; if (++this.x % this.q === 0) { this.m[this.mw] = this.acc / this.q; this.mw = (this.mw + 1) & 4095; this.acc = 0 }
      this.d += 1 - ratio; if (this.fade > 0) this.d2 += 1 - ratio
      if (!(this.fade > 0)) {
        const per = Math.max(48, this.per), mult = Math.ceil(F / per)
        let j = 0
        if (this.d < lo + F * Math.max(0, ratio - 1)) j = per * mult
        else if (this.d > this.base + per * mult) j = -per * mult
        else if (Math.abs(ratio - 1) < 1e-4 && this.d - this.base > per / 2) j = -per
        if (j) { this.d2 = this.d; this.d = Math.max(lo, this.d + j); this.fade = F }
      }
      for (let c = 0; c < o.length; c++) {
        let y = this.rd(this.b[c], this.d + 2)
        if (this.fade > 0) { const g = this.fade / F; y = y * (1 - g) + this.rd(this.b[c], Math.max(2, this.d2 + 2)) * g }
        const dry = this.b[c][(this.w - this.base + this.N) & (this.N - 1)]; o[c][s] = y * mix + dry * (1 - mix)
      }
      if (this.fade > 0) this.fade--
      this.w = (this.w + 1) & (this.N - 1)
    }
    return true
  }
}
registerProcessor('fb-pitch', Pitch)

class Crush extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [P('bits', 8, 1, 16), P('down', 4, 1, 50)] }
  constructor() { super(); this.h = [0, 0]; this.n = 0 }
  process([i], [o], p) {
    const q = Math.pow(2, p.bits[0] - 1), d = p.down[0]
    for (let s = 0; s < o[0].length; s++) { if (++this.n >= d) { this.n -= d; for (let c = 0; c < 2; c++) { const x = i[c] || i[0]; this.h[c] = x ? Math.round(x[s] * q) / q : 0 } } for (let c = 0; c < o.length; c++) o[c][s] = this.h[c] }
    return true
  }
}
registerProcessor('fb-crush', Crush)

class Rec extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.port.onmessage = () => { this.on = false } }
  process([i]) { if (i[0] && this.on) this.port.postMessage({ t: currentTime, d: i.slice(0, 2).map(c => c.slice()) }); return this.on }
}
registerProcessor('fb-rec', Rec)
