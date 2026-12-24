import type { Note } from './types'
export interface MidiTrack { name: string; drums: boolean; notes: Note[] }
export function parseMidi(buf: ArrayBuffer): { bpm: number; sig?: [number, number]; tracks: MidiTrack[] } {
  const d = new DataView(buf); let o = 0
  const str = (n: number) => { let s = ''; while (n--) s += String.fromCharCode(d.getUint8(o++)); return s }
  if (str(4) !== 'MThd') throw new Error('Non è un file MIDI valido')
  const hl = d.getUint32(o); const nt = d.getUint16(o + 6), div = d.getUint16(o + 8); o += 4 + hl
  if (div & 0x8000) throw new Error('Formato MIDI SMPTE non supportato')
  let bpm = 0, sig: [number, number] | undefined; const tracks: MidiTrack[] = []
  for (let t = 0; t < nt && o + 8 <= d.byteLength; t++) {
    const id = str(4), len = d.getUint32(o); o += 4; const end = Math.min(o + len, d.byteLength); if (id !== 'MTrk') { o = end; continue }
    let tick = 0, st = 0, name = ''; const chs = new Map<number, Note[]>(), open = new Map<number, Note[]>()
    const vlq = () => { let v = 0, b; do { b = d.getUint8(o++); v = (v << 7) | (b & 127) } while (b & 128); return v }
    while (o < end) {
      tick += vlq(); let s = d.getUint8(o); if (s & 128) { o++; if (s < 0xf0) st = s } else s = st
      if (s === 0xff) { const ty = d.getUint8(o++), l = vlq(), at = o; if (ty === 3) { const b = new Uint8Array(buf, o, l); name = new TextDecoder().decode(b) } else if (ty === 0x51 && !bpm) bpm = 60e6 / ((d.getUint8(o) << 16) | d.getUint16(o + 1)); else if (ty === 0x58 && !sig) sig = [d.getUint8(o), 2 ** d.getUint8(o + 1)]; o = at + l; continue }
      if (s === 0xf0 || s === 0xf7) { const l = vlq(); o += l; continue }
      const ty = s >> 4, ch = s & 15, a = d.getUint8(o++), b = ty === 12 || ty === 13 ? 0 : d.getUint8(o++), k = ch * 128 + a, q = tick / div
      if (ty === 9 && b) { const n = { p: a, s: q, d: 0.1, v: b / 127 }; if (!chs.has(ch)) chs.set(ch, []); chs.get(ch)!.push(n); open.set(k, [...(open.get(k) ?? []), n]) }
      else if (ty === 8 || ty === 9) { const n = open.get(k)?.shift(); if (n) n.d = Math.max(0.02, q - n.s) }
    }
    o = end; for (const [ch, notes] of chs) tracks.push({ name: name || `Traccia ${tracks.length + 1}`, drums: ch === 9, notes })
  }
  return { bpm: Math.round((bpm || 120) * 100) / 100, sig, tracks }
}
export function writeMidi(bpm: number, sig: [number, number], tracks: MidiTrack[]): Uint8Array {
  const D = 480, vlq = (v: number) => { const b = [v & 127]; while ((v >>= 7)) b.unshift((v & 127) | 128); return b }, u32 = (v: number) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255], A = (s: string) => [...s].map(c => c.charCodeAt(0))
  const chunk = (b: number[]) => [...A('MTrk'), ...u32(b.length + 4)].concat(b, [0, 0xff, 0x2f, 0]), us = Math.round(60e6 / bpm)
  const out = [chunk([0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 4, sig[0], Math.log2(sig[1]), 24, 8])]
  let c = 0
  for (const t of tracks) {
    const ch = t.drums ? 9 : (c === 9 ? ++c : c) % 16; if (!t.drums) c++
    const ev = t.notes.flatMap(n => [{ t: Math.round(n.s * D), o: 1, b: [0x90 | ch, n.p, Math.max(1, Math.round(n.v * 127))] }, { t: Math.max(Math.round(n.s * D) + 1, Math.round((n.s + n.d) * D)), o: 0, b: [0x80 | ch, n.p, 0] }]).sort((a, b) => a.t - b.t || a.o - b.o)
    const nm = [...new TextEncoder().encode(t.name)], b = [0, 0xff, 3, ...vlq(nm.length), ...nm]; let last = 0
    for (const e of ev) { b.push(...vlq(e.t - last), ...e.b); last = e.t } out.push(chunk(b))
  }
  return new Uint8Array([...A('MThd'), 0, 0, 0, 6, 0, 1, 0, out.length, D >> 8, D & 255].concat(...out))
}
