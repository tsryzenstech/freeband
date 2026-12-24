import { FX, mkFx } from './audio/fx'
import type { Fx, TrackType } from './types'
/** Indovina il ruolo di uno stem dal nome del file. */
export function guess(name: string): { type: TrackType; preset?: string; label: string } {
  const n = name.toLowerCase().replace(/\.[a-z0-9]+$/, ''), has = (r: RegExp) => r.test(n)
  const label = n.replace(/[_]+/g, ' ').replace(/^\s*\d+\s*[-.]?\s*/, '').trim() || n
  const L = label[0].toUpperCase() + label.slice(1)
  if (has(/drum|batteri|kick|snare|hat|808 ?kit|perc|beat/)) return { type: 'drums', label: L }
  if (has(/808/)) return { type: 'instrument', preset: 'b808', label: L }
  if (has(/bass|basso/)) return { type: 'instrument', preset: 'bass', label: L }
  if (has(/string|archi|violin/)) return { type: 'instrument', preset: 'strings', label: L }
  if (has(/pad/)) return { type: 'instrument', preset: 'pad', label: L }
  if (has(/lead|synth/)) return { type: 'instrument', preset: 'lead', label: L }
  if (has(/guit|chitarr/)) return { type: 'instrument', preset: 'guitar', label: L }
  return { type: 'instrument', preset: 'piano', label: L }
}
export const isMixdown = (n: string) => /mix ?down|master|full ?mix/i.test(n)
export const bpmFromName = (n: string) => { const m = n.match(/(\d{2,3}(?:\.\d+)?)\s*bpm/i); const v = m ? +m[1] : 0; return v >= 40 && v <= 300 ? v : 0 }

const FXA: [RegExp, string][] = [
  [/auto ?-?(pitch|tune)|intonazion|pitch corr/, 'autopitch'], [/de-?\s?ess|sibil/, 'deess'], [/gate/, 'gate'], [/limit/, 'limiter'], [/param\w* eq|eq param|parametric/, 'peq'], [/compress|\bcomp\b/, 'comp'],
  [/equal|\beq\b/, 'eq'], [/harmon|armon/, 'harmony'], [/pitch ?shift|octav|transpos|pitch/, 'pitch'], [/doubl|raddopp/, 'doubler'], [/robot|ring/, 'robot'], [/radio|phone|telefon|megaph/, 'radio'],
  [/reverb|river|\bhall\b|\broom\b|\bplate\b/, 'reverb'], [/delay|echo|eco\b/, 'delay'], [/chorus/, 'chorus'], [/flang/, 'flanger'], [/phas/, 'phaser'], [/tremol/, 'tremolo'], [/auto ?-?pan/, 'autopan'],
  [/bit|crush|lo-?fi/, 'crush'], [/\bamp|cabin|guitar/, 'amp'], [/dist|overdr|satur|fuzz|drive|tape|tube/, 'drive'], [/widen|stereo|ampiezza/, 'widener'], [/excit|air|eccit|enhanc/, 'air'], [/filter|filtro|wah/, 'filter'], [/gain|util|volume/, 'util']]
const PA: [RegExp, string[]][] = [
  [/thresh|soglia/, ['th']], [/ceil|tetto/, ['th']], [/ratio|rapporto/, ['ratio']], [/attack|attacco/, ['att']], [/release|rilascio/, ['rel']], [/knee/, ['knee']], [/make ?-?up|output gain/, ['gain', 'out']], [/mix|dry|wet|blend|amount wet/, ['mix']],
  [/decay|coda|room size|size|length/, ['decay']], [/pre-?\s?delay/, ['pre']], [/feedback|repeat|ripet/, ['fb']], [/speed|velocit|rate/, ['speed', 'rate']], [/depth|profond/, ['depth']], [/key|tonalit/, ['key']], [/scale|scala/, ['scale']], [/semi/, ['semi']],
  [/low ?cut|high ?pass|hpf|taglia bassi/, ['hp', 'low']], [/high ?cut|low ?pass|lpf|taglia alti/, ['lp', 'tone']], [/time|tempo/, ['time']], [/freq/, ['freq']], [/width|ampiezza/, ['width']], [/tone|tono/, ['tone']], [/drive|amount|intensit|strength/, ['amt', 'gain']], [/\bbits?\b/, ['bits']],
  [/bass|bassi/, ['bass', 'g1']], [/mid|medi/, ['mid', 'g3']], [/treble|high|alti/, ['treb', 'g6']], [/low/, ['g1']], [/gain|guadagno|level/, ['gain', 'out']], [/range|riduz/, ['range']]]
