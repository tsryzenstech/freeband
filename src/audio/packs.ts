import { SCALES, type Note } from '../types'
/** Pattern generati: ogni riga è una variante, ogni colonna una parte. Seed fisso = sempre lo stesso risultato. */
export interface Pack { n: string; bpm: number; key: number; scale: number; kit: string; inst: [string, string, string, string]; prog: number[]; feel: 'four' | 'trap' | 'boom' | 'break' }
export const PACKS: Record<string, Pack> = {
  notturno: { n: 'Notturno', bpm: 88, key: 9, scale: 1, kit: 'lofi', inst: ['sub', 'epiano', 'kalimba', 'glass'], prog: [0, 5, 3, 4], feel: 'boom' },
  periferia: { n: 'Periferia', bpm: 140, key: 2, scale: 1, kit: 'trap', inst: ['b808', 'felt', 'bells', 'choir'], prog: [0, 0, 5, 6], feel: 'trap' },
  terrazza: { n: 'Terrazza', bpm: 122, key: 5, scale: 1, kit: 'club', inst: ['bass', 'organ', 'pluck', 'strings'], prog: [0, 6, 5, 6], feel: 'four' },
  riviera: { n: 'Riviera', bpm: 104, key: 7, scale: 0, kit: 'club', inst: ['reese', 'piano', 'lead', 'pad'], prog: [0, 4, 5, 3], feel: 'four' },
  asfalto: { n: 'Asfalto', bpm: 170, key: 4, scale: 1, kit: 'industria', inst: ['reese', 'glass', 'square', 'pad'], prog: [0, 0, 3, 5], feel: 'break' },
  cortile: { n: 'Cortile', bpm: 96, key: 0, scale: 0, kit: 'acustica', inst: ['bass', 'guitar', 'whistle', 'strings'], prog: [0, 5, 3, 4], feel: 'boom' }
}
export const PARTS = ['Batteria', 'Percussioni', 'Basso', 'Accordi', 'Melodia', 'Atmosfera']
export const partInst = (k: Pack, part: number) => part < 2 ? null : k.inst[[0, 1, 2, 3][part - 2]]
const rng = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647
const seedOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483646, 7) + 1
export function deg(k: { key: number; scale: number }, d: number, oct: number) { const iv = SCALES[k.scale].iv, n = iv.length; return 12 * (oct + 1) + k.key + iv[((d % n) + n) % n] + 12 * Math.floor(d / n) }
export const PART_LEN = 16
export function pattern(k: Pack, part: number, v: number, seed = 0): Note[] {
  const r = rng(seedOf(k.n) * (part + 1) + v * 977 + seed * 131 + 1), o: Note[] = []; r(); r()
  const n = (p: number, s: number, d = 0.25, vel = 0.85) => { if (s < PART_LEN) o.push({ p, s, d: Math.min(d, PART_LEN - s), v: Math.min(1, vel) }) }
  if (part === 0) for (let b = 0; b < 4; b++) {
    const B = b * 4
    if (k.feel === 'four') { [0, 1, 2, 3].forEach(i => n(36, B + i, 0.25, 0.95)); if (v !== 1) { n(39, B + 1); n(39, B + 3) } for (let i = 0; i < 4; i++) n(46, B + i + 0.5, 0.25, 0.6); if (v > 1) for (let i = 0; i < 16; i++) n(42, B + i / 4, 0.1, 0.3 + r() * 0.3) }
    else if (k.feel === 'trap') { n(36, B, 0.25, 1); if (r() > 0.3) n(36, B + 1.5 + Math.floor(r() * 3) / 4); if (v) n(36, B + 3.25, 0.25, 0.8); n(38, B + 2, 0.25, 0.95); for (let i = 0; i < 8; i++) { const roll = v > 1 && r() > 0.8 ? 3 : 1; for (let j = 0; j < roll; j++) n(42, B + i / 2 + (j * 0.5) / roll, 0.1, 0.5 + r() * 0.25) } }
    else if (k.feel === 'break') { n(36, B, 0.25, 1); n(36, B + 2.5); n(38, B + 1, 0.25, 0.95); n(38, B + 3, 0.25, 0.95); if (v) { n(38, B + 1.75, 0.2, 0.35); n(38, B + 2.25, 0.2, 0.35) } for (let i = 0; i < 8; i++) n(v > 1 ? 51 : 42, B + i / 2, 0.1, i % 2 ? 0.45 : 0.65) }
    else { n(36, B, 0.25, 0.95); n(36, B + (r() > 0.5 ? 2.5 : 1.75), 0.25, 0.8); if (v > 1) n(36, B + 2.75, 0.2, 0.7); n(38, B + 1); n(38, B + 3); for (let i = 0; i < 8; i++) n(42, B + i / 2 + (i % 2 ? 0.07 : 0), 0.1, i % 2 ? 0.35 : 0.6) }
    if (b === 3 && v === 3) [0, 1, 2, 3].forEach(i => n(i % 2 ? 48 : 45, B + 3 + i / 4, 0.2, 0.7))
  }
  if (part === 1) { const p = [54, 56, 37, 54][v]; for (let i = 0; i < 64; i++) if (v === 0 || v === 3 ? i % (v ? 1 : 2) === 0 : [0, 3, 6, 10, 12].includes((i + v) % 16)) n(p, i / 4, 0.1, 0.35 + r() * 0.35) }
  if (part === 2) k.prog.forEach((d, b) => { const B = b * 4, f = deg(k, d, d > 3 ? 1 : 2); if (v === 0) n(f, B, 3.8, 0.9); else if (v === 1) [0, 1.5, 2.5].forEach(s => n(f, B + s, 0.9, 0.85)); else if (v === 2) for (let i = 0; i < 8; i++) n(f + (i % 4 === 3 ? 12 : 0), B + i / 2, 0.4, 0.8); else for (let i = 0; i < 4; i++) n(deg(k, d + [0, 4, 7, 4][i], d > 3 ? 1 : 2), B + i, 0.85, 0.85) })
  if (part === 3) k.prog.forEach((d, b) => { const B = b * 4, ch = [0, 2, 4, 6].map(x => deg(k, d + x, d > 3 ? 3 : 4)).slice(0, v > 1 ? 4 : 3); if (v === 0) ch.forEach(p => n(p, B, 3.8, 0.6)); else if (v === 1) [0, 1.5, 3].forEach(s => ch.forEach(p => n(p, B + s, 0.8, 0.6))); else if (v === 2) for (let i = 0; i < 8; i++) n(ch[i % 4], B + i / 2, 0.6, 0.65); else [0.5, 1.5, 2.5, 3.5].forEach(s => ch.forEach(p => n(p, B + s, 0.3, 0.6))) })
  if (part === 4) { let d = 7; const mot = Array.from({ length: 8 }, () => ({ s: Math.floor(r() * 16) / 4, j: Math.floor(r() * 5) - 2 })).filter((m, i, a) => a.findIndex(x => x.s === m.s) === i).sort((a, b) => a.s - b.s).slice(0, 4 + v); for (let b = 0; b < 4; b++) mot.forEach((m, i) => { const strong = m.s % 2 === 0, root = k.prog[b]; d = strong ? root + [0, 2, 4][Math.floor(r() * 3)] + (root > 3 ? 0 : 7) : d + m.j; d = Math.max(3, Math.min(13, d)); n(deg(k, d, 4), b * 4 + m.s, Math.min(1, ((mot[i + 1]?.s ?? 4) - m.s) * 0.9), 0.6 + r() * 0.25) }) }
  if (part === 5) k.prog.forEach((d, b) => { if (v < 2) [0, 4, ...(v ? [8] : [])].forEach(x => n(deg(k, d + x, 4), b * 4, 4, 0.5)); else if (b % 2 === 0) [0, 2, 4].slice(0, v).forEach(x => n(deg(k, d + x, 5), b * 4, 7.5, 0.45)) })
  return o.sort((a, b) => a.s - b.s)
}
