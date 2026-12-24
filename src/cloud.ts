import { useSyncExternalStore } from 'react'
import { buffers, engine, remote } from './audio/engine'
import { cleanTrack, sanitize } from './audio/export'
import { db, filesOf, removeProject } from './db'
import { apply, diff, keysOf, merge3, without, type Op } from './merge'
import * as S from './store'
import { newProject, uid, type Project, type Role } from './types'

export interface Person { id: string; username: string; name: string; role: Role; band?: number }
export interface Band { id: string; name: string; role: Role; members: Person[] }
export interface Rev { n: number; parent: number | null; note: string; at: number; author: string | null; user: string | null; summary: { added: string[]; changed: string[]; removed: string[]; meta: string[] } }
export interface Comment { id: string; text: string; beat: number | null; rev: number; at: number; user: string; author: string | null }
export interface Info { id: string; name: string; head: number; role: Role; band: string | null; forked: string | null; link: { token: string; role: Role } | null; people: Person[]; invites: { id: string; role: Role; email?: string; token?: string; username?: string }[]; revisions: Rev[]; comments: Comment[]; live: boolean }
export interface CloudProject { id: string; name: string; head: number; updated: number; deleted: number | null; role: Role; band: string | null; bandName: string | null; people: string[]; live: boolean }
export interface Me { user: { id: string; username: string; name: string }; bands: Band[]; invites: { id: string; role: Role; message: string; project?: string; band?: string; sender?: string }[]; notes: { id: string; project: string; text: string; at: number; seen: number }[]; projects: CloudProject[] }
export interface Peer { client: string; user: string; name: string; live: boolean; beat: number; track: string }
interface C { server: boolean | null; me: Me | null; info: Info | null; peers: Peer[]; live: boolean; roomLive: boolean; online: boolean; head: number }
let c: C = { server: null, me: null, info: null, peers: [], live: false, roomLive: false, online: false, head: 0 }
const subs = new Set<() => void>(), set = (x: Partial<C>) => { c = { ...c, ...x }; subs.forEach(f => f()) }
export const useCloud = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => c)
export const getCloud = () => c
export const client = uid()

export class ApiError extends Error { constructor(public status: number, m: string, public data: any) { super(m) } }
export async function api<T = any>(method: string, path: string, body?: unknown, raw?: { blob: Blob; name: string }): Promise<T> {
  const r = await fetch('api' + path, { method, credentials: 'same-origin', headers: { 'X-Freeband': '1', ...(raw ? { 'X-Name': encodeURIComponent(raw.name) } : body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? raw.blob : body !== undefined ? JSON.stringify(body) : undefined }).catch(() => { throw new ApiError(0, 'Server non raggiungibile: controlla la connessione', {}) })
  const j = await r.json().catch(() => null); if (!r.ok || !j) { if (r.status === 401 && c.me && !path.startsWith('/auth')) set({ me: null }); throw new ApiError(r.status, j?.error ?? 'Il server non ha risposto', j ?? {}) } return j
}
export async function refresh() { try { set({ me: await api<Me>('GET', '/me'), server: true }) } catch (e) { const s = (e as ApiError).status; if (s === 401) set({ me: null, server: true }); else if (c.server === null) set({ server: false }) } }
export async function start() {
  try { const r = await fetch('api/health'); set({ server: r.ok && (await r.json()).freeband === 1 }) } catch { set({ server: false }) }
  if (c.server) await refresh(); setInterval(() => { if (c.me && !document.hidden) refresh() }, 45000); addEventListener('focus', () => { if (c.server) refresh() }); addEventListener('online', refresh)
}
export const act = async <X>(f: () => Promise<X>, done?: string): Promise<X | undefined> => { try { const r = await f(); if (done) S.toast(done); return r } catch (e) { S.toast((e as Error).message) } }

// ---------- audio: nome del file = impronta del contenuto ----------
const isSha = (f: string) => /^s_[0-9a-f]{64}$/.test(f)
export const mapFiles = (p: Project, m: Map<string, string>): Project => { if (!m.size) return p; const w = (v: any): any => Array.isArray(v) ? v.map(w) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'file' && typeof x === 'string' ? m.get(x) ?? x : w(x)])) : v; return { ...p, tracks: w(p.tracks) } }
const hashed = new Map<string, string>()
async function rename(p: Project): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  for (const f of filesOf(p)) if (!isSha(f)) { let n = hashed.get(f); if (!n) { const r = await db.files.get(f); if (!r) throw new Error('Un file audio del progetto manca su questo dispositivo: rimuovi la clip vuota e riprova'); n = 's_' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join(''); await db.files.put({ ...r, id: n }); const b = buffers.get(f); if (b) buffers.set(n, b); hashed.set(f, n) } m.set(f, n) }
  return m
}
const sentFiles = new Set<string>()
async function upload(id: string, p: Project, say?: (s: string) => void) {
  const l = [...filesOf(p)].map(f => f.slice(2)).filter(f => !sentFiles.has(id + f)); if (!l.length) return
  const { missing } = await api<{ missing: string[] }>('POST', `/projects/${id}/missing`, { files: l }); let i = 0
  for (const h of missing) { say?.(`Carico l'audio ${++i} di ${missing.length}…`); const r = await db.files.get('s_' + h); if (!r) throw new Error('Un file audio manca su questo dispositivo'); await api('PUT', `/projects/${id}/files/${h}`, undefined, { blob: r.blob, name: r.name }) }
  l.forEach(h => sentFiles.add(id + h))
}
remote.get = async id => {
  const p = S.getP().cloud?.id; if (!isSha(id)) return
  for (const x of new Set([p, preview].filter(Boolean))) { const r = await fetch(`api/projects/${x}/files/${id.slice(2)}`).catch(() => null); if (r?.ok) { const f = { id, name: decodeURIComponent(r.headers.get('X-Name') || 'audio'), blob: await r.blob() }; await db.files.put(f); return f } }
}
let preview = ''
const wire = (p: Project): Project => ({ ...p, cloud: undefined, tracks: p.tracks.map(t => ({ ...t, monitor: undefined })) })
/** Porta gli audio della versione corrente nell'account e restituisce il documento pronto da inviare. */
async function ready(id: string, say?: (s: string) => void) { const m = await rename(S.getP()); if (m.size) S.mapAll(p => mapFiles(p, m)); const d = S.getP(); await upload(id, d, say); return d }
const doc = async (id: string, n: number) => n ? sanitize((await api<{ doc: Project }>('GET', `/projects/${id}/revisions/${n}`)).doc) : newProject('')

