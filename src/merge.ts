import { uid, type Project, type Track } from './types'
export const META = ['name', 'bpm', 'sig', 'key', 'scale', 'master', 'aux', 'lyrics'] as const
export interface Op { set?: Partial<Project>; tracks?: Track[]; del?: string[]; order?: string[] }
export const eq = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const ids = (p: Project) => p.tracks.map(t => t.id)
/** Cosa è cambiato da `a` a `b`, a livello di traccia. */
export function diff(a: Project, b: Project): Op | null {
  const m = new Map(a.tracks.map(t => [t.id, t])), o: Op = {}, set = META.filter(k => !eq(a[k], b[k])), tr = b.tracks.filter(t => !eq(m.get(t.id), t)), del = ids(a).filter(i => !b.tracks.some(t => t.id === i))
  if (set.length) o.set = Object.fromEntries(set.map(k => [k, b[k]])); if (tr.length) o.tracks = tr; if (del.length) o.del = del; if (!eq(ids(a), ids(b))) o.order = ids(b)
  return Object.keys(o).length ? o : null
}
export function apply(p: Project, o: Op): Project {
  const m = new Map(p.tracks.map(t => [t.id, t])); o.tracks?.forEach(t => m.set(t.id, t)); o.del?.forEach(i => m.delete(i)); let l = [...m.values()]
  if (o.order) { const x = new Map(o.order.map((i, n) => [i, n])); l = l.sort((a, b) => (x.get(a.id) ?? 1e9) - (x.get(b.id) ?? 1e9)) }
  return { ...p, ...o.set, tracks: l }
}
/** Chiavi toccate da un'operazione: servono a capire quali modifiche locali sono ancora in viaggio. */
export const keysOf = (o: Op) => [...Object.keys(o.set ?? {}), ...(o.tracks ?? []).map(t => 't:' + t.id), ...(o.del ?? []).map(i => 't:' + i), ...(o.order ? ['order'] : [])]
export function without(o: Op, busy: (k: string) => boolean): Op { return { set: o.set && Object.fromEntries(Object.entries(o.set).filter(([k]) => !busy(k))), tracks: o.tracks?.filter(t => !busy('t:' + t.id)), del: o.del?.filter(i => !busy('t:' + i)), order: busy('order') ? undefined : o.order } }
/**
 * Fusione a tre vie. Tracce diverse si uniscono da sole; se la stessa traccia è cambiata
 * da entrambe le parti si tengono tutte e due le versioni, così nessuno perde lavoro.
 */
export function merge3(base: Project, mine: Project, theirs: Project): { doc: Project; kept: string[] } {
  const B = new Map(base.tracks.map(t => [t.id, t])), M = new Map(mine.tracks.map(t => [t.id, t])), T = new Set(ids(theirs)), out: Track[] = [], kept: string[] = []
  for (const t of theirs.tracks) {
    const b = B.get(t.id), m = M.get(t.id)
    if (!m) { if (!b || !eq(b, t)) out.push(t); continue } // eliminata da me: resta solo se gli altri l'hanno cambiata
    if (eq(m, t) || (b && eq(m, b))) out.push(t); else if (b && eq(t, b)) out.push(m)
    else { out.push(t, { ...structuredClone(m), id: uid(), name: `${m.name} (la mia versione)`, mute: true }); kept.push(m.name) }
  }
  mine.tracks.forEach((m, i) => { if (!T.has(m.id) && !(B.has(m.id) && eq(B.get(m.id), m))) out.splice(B.has(m.id) ? i : out.length, 0, m) })
  const set = Object.fromEntries(META.map(k => [k, eq(mine[k], base[k]) ? theirs[k] : mine[k]]))
  if (eq(ids(theirs), ids(base)) && !eq(ids(mine), ids(base))) { const x = new Map(ids(mine).map((i, n) => [i, n])); out.sort((a, b) => (x.get(a.id) ?? 1e9) - (x.get(b.id) ?? 1e9)) }
  return { doc: { ...mine, ...set, tracks: out }, kept }
}
