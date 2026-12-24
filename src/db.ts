import type { Preset, Project } from './types'
/** Local storage: everything stays in the browser. */
export interface FileRec { id: string; name: string; blob: Blob }
export interface Version { id: string; project: string; at: number; label: string; data: Project }
let dbp: Promise<IDBDatabase> | undefined
function open() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('freeband', 2)
    r.onupgradeneeded = () => { for (const s of ['projects', 'files', 'presets', 'versions', 'meta']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }) }
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result) }; r.onerror = () => { dbp = undefined; rej(r.error) }
  }))
}
async function tx<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), q = f(t.objectStore(store))
    t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error ?? q.error)
  })
}
const crud = <T,>(s: string) => ({
  all: () => tx<T[]>(s, 'readonly', o => o.getAll()),
  get: (id: string) => tx<T | undefined>(s, 'readonly', o => o.get(id)),
  put: (v: T) => tx(s, 'readwrite', o => o.put(v)),
  del: (id: string) => tx(s, 'readwrite', o => o.delete(id))
})
export const db = { projects: crud<Project>('projects'), files: crud<FileRec>('files'), presets: crud<Preset>('presets'), versions: crud<Version>('versions'), meta: crud<{ id: string; value: unknown }>('meta') }

export function filesOf(p: Project): Set<string> {
  const s = new Set<string>()
  for (const t of p.tracks) {
    for (const c of t.clips) { if (c.file) s.add(c.file); c.takes?.forEach(k => s.add(k.file)) }
    t.pads?.forEach(d => d.file && s.add(d.file))
    Object.values(t.cells ?? {}).forEach(c => s.add(c.file))
  }
  return s
}
/** Deletes the project and only the audio files no other project or version uses. */
export async function removeProject(p: Project) {
  const vs = await db.versions.all(), mine = vs.filter(v => v.project === p.id)
  const used = new Set<string>()
  for (const q of await db.projects.all()) if (q.id !== p.id) filesOf(q).forEach(f => used.add(f))
  for (const v of vs) if (v.project !== p.id) filesOf(v.data).forEach(f => used.add(f))
  const drop = new Set([p, ...mine.map(v => v.data)].flatMap(q => [...filesOf(q)]).filter(f => !used.has(f)))
  await db.projects.del(p.id)
  for (const v of mine) await db.versions.del(v.id)
  for (const f of drop) await db.files.del(f)
}