// ---------- revisioni ----------
const guard = (f: () => Promise<unknown>) => S.busy('Salvataggio nell\'account…', f)
export const publish = (band?: string) => guard(async () => { const p = S.getP(), { id } = await api<{ id: string }>('POST', '/projects', { name: p.name || 'Progetto', band }); try { const d = await ready(id, s => S.set({ busy: s })); const { n } = await api<{ n: number }>('POST', `/projects/${id}/revisions`, { doc: wire(d), note: 'Prima revisione', parent: 0, client }); if (S.getP().id !== p.id) return; S.setCloud({ id, rev: n, role: 'owner', dirty: S.getP() !== d, user: c.me!.user.id }) } catch (e) { await api('DELETE', '/projects/' + id).then(() => api('DELETE', '/projects/' + id)).catch(() => {}); throw e } await S.saveNow(); await refresh(); S.set({ side: 'collab' }); S.toast('Il progetto è nel tuo account') })
export const saveRevision = (note: string) => guard(async () => {
  for (let i = 0; i < 4; i++) {
    const cl = S.getP().cloud!, d = await ready(cl.id, s => S.set({ busy: s }))
    try { const { n } = await api<{ n: number }>('POST', `/projects/${cl.id}/revisions`, { doc: wire(d), note, parent: S.getP().cloud!.rev, client }); const now = S.getP(); if (now.cloud?.id !== cl.id) return; S.setCloud({ ...now.cloud, rev: n, dirty: diff(wire(d), wire(now)) !== null }); set({ head: Math.max(c.head, n) }); await loadInfo(); S.toast(`Revisione ${n} salvata`); return } catch (e) { if ((e as ApiError).status !== 409) throw e; await pull() }
  } throw new Error('Il progetto sta cambiando troppo in fretta: riprova fra un momento')
})
/** Porta qui l'ultima revisione, fondendo le modifiche locali non ancora salvate. */
export async function pull() {
  const cl = S.getP().cloud; if (!cl) return; const i = await api<Info>('GET', '/projects/' + cl.id); if (i.head <= cl.rev) return
  const [base, head] = await Promise.all([doc(cl.id, cl.rev), doc(cl.id, i.head)]), p = S.getP(); if (p.cloud?.id !== cl.id) return
  const r = p.cloud.dirty ? merge3(wire(base), wire(p), head) : { doc: head, kept: [] }, o = diff(wire(p), wire(r.doc)); if (o) S.mapAll(x => apply(x, o)); S.setCloud({ ...S.getP().cloud!, rev: i.head, dirty: diff(head, wire(S.getP())) !== null }); set({ head: i.head })
  S.toast(r.kept.length ? `Aggiornato alla revisione ${i.head}. Modificate da entrambi, ho tenuto le due versioni: ${r.kept.join(', ')}` : `Aggiornato alla revisione ${i.head}`)
}
export const openCloud = (id: string) => S.busy('Apertura…', async () => {
  const me = c.me!.user.id, local = (await db.projects.all()).find(p => p.cloud?.id === id && p.cloud.user === me), i = await api<Info>('GET', '/projects/' + id)
  if (local) { await S.openProject({ ...local, cloud: { ...local.cloud!, role: i.role } }); await pull(); return }
  const d = await doc(id, i.head), p: Project = { ...newProject(i.name), ...d, id: uid(), created: Date.now(), updated: Date.now(), cloud: { id, rev: i.head, role: i.role, dirty: false, user: me } }; await db.projects.put(p); await S.openProject(p)
})
export const restore = (n: number) => S.busy('Ripristino…', async () => { const cl = S.getP().cloud!, d = await doc(cl.id, n), o = diff(wire(S.getP()), wire(d)); if (!o) { S.toast('Il progetto è già uguale a questa revisione'); return } S.edit(p => { const x = apply(p, o); Object.assign(p, x) }); S.toast(`Revisione ${n} ripristinata. Salva per condividerla, o annulla per tornare indietro`) })
export const fork = (id: string, rev?: number) => S.busy('Creo la copia…', async () => { const r = await api<{ id: string }>('POST', `/projects/${id}/fork`, { rev }); await refresh(); return r.id }).then(i => { if (i) return openCloud(i) })
export const listen = (n: number) => S.busy('Preparo l\'ascolto…', async () => { const { render } = await import('./audio/engine'), id = S.getP().cloud!.id; preview = id; const b = await render(await doc(id, n)); engine.stop(); await engine.preview((x, out) => { const s = x.createBufferSource(); s.buffer = b; s.connect(out); s.start() }) })
export async function loadInfo() { const id = S.getP().cloud?.id; if (!id || !c.me) return; try { const i = await api<Info>('GET', '/projects/' + id); if (S.getP().cloud?.id !== id) return; set({ info: i, head: i.head, roomLive: i.live }); if (S.getP().cloud!.role !== i.role) S.setCloud({ ...S.getP().cloud!, role: i.role }) } catch (e) { if ((e as ApiError).status === 404) set({ info: null }) } }