const KEY: Record<string, number> = { c: 0, do: 0, d: 2, re: 2, e: 4, mi: 4, f: 5, fa: 5, g: 7, sol: 7, a: 9, la: 9, b: 11, si: 11 }
const DIV: Record<string, number> = { '1/32': 0, '1/16': 1, '1/8': 2, '1/8.': 3, '1/8d': 3, '1/4': 4, '1/4.': 5, '1/4d': 5, '1/2': 6, '1/8t': 7, '1/4t': 8 }
/**
 * Legge un preset scritto a parole, una riga per effetto:
 *   Compressor: threshold -24 dB, ratio 4:1, attack 5 ms
 *   EQ: 250 Hz -3, 5 kHz +2
 * Restituisce la catena e i pezzi che non ha capito, così nulla va perso in silenzio.
 */
export function parsePreset(text: string): { fx: Fx[]; unknown: string[] } {
  const fx: Fx[] = [], unknown: string[] = []
  for (const raw of text.split(/\n|;/)) {
    const line = raw.trim().replace(/^[-*•\d.)\s]+(?=[a-zA-Z])/, ''); if (!line) continue
    const cut = line.search(/[:–—]|\s-\s/), head = (cut > 0 ? line.slice(0, cut) : line.split(/\s(?=[-+]?\d)|,/)[0]).toLowerCase(), hit = FXA.find(([r]) => r.test(head)), type = hit?.[1]
    if (!type) { unknown.push(line); continue }
    const m0 = head.match(hit![0])!
    const f = mkFx(type), defs = FX[type].p, body = cut > 0 ? line.slice(cut + 1).replace(/^\s*-\s/, '') : line.slice(m0.index! + m0[0].length).replace(/^\w+/, '')
    for (const part of body.split(/,(?!\d)|\||\s{2,}/)) {
      const s = part.trim().toLowerCase(); if (!s) continue
      const hz = s.match(/(\d+(?:\.\d+)?)\s*(k)?\s*hz\s*[:=]?\s*([-+]\s*\d+(?:\.\d+)?)/)
      if (type === 'eq' && hz) { const q = +hz[1] * (hz[2] ? 1000 : 1), b = [90, 250, 700, 2000, 5000, 11000].map((x, i) => [Math.abs(Math.log(x / q)), i]).sort((a, c) => a[0] - c[0])[0][1]; f.params['g' + (b + 1)] = lim(defs, 'g' + (b + 1), +hz[3].replace(/\s/g, '')); continue }
      const k = PA.filter(([r]) => r.test(s)).flatMap(([, x]) => x).find(x => defs.some(d => d.k === x))
      if (k === 'key') { const m = s.match(/(?:key|tonalit\S*)\s*[:=]?\s*(do|re|mi|fa|sol|la|si|[a-g])\s*(#|b(?!\w))?/); if (m) { f.params.key = (KEY[m[1]] + (m[2] === '#' ? 1 : m[2] ? -1 : 0) + 12) % 12; if (/min/.test(s)) f.params.scale = 1; else if (/maj|magg/.test(s)) f.params.scale = 0; continue } }
      if (k === 'scale') { f.params.scale = /min/.test(s) ? 1 : /chrom|cromat/.test(s) ? 2 : 0; continue }
      const dv = s.match(/1\/\d+\s?[.dt]?/); if (k === 'time' && type === 'delay' && dv && dv[0].replace(/\s/g, '') in DIV) { f.params.time = DIV[dv[0].replace(/\s/g, '')]; continue }
      const m = s.match(/([-+]?\s?\d+(?:\.\d+)?)\s*(k\s*hz|k\b|ms|s\b|sec)?/)
      if (!k || !m || (k === 'time' && type === 'delay')) { unknown.push(`${FX[type].n}: ${part.trim()}`); continue }
      let v = +m[1].replace(/\s/g, ''); const u = m[2] ?? '', def = defs.find(d => d.k === k)!
      if (/^k/.test(u)) v *= 1000; if (def.unit === 'ms' && /^s/.test(u)) v *= 1000; if (def.unit === 's' && u === 'ms') v /= 1000
      f.params[k] = lim(defs, k, v)
    }
    fx.push(f)
  }
  return { fx, unknown }
}
const lim = (d: { k: string; min: number; max: number }[], k: string, v: number) => { const x = d.find(q => q.k === k)!; return Math.max(x.min, Math.min(x.max, v)) }
