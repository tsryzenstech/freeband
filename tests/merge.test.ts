import { expect, it } from 'vitest'
import { apply, diff, merge3 } from '../src/merge'
import { newProject, newTrack, type Project } from '../src/types'
const base = () => { const p = newProject('A'); p.tracks = [1, 2, 3].map(i => newTrack('instrument', i, { id: 't' + i, name: 'T' + i })); return p }
const mod = (p: Project, f: (p: Project) => void) => { const q = structuredClone(p); f(q); return q }
it('diff + apply ricostruisce il progetto', () => { const a = base(), b = mod(a, p => { p.bpm = 90; p.tracks.splice(0, 1); p.tracks.reverse(); p.tracks[0].vol = 0.1; p.tracks.push(newTrack('audio', 4)) }); expect(apply(a, diff(a, b)!)).toEqual(b); expect(diff(a, structuredClone(a))).toBeNull() })
it('tracce e impostazioni diverse si uniscono', () => { const b = base(), r = merge3(b, mod(b, p => { p.tracks[0].vol = 0.1; p.bpm = 90 }), mod(b, p => { p.tracks[1].vol = 0.2; p.lyrics = 'x' })); expect(r.kept).toEqual([]); expect(r.doc.tracks.map(t => t.vol)).toEqual([0.1, 0.2, 0.8]); expect([r.doc.bpm, r.doc.lyrics]).toEqual([90, 'x']) })
it('stessa traccia: restano entrambe le versioni', () => { const b = base(), r = merge3(b, mod(b, p => { p.tracks[0].vol = 0.1 }), mod(b, p => { p.tracks[0].vol = 0.2 })); expect(r.kept).toEqual(['T1']); expect(r.doc.tracks.map(t => t.vol)).toEqual([0.2, 0.1, 0.8, 0.8]) })
it('eliminazioni: vince chi ha modificato', () => { const b = base(), del = mod(b, p => { p.tracks.shift() }), ch = mod(b, p => { p.tracks[0].vol = 0.1 }); expect(merge3(b, del, ch).doc.tracks).toHaveLength(3); expect(merge3(b, ch, del).doc.tracks).toHaveLength(3); expect(merge3(b, del, b).doc.tracks).toHaveLength(2); expect(merge3(b, b, del).doc.tracks).toHaveLength(2) })