// ---------- stanza: presenze e sessione live ----------
let es: EventSource | undefined, room = '', want = false, shadow: Project | null = null, sent: Project | null = null, sending = false, opN = 0
const flying = new Map<string, number>(), clearLive = () => { shadow = sent = null; flying.clear() }
function connect(id: string) {
  disconnect(); room = id; es = new EventSource(`api/projects/${id}/events/${client}`)
  const on = (t: string, f: (d: any) => void) => es!.addEventListener(t, e => { if (room === id) f(JSON.parse((e as MessageEvent).data)) })
  on('hello', d => { set({ online: true, head: d.head }); loadInfo(); if (want) enter() }); on('presence', d => set({ peers: d.people.filter((x: Peer) => x.client !== client), roomLive: d.live })); on('info', () => loadInfo())
  on('rev', d => { set({ head: d.head }); const cl = S.getP().cloud; if (cl && c.live) S.setCloud({ ...cl, rev: Math.max(cl.rev, d.head), dirty: cl.dirty && d.client !== client }); loadInfo(); if (d.by && d.client !== client) S.toast(`${d.by} ha salvato la revisione ${d.head}`) })
  on('state', d => { const their = sanitize(d.doc), mine = wire(S.getP()), r = shadow ? merge3(shadow, mine, their) : { doc: their, kept: [] as string[] }, o = diff(mine, wire(r.doc)); if (o) S.mapAll(p => apply(p, o)); flying.clear(); shadow = their; sent = their; set({ live: true }); if (r.kept.length) S.toast(`Modificate da entrambi, ho tenuto le due versioni: ${r.kept.join(', ')}`); push() })
  on('op', d => {
    if (!shadow || !sent) return; const o: Op = { set: d.set, tracks: d.tracks?.map(cleanTrack), del: d.del, order: d.order }; shadow = apply(shadow, o)
    if (d.client === client) { for (const k of keysOf(o)) { const n = (flying.get(k) ?? 1) - 1; n > 0 ? flying.set(k, n) : flying.delete(k) } return }
    const x = without(o, k => flying.has(k)); sent = apply(sent, x); S.mapAll(p => apply(p, x))
  })
  on('gone', () => { want = false; disconnect(); set({ info: null, live: false }); S.toast('Non hai più accesso a questo progetto. Resta la copia su questo dispositivo') })
  es.onerror = () => { set({ online: false, peers: [] }); if (es?.readyState === EventSource.CLOSED) { es = undefined; setTimeout(() => { if (room === id && !es && c.me) connectKeep(id) }, 3000) } }
}
function disconnect() { es?.close(); es = undefined; room = ''; clearLive(); set({ peers: [], live: false, roomLive: false, online: false }) }
async function enter() {
  const id = room, cl = S.getP().cloud; if (!cl || cl.id !== id) return
  try { if (!c.roomLive && cl.rev < c.head) await pull(); shadow ??= wire(await doc(id, S.getP().cloud!.rev)); const d = cl.role === 'viewer' ? null : await ready(id, s => S.set({ busy: s })); S.set({ busy: '' }); await api('POST', `/projects/${id}/live/${client}`, { on: true, doc: d && wire(d) }) } catch (e) { S.set({ busy: '' }); want = false; clearLive(); S.toast((e as Error).message) }
}
export async function goLive(on: boolean) { want = on; if (on) return enter(); await push(); clearLive(); set({ live: false }); await act(() => api('POST', `/projects/${room}/live/${client}`, { on: false })) }
let pushT = 0
function push(): Promise<void> | void {
  clearTimeout(pushT); if (sending || !sent || !shadow || S.getP().cloud?.role === 'viewer') return
  const o = diff(sent, wire(S.getP())); if (!o) return; sending = true; const id = room
  return (async () => {
    try { const d = wire(await ready(id)); if (!sent) return; const x = diff(sent, d); if (!x) return; keysOf(x).forEach(k => flying.set(k, (flying.get(k) ?? 0) + 1)); sent = d; await api('POST', `/projects/${id}/op/${client}`, { ...x, id: ++opN }) }
    catch (e) { if (want && room === id) { S.toast('Sessione live interrotta, mi ricollego: ' + (e as Error).message); setTimeout(() => { if (room === id && want) connectKeep(id) }, 1500) } } finally { sending = false; if (want && sent && c.online) pushT = window.setTimeout(push, 120) }
  })()
}
function connectKeep(id: string) { const s = shadow; connect(id); shadow = s }
let seen = '', lastP = ''
S.subscribe(() => { const u = S.getUI(), id = u.view === 'studio' && c.me && c.server && S.getP().cloud?.user === c.me.user.id ? S.getP().cloud!.id : ''; if (id !== seen) { seen = id; want = false; set({ info: null }); if (id) connect(id); else { disconnect(); if (c.me) refresh() } } else if (c.live && sent && !sending) { clearTimeout(pushT); pushT = window.setTimeout(push, 120) } })
subs.add(() => { const cl = S.getP().cloud, id = S.getUI().view === 'studio' && c.me && c.server && cl?.user === c.me.user.id ? cl!.id : ''; if (id !== seen) queueMicrotask(() => S.set({})) })
setInterval(() => { if (!room || !c.online || !c.peers.length) return; const b = { beat: Math.round(engine.now() * 10) / 10, track: S.getUI().track ?? '' }, k = JSON.stringify(b); if (k !== lastP) { lastP = k; api('POST', `/projects/${room}/presence/${client}`, b).catch(() => {}) } }, 700)

// ---------- account ----------
export async function logout(wipe: boolean) { const me = c.me?.user.id; await api('POST', '/auth/logout'); set({ me: null, info: null }); if (wipe) for (const p of await db.projects.all()) if (p.cloud?.user === me) await removeProject(p); dispatchEvent(new Event('fb-projects')) }
export const unsaved = async () => (await db.projects.all()).filter(p => p.cloud?.user === c.me?.user.id && p.cloud?.dirty).map(p => p.name)
export const linkFor = (t: string) => `${location.href.split('#')[0]}#invito=${t}`
