// FreeBand server: accounts, shared projects, revisions, live sessions. No external dependencies.
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { auth } from './auth.mjs'
process.umask(0o077) // the data folder is readable only by this user
const E = process.env, PORT = +(E.PORT || 8787), DATA = resolve(E.DATA_DIR || 'data'), DIST = resolve(E.DIST_DIR || new URL('../dist', import.meta.url).pathname)
const MAX_FILE = +(E.MAX_FILE_MB || 300) * 1048576, QUOTA = +(E.QUOTA_MB || 5000) * 1048576, MAX_JSON = 12 * 1048576, MAX_LIVE = 50, DAY = 864e5, KEEP = 30 * DAY
mkdirSync(join(DATA, 'files'), { recursive: true }); mkdirSync(join(DATA, 'tmp'), { recursive: true })
const db = new DatabaseSync(join(DATA, 'freeband.db'))
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL, name TEXT NOT NULL, pass TEXT NOT NULL, recovery TEXT NOT NULL, created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, expires INTEGER);
CREATE TABLE IF NOT EXISTS bands(id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER);
CREATE TABLE IF NOT EXISTS band_members(band TEXT REFERENCES bands ON DELETE CASCADE, user TEXT REFERENCES users ON DELETE CASCADE, role TEXT NOT NULL, PRIMARY KEY(band,user));
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, band TEXT REFERENCES bands ON DELETE SET NULL, head INTEGER DEFAULT 0, token TEXT, token_role TEXT, forked TEXT, created INTEGER, updated INTEGER, deleted INTEGER);
CREATE TABLE IF NOT EXISTS members(project TEXT REFERENCES projects ON DELETE CASCADE, user TEXT REFERENCES users ON DELETE CASCADE, role TEXT NOT NULL, PRIMARY KEY(project,user));
CREATE TABLE IF NOT EXISTS revisions(project TEXT REFERENCES projects ON DELETE CASCADE, n INTEGER, parent INTEGER, user TEXT, note TEXT, summary TEXT, doc TEXT, at INTEGER, PRIMARY KEY(project,n));
CREATE TABLE IF NOT EXISTS files(project TEXT REFERENCES projects ON DELETE CASCADE, sha TEXT, size INTEGER, name TEXT, PRIMARY KEY(project,sha));
CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, project TEXT REFERENCES projects ON DELETE CASCADE, user TEXT, text TEXT, beat REAL, rev INTEGER, at INTEGER);
CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY, project TEXT REFERENCES projects ON DELETE CASCADE, band TEXT REFERENCES bands ON DELETE CASCADE, user TEXT REFERENCES users ON DELETE CASCADE, token TEXT UNIQUE, email TEXT, role TEXT, sender TEXT, message TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, user TEXT REFERENCES users ON DELETE CASCADE, project TEXT REFERENCES projects ON DELETE CASCADE, text TEXT, at INTEGER, seen INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS i1 ON members(user); CREATE INDEX IF NOT EXISTS i2 ON comments(project,at); CREATE INDEX IF NOT EXISTS i3 ON notes(user,at); CREATE INDEX IF NOT EXISTS i4 ON files(sha);`)
const st = new Map(), q = s => { let x = st.get(s); if (!x) st.set(s, (x = db.prepare(s))); return x }
const get = (s, ...a) => q(s).get(...a), all = (s, ...a) => q(s).all(...a), run = (s, ...a) => q(s).run(...a)
const tx = f => { db.exec('BEGIN IMMEDIATE'); try { const r = f(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e } }
const id = (n = 12) => randomBytes(n).toString('base64url'), sha = s => createHash('sha256').update(s).digest('hex'), now = () => Date.now()
class Err extends Error { constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra } }
const need = (c, code, msg, x) => { if (!c) throw new Err(code, msg, x) }
const str = (v, max, name, min = 1) => { need(typeof v === 'string' && v.trim().length >= min && v.length <= max, 400, `${name}: invalid text`); return v.trim() }

// ---------- limits ----------
const hits = new Map()
function limit(key, max, ms) { const t = now(), h = (hits.get(key) || []).filter(x => t - x < ms); need(h.length < max, 429, 'Too many attempts. Try again in a few minutes'); h.push(t); hits.set(key, h) }
const ipOf = r => (E.TRUST_PROXY && String(r.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || r.socket.remoteAddress
const secure = r => !!E.TRUST_PROXY && r.headers['x-forwarded-proto'] === 'https'

// ---------- permissions ----------
const RANK = { viewer: 1, editor: 2, owner: 3 }
const roleOf = (p, u) => { const a = get('SELECT role FROM members WHERE project=? AND user=?', p, u)?.role, b = get('SELECT m.role FROM projects p JOIN band_members m ON m.band=p.band WHERE p.id=? AND m.user=?', p, u)?.role, bb = b && (b === 'owner' ? 'editor' : b); return (RANK[a] || 0) >= (RANK[bb] || 0) ? a : bb }
function access(p, u, min = 'viewer', deleted = false) { const x = get('SELECT * FROM projects WHERE id=?', p), r = x && roleOf(p, u.id); need(r && (deleted || !x.deleted), 404, 'Project not found'); need(RANK[r] >= RANK[min], 403, 'You don\'t have permission to do that'); return { ...x, role: r } }
const people = p => all(`SELECT u.id,u.username,u.name,m.role,0 band FROM members m JOIN users u ON u.id=m.user WHERE m.project=? UNION ALL SELECT u.id,u.username,u.name,m.role,1 FROM projects p JOIN band_members m ON m.band=p.band JOIN users u ON u.id=m.user WHERE p.id=? AND u.id NOT IN (SELECT user FROM members WHERE project=?)`, p, p, p).map(m => m.band && m.role === 'owner' ? { ...m, role: 'editor' } : m)
const role = r => { need(r === 'viewer' || r === 'editor', 400, 'Invalid role'); return r }
const notify = (p, text, but, only) => { for (const m of only ? [{ id: only }] : people(p)) if (m.id !== but) run('INSERT INTO notes(id,user,project,text,at) VALUES(?,?,?,?,?)', id(), m.id, p, text, now()) }

// ---------- documents and revisions ----------
const META = ['name', 'bpm', 'sig', 'key', 'scale', 'master', 'aux', 'lyrics']
function checkDoc(d, p) {
  need(d && typeof d === 'object' && Array.isArray(d.tracks) && d.tracks.length <= 500 && typeof d.bpm === 'number', 400, 'Invalid project')
  for (const t of d.tracks) need(t && typeof t.id === 'string' && Array.isArray(t.clips) && Array.isArray(t.fx), 400, 'Invalid track')
  checkFiles(d.tracks, p); return { ...Object.fromEntries(META.map(k => [k, d[k]])), loop: { on: false, a: 0, b: 16 }, tracks: d.tracks }
}
function refs(v, s = new Set()) { if (Array.isArray(v)) v.forEach(x => refs(x, s)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) k === 'file' && typeof x === 'string' ? s.add(x) : refs(x, s); return s }
function checkFiles(v, p) { const miss = [...refs(v)].filter(f => !/^s_[0-9a-f]{64}$/.test(f) || !get('SELECT 1 FROM files WHERE project=? AND sha=?', p, f.slice(2))); need(!miss.length, 422, 'Some audio files are missing', { missing: miss }) }
function summary(a, b) {
  const J = JSON.stringify, A = new Map((a?.tracks ?? []).map(t => [t.id, t])), o = { added: [], changed: [], removed: [], meta: [] }
  for (const t of b.tracks) { const x = A.get(t.id); if (!x) o.added.push(t.name); else if (J(x) !== J(t)) o.changed.push(t.name); A.delete(t.id) }
  o.removed = [...A.values()].map(t => t.name); if (a) o.meta = META.filter(k => J(a[k]) !== J(b[k])); return o
}
const same = (a, b) => META.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k])) && JSON.stringify(a.tracks) === JSON.stringify(b.tracks)
function addRev(p, u, doc, note, parent) {
  return tx(() => { const h = get('SELECT head FROM projects WHERE id=?', p).head; need(parent === h, 409, 'Someone saved a newer revision', { head: h }); const old = h ? JSON.parse(get('SELECT doc FROM revisions WHERE project=? AND n=?', p, h).doc) : null, n = h + 1; run('INSERT INTO revisions VALUES(?,?,?,?,?,?,?,?)', p, n, h || null, u, note, JSON.stringify(summary(old, doc)), JSON.stringify(doc), now()); run('UPDATE projects SET head=?,name=?,updated=? WHERE id=?', n, String(doc.name || 'Untitled').slice(0, 200), now(), p); return n })
}
const revs = p => all('SELECT r.n,r.parent,r.note,r.summary,r.at,u.name author,u.id user FROM revisions r LEFT JOIN users u ON u.id=r.user WHERE r.project=? ORDER BY r.n DESC LIMIT 500', p).map(r => ({ ...r, summary: JSON.parse(r.summary) }))
const comments = p => all('SELECT c.id,c.text,c.beat,c.rev,c.at,c.user,u.name author FROM comments c LEFT JOIN users u ON u.id=c.user WHERE c.project=? ORDER BY c.at DESC LIMIT 500', p).reverse()

// ---------- live sessions ----------
/** project -> { conns: Map(client -> {res,user,live,beat,track}), doc, last } */
const rooms = new Map()
const send = (c, type, data) => c.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
const cast = (p, type, data) => rooms.get(p)?.conns.forEach(c => send(c, type, data))
const who = r => [...r.conns].map(([client, c]) => ({ client, user: c.user.id, name: c.user.name, live: c.live, beat: c.beat, track: c.track }))
const presence = p => { const r = rooms.get(p); if (r) cast(p, 'presence', { people: who(r), live: !!r.doc }) }
function endLive(p, r) {
  if (!r.doc || [...r.conns.values()].some(c => c.live)) return
  const { doc, last } = r; r.doc = null
  try { const h = get('SELECT head FROM projects WHERE id=? AND deleted IS NULL', p)?.head; if (!h || same(JSON.parse(get('SELECT doc FROM revisions WHERE project=? AND n=?', p, h).doc), doc)) return; const n = addRev(p, last, doc, 'Live session', h); cast(p, 'rev', { head: n }) } catch (e) { console.error('Couldn\'t save the live session', e) }
}
function leave(p, client, res) { const r = rooms.get(p), c = r?.conns.get(client); if (!c || (res && c.res !== res)) return; r.conns.delete(client); c.res.end(); endLive(p, r); if (!r.conns.size) rooms.delete(p); else presence(p) }
const kick = (p, u) => { for (const [k, c] of [...(rooms.get(p)?.conns ?? [])]) if ((!u || c.user.id === u) && !(u && roleOf(p, u))) { send(c, 'gone', {}); leave(p, k) } }
const kickBand = (b, u) => { for (const x of all('SELECT id FROM projects WHERE band=?', b)) kick(x.id, u) }
function applyOp(d, o) { const m = new Map(d.tracks.map(t => [t.id, t])); for (const t of o.tracks ?? []) m.set(t.id, t); for (const i of o.del ?? []) m.delete(i); let l = [...m.values()]; if (o.order) { const ix = new Map(o.order.map((x, i) => [x, i])); l = l.sort((a, b) => (ix.get(a.id) ?? 1e9) - (ix.get(b.id) ?? 1e9)) } return { ...d, ...Object.fromEntries(META.filter(k => o.set && k in o.set).map(k => [k, o.set[k]])), tracks: l } }
setInterval(() => rooms.forEach(r => r.conns.forEach(c => c.res.write(': ok\n\n'))), 25000).unref()

// ---------- requests ----------
async function body(req) { let n = 0; const b = []; for await (const c of req) { n += c.length; need(n <= MAX_JSON, 413, 'Request too large'); b.push(c) } if (!n) return {}; try { const j = JSON.parse(Buffer.concat(b).toString()); need(j && typeof j === 'object', 400, 'Invalid JSON'); return j } catch { throw new Err(400, 'Invalid JSON') } }
const R = [], on = (m, p, f, open) => R.push({ m, r: new RegExp('^/api' + p.replace(/:(\w+)/g, '(?<$1>[\\w-]+)') + '$'), f, open })
on('GET', '/health', () => ({ freeband: 1 }), true)
const { userOf, clean } = auth({ db, get, all, run, tx, on, need, str, limit, hits, id, sha, now, ipOf, secure, E, DATA,
  onRevoke: sid => { for (const [p, r] of [...rooms]) for (const [k, c] of [...r.conns]) if (c.user.sid === sid) { c.res.write('event: bye\ndata: {}\n\n'); leave(p, k) } },
  onDelete: u => { const own = all("SELECT project FROM members WHERE user=? AND role='owner'", u.id); tx(() => { for (const o of own) run('DELETE FROM projects WHERE id=?', o.project); for (const x of all("SELECT band FROM band_members WHERE user=? AND role='owner'", u.id)) run('DELETE FROM bands WHERE id=?', x.band); run('DELETE FROM users WHERE id=?', u.id) }); own.forEach(o => kick(o.project)); rooms.forEach((_, p) => kick(p, u.id)); sweep() } })
on('GET', '/me', ({ u }) => ({
  user: { id: u.id, username: u.username, name: u.name }, bands: all('SELECT b.id,b.name,m.role FROM bands b JOIN band_members m ON m.band=b.id WHERE m.user=? ORDER BY b.name', u.id).map(b => ({ ...b, members: all('SELECT u.id,u.username,u.name,m.role FROM band_members m JOIN users u ON u.id=m.user WHERE m.band=?', b.id) })),
  invites: all('SELECT i.id,i.role,i.message,i.at,p.name project,b.name band,u.name sender FROM invites i LEFT JOIN projects p ON p.id=i.project LEFT JOIN bands b ON b.id=i.band LEFT JOIN users u ON u.id=i.sender WHERE i.user=? AND (p.id IS NULL OR p.deleted IS NULL) ORDER BY i.at DESC', u.id),
  notes: all('SELECT id,project,text,at,seen FROM notes WHERE user=? ORDER BY at DESC LIMIT 40', u.id),
  projects: all(`SELECT DISTINCT p.id,p.name,p.head,p.updated,p.deleted,p.band,b.name bandName FROM projects p LEFT JOIN bands b ON b.id=p.band LEFT JOIN members m ON m.project=p.id AND m.user=?1 LEFT JOIN band_members bm ON bm.band=p.band AND bm.user=?1 WHERE m.user IS NOT NULL OR bm.user IS NOT NULL ORDER BY p.updated DESC`, u.id).map(p => ({ ...p, role: roleOf(p.id, u.id), people: people(p.id).map(m => m.name), live: !!rooms.get(p.id)?.doc })).filter(p => !p.deleted || p.role === 'owner')
}))
on('PATCH', '/me', ({ u, b }) => { run('UPDATE users SET name=? WHERE id=?', str(b.name, 60, 'Name'), u.id); return {} })
on('POST', '/me/seen', ({ u }) => { run('UPDATE notes SET seen=1 WHERE user=?', u.id); return {} })

on('POST', '/projects', ({ u, b }) => { const p = id(); if (b.band) need(['owner', 'editor'].includes(get('SELECT role FROM band_members WHERE band=? AND user=?', String(b.band), u.id)?.role), 403, 'You can\'t create projects in this band'); tx(() => { run('INSERT INTO projects(id,name,band,created,updated) VALUES(?,?,?,?,?)', p, str(b.name, 200, 'Name'), b.band ? String(b.band) : null, now(), now()); run("INSERT INTO members VALUES(?,?,'owner')", p, u.id) }); return { id: p } })
on('GET', '/projects/:p', ({ u, a }) => { const p = access(a.p, u), own = p.role === 'owner'; return { id: p.id, name: p.name, head: p.head, role: p.role, band: p.band, forked: p.forked, link: own && p.token ? { token: p.token, role: p.token_role } : null, people: people(p.id), invites: own ? all('SELECT i.id,i.role,i.email,i.token,u.username FROM invites i LEFT JOIN users u ON u.id=i.user WHERE i.project=?', p.id) : [], revisions: revs(p.id), comments: comments(p.id), live: !!rooms.get(p.id)?.doc } })
on('PATCH', '/projects/:p', ({ u, a, b }) => { access(a.p, u, 'owner'); if (b.band !== undefined) { if (b.band) need(get('SELECT 1 FROM band_members WHERE band=? AND user=?', String(b.band), u.id), 403, 'You\'re not in this band'); run('UPDATE projects SET band=? WHERE id=?', b.band ? String(b.band) : null, a.p); for (const c of [...(rooms.get(a.p)?.conns.values() ?? [])]) kick(a.p, c.user.id); cast(a.p, 'info', {}) } return {} })
on('DELETE', '/projects/:p', ({ u, a }) => { const p = access(a.p, u, 'owner', true); if (p.deleted) { run('DELETE FROM projects WHERE id=?', p.id); sweep() } else { run('UPDATE projects SET deleted=? WHERE id=?', now(), p.id); kick(p.id) } return {} })
on('POST', '/projects/:p/undelete', ({ u, a }) => { access(a.p, u, 'owner', true); run('UPDATE projects SET deleted=NULL WHERE id=?', a.p); return {} })
on('POST', '/projects/:p/fork', ({ u, a, b }) => { const p = access(a.p, u), r = get('SELECT doc FROM revisions WHERE project=? AND n=?', p.id, +b.rev || p.head); need(r, 404, 'Revision not found'); const n = id(), doc = JSON.parse(r.doc); doc.name = `${p.name} (fork)`.slice(0, 200); room(u.id, get('SELECT COALESCE(SUM(size),0) s FROM files WHERE project=?', p.id).s); tx(() => { run('INSERT INTO projects(id,name,forked,created,updated) VALUES(?,?,?,?,?)', n, doc.name, p.name, now(), now()); run("INSERT INTO members VALUES(?,?,'owner')", n, u.id); run('INSERT INTO files SELECT ?,sha,size,name FROM files WHERE project=?', n, p.id) }); addRev(n, u.id, doc, `Forked from "${p.name}", revision ${+b.rev || p.head}`, 0); return { id: n } })
on('GET', '/projects/:p/revisions/:n', ({ u, a }) => { access(a.p, u); const r = get('SELECT doc FROM revisions WHERE project=? AND n=?', a.p, +a.n); need(r, 404, 'Revision not found'); return { doc: JSON.parse(r.doc) } })
on('POST', '/projects/:p/revisions', ({ u, a, b }) => { const p = access(a.p, u, 'editor'), r = rooms.get(p.id), doc = checkDoc(b.doc, p.id), note = String(b.note ?? '').slice(0, 500), n = addRev(p.id, u.id, doc, note, +b.parent || 0); if (n > 1) notify(p.id, `${u.name} saved revision ${n} of "${doc.name}"`, u.id); if (r) cast(p.id, 'rev', { head: n, by: u.name, client: b.client }); return { n } })

// audio files, content-addressed and visible only to people with access to the project
const path = h => join(DATA, 'files', h.slice(0, 2), h), used = u => get("SELECT COALESCE(SUM(f.size),0) s FROM files f JOIN members m ON m.project=f.project WHERE m.user=? AND m.role='owner'", u).s, ownerOf = p => get("SELECT user FROM members WHERE project=? AND role='owner'", p)?.user
const room = (u, n) => need(used(u) + n <= QUOTA, 507, 'The account is out of storage')
on('POST', '/projects/:p/missing', ({ u, a, b }) => { access(a.p, u, 'editor'); need(Array.isArray(b.files), 400, 'Invalid list'); return { missing: b.files.filter(f => /^[0-9a-f]{64}$/.test(f) && !get('SELECT 1 FROM files WHERE project=? AND sha=?', a.p, f)) } })
on('PUT', '/projects/:p/files/:h', async ({ u, a, req }) => {
  access(a.p, u, 'editor'); need(/^[0-9a-f]{64}$/.test(a.h), 400, 'Invalid hash'); const len = +req.headers['content-length']; need(len > 0 && len <= MAX_FILE, 413, 'File too large'); const ow = ownerOf(a.p); room(ow, len)
  const tmp = join(DATA, 'tmp', id()), h = createHash('sha256'); let n = 0
  try { const w = createWriteStream(tmp); await new Promise((ok, no) => { req.on('data', c => { n += c.length; if (n > MAX_FILE) { no(new Err(413, 'File too large')); req.destroy(); return } h.update(c); if (!w.write(c)) { req.pause(); w.once('drain', () => req.resume()) } }); req.on('end', () => w.end(ok)); req.on('error', no); req.on('aborted', () => no(new Err(400, 'Upload interrupted'))); w.on('error', no) }); need(h.digest('hex') === a.h, 400, 'The file arrived damaged'); access(a.p, u, 'editor'); room(ow, n); mkdirSync(join(DATA, 'files', a.h.slice(0, 2)), { recursive: true }); renameSync(tmp, path(a.h)); let name = ''; try { name = decodeURIComponent(String(req.headers['x-name'] ?? '')).slice(0, 200) } catch { /* unreadable name */ } run('INSERT OR IGNORE INTO files VALUES(?,?,?,?)', a.p, a.h, n, name); return {} } finally { rmSync(tmp, { force: true }) }
})
on('GET', '/projects/:p/files/:h', ({ u, a, res }) => { access(a.p, u); const f = get('SELECT size,name FROM files WHERE project=? AND sha=?', a.p, a.h); need(f && existsSync(path(a.h)), 404, 'File not found'); res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': f.size, 'Content-Disposition': 'attachment', 'X-Name': encodeURIComponent(f.name || ''), 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }); createReadStream(path(a.h)).on('error', () => res.destroy()).pipe(res); return null })

// people, invites, links
function invite(kind, target, u, b) {
  const rl = role(b.role), msg = String(b.message ?? '').slice(0, 500), w = str(b.to, 200, 'Recipient'), i = id(); limit('inv' + u.id, 60, 36e5)
  if (w.includes('@') && !w.startsWith('@')) { const t = id(24); run(`INSERT INTO invites(id,${kind},token,email,role,sender,message,at) VALUES(?,?,?,?,?,?,?,?)`, i, target, t, w, rl, u.id, msg, now()); return { token: t } } // the email can't be verified: hand out a personal single-use link
  const x = get('SELECT id FROM users WHERE username=?', w.replace(/^@/, '')); need(x, 404, 'No user with that username'); need(x.id !== u.id, 400, 'You\'re already in'); need(!(kind === 'project' ? get('SELECT 1 FROM members WHERE project=? AND user=?', target, x.id) : get('SELECT 1 FROM band_members WHERE band=? AND user=?', target, x.id)), 409, 'Already a member')
  run(`DELETE FROM invites WHERE ${kind}=? AND user=?`, target, x.id); run(`INSERT INTO invites(id,${kind},user,role,sender,message,at) VALUES(?,?,?,?,?,?,?)`, i, target, x.id, rl, u.id, msg, now()); return {}
}
function join1(i, u) { tx(() => { if (i.project) run('INSERT INTO members VALUES(?,?,?) ON CONFLICT DO UPDATE SET role=excluded.role WHERE role=\'viewer\'', i.project, u.id, i.role); else run('INSERT OR IGNORE INTO band_members VALUES(?,?,?)', i.band, u.id, i.role); if (i.id) run('DELETE FROM invites WHERE id=?', i.id) }); if (i.project) { notify(i.project, `${u.name} joined the project`, u.id); cast(i.project, 'info', {}) } return { project: i.project ?? undefined } }
on('POST', '/projects/:p/invites', ({ u, a, b }) => { access(a.p, u, 'owner'); return invite('project', a.p, u, b) })
on('DELETE', '/projects/:p/invites/:i', ({ u, a }) => { access(a.p, u, 'owner'); run('DELETE FROM invites WHERE id=? AND project=?', a.i, a.p); return {} })
on('POST', '/invites/:i', ({ u, a, b }) => { const i = get('SELECT * FROM invites WHERE id=? AND user=?', a.i, u.id); need(i, 404, 'This invite is no longer valid'); if (!b.accept) { run('DELETE FROM invites WHERE id=?', i.id); return {} } return join1(i, u) })
on('POST', '/projects/:p/link', ({ u, a, b }) => { access(a.p, u, 'owner'); if (!b.role) run('UPDATE projects SET token=NULL WHERE id=?', a.p); else run('UPDATE projects SET token=COALESCE(token,?),token_role=? WHERE id=?', id(24), role(b.role), a.p); return {} })
const byToken = t => { const p = get('SELECT id project,name,token_role role FROM projects WHERE token=? AND deleted IS NULL', t); return p ?? get('SELECT i.*,COALESCE(p.name,b.name) name FROM invites i LEFT JOIN projects p ON p.id=i.project LEFT JOIN bands b ON b.id=i.band WHERE i.token=? AND i.at>? AND (p.id IS NULL OR p.deleted IS NULL)', t, now() - KEEP) }
on('GET', '/join/:t', ({ a }) => { const i = byToken(a.t); need(i, 404, 'This link is no longer valid'); return { name: i.name, role: i.role, band: !!i.band } }, true)
on('POST', '/join/:t', ({ u, a }) => { const i = byToken(a.t); need(i, 404, 'This link is no longer valid'); return join1(i, u) })
on('PATCH', '/projects/:p/members/:m', ({ u, a, b }) => { access(a.p, u, 'owner'); need(a.m !== u.id && get('SELECT 1 FROM members WHERE project=? AND user=?', a.p, a.m), 400, 'Invalid member'); if (b.role === 'owner') tx(() => { run("UPDATE members SET role='editor' WHERE project=? AND user=?", a.p, u.id); run("UPDATE members SET role='owner' WHERE project=? AND user=?", a.p, a.m) }); else run('UPDATE members SET role=? WHERE project=? AND user=?', role(b.role), a.p, a.m); cast(a.p, 'info', {}); return {} })
on('DELETE', '/projects/:p/members/:m', ({ u, a }) => { const p = access(a.p, u); need(a.m === u.id ? p.role !== 'owner' : p.role === 'owner', 403, a.m === u.id ? 'Transfer ownership before leaving' : 'You don\'t have permission to do that'); run('DELETE FROM members WHERE project=? AND user=?', a.p, a.m); kick(a.p, a.m); cast(a.p, 'info', {}); return {} })
on('POST', '/projects/:p/comments', ({ u, a, b }) => { const p = access(a.p, u), t = str(b.text, 2000, 'Comment'); limit('cm' + u.id, 40, 6e4); run('INSERT INTO comments VALUES(?,?,?,?,?,?,?)', id(), a.p, u.id, t, typeof b.beat === 'number' && b.beat >= 0 ? b.beat : null, p.head, now()); const here = new Set([...(rooms.get(a.p)?.conns.values() ?? [])].map(c => c.user.id)); for (const m of people(a.p)) if (!here.has(m.id)) notify(a.p, `${u.name} in "${p.name}": ${t.slice(0, 80)}`, u.id, m.id); cast(a.p, 'info', {}); return {} })
on('DELETE', '/projects/:p/comments/:c', ({ u, a }) => { const p = access(a.p, u), c = get('SELECT user FROM comments WHERE id=? AND project=?', a.c, a.p); need(c && (c.user === u.id || p.role === 'owner'), 403, 'You can only delete your own comments'); run('DELETE FROM comments WHERE id=?', a.c); cast(a.p, 'info', {}); return {} })
// bands: permanent groups that share projects
const band = (b, u, own) => { const m = get('SELECT role FROM band_members WHERE band=? AND user=?', b, u.id); need(m, 404, 'Band not found'); need(!own || m.role === 'owner', 403, 'Only the band owner can do that'); return m.role }
on('POST', '/bands', ({ u, b }) => { const i = id(); tx(() => { run('INSERT INTO bands VALUES(?,?,?)', i, str(b.name, 80, 'Name'), now()); run("INSERT INTO band_members VALUES(?,?,'owner')", i, u.id) }); return { id: i } })
on('POST', '/bands/:b/invites', ({ u, a, b }) => { band(a.b, u, true); return invite('band', a.b, u, b) })
on('DELETE', '/bands/:b/members/:m', ({ u, a }) => { const r = band(a.b, u, a.m !== u.id); need(!(a.m === u.id && r === 'owner'), 403, 'The band owner can only disband it'); run('DELETE FROM band_members WHERE band=? AND user=?', a.b, a.m); kickBand(a.b, a.m); return {} })
on('DELETE', '/bands/:b', ({ u, a }) => { band(a.b, u, true); const ps = all('SELECT id FROM projects WHERE band=?', a.b), ms = all('SELECT user FROM band_members WHERE band=?', a.b); run('DELETE FROM bands WHERE id=?', a.b); ps.forEach(p => ms.forEach(m => kick(p.id, m.user))); return {} })

// real-time events (Server-Sent Events)
on('GET', '/projects/:p/events/:c', ({ u, a, res, req }) => {
  const p = access(a.p, u); let r = rooms.get(p.id); if (!r) rooms.set(p.id, (r = { conns: new Map(), doc: null, seq: 0 })); const o = r.conns.get(a.c); need(!o || o.user.id === u.id, 409, 'Session already in use'); need(o || r.conns.size < MAX_LIVE, 409, 'The room is full (50 people max)')
  if (o) { r.conns.delete(a.c); o.res.end() } res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' }); r.conns.set(a.c, { res, user: u, live: false, beat: 0, track: '' }); send(r.conns.get(a.c), 'hello', { head: p.head }); if (o?.live) endLive(p.id, r); presence(p.id); req.on('close', () => leave(p.id, a.c, res)); return null
})
const conn = (a, u) => { const r = rooms.get(a.p), c = r?.conns.get(a.c); need(c && c.user.id === u.id, 409, 'Connection lost'); return { r, c } }
on('POST', '/projects/:p/live/:c', ({ u, a, b }) => { const p = access(a.p, u), { r, c } = conn(a, u); if (!b.on) { c.live = false; endLive(a.p, r); presence(a.p); return {} } if (!r.doc) { need(RANK[p.role] >= 2, 403, 'Only editors can start a live session'); r.doc = checkDoc(b.doc, a.p); r.last = u.id; notify(a.p, `${u.name} started a live session on "${p.name}"`, u.id) } c.live = true; presence(a.p); send(c, 'state', { doc: r.doc }); return {} })
on('POST', '/projects/:p/op/:c', ({ u, a, b }) => { access(a.p, u, 'editor'); const { r, c } = conn(a, u); need(r.doc && c.live, 409, 'The live session has ended'); const o = { set: b.set, tracks: b.tracks, del: b.del, order: b.order }; r.doc = checkDoc(applyOp(r.doc, o), a.p); r.last = u.id; for (const x of r.conns.values()) if (x.live) send(x, 'op', { ...o, client: a.c, id: b.id }); return {} })
on('POST', '/projects/:p/presence/:c', ({ u, a, b }) => { const { c } = conn(a, u); c.beat = +b.beat || 0; c.track = String(b.track ?? '').slice(0, 40); presence(a.p); return {} })

// ---------- cleanup and static files ----------
function sweep() { for (const d of all('SELECT id FROM projects WHERE deleted<?', now() - KEEP)) run('DELETE FROM projects WHERE id=?', d.id); clean(); run('DELETE FROM notes WHERE at<?', now() - 90 * DAY); run('DELETE FROM invites WHERE token IS NOT NULL AND at<?', now() - KEEP); import('node:fs').then(({ readdirSync }) => { for (const d of readdirSync(join(DATA, 'files'))) for (const f of readdirSync(join(DATA, 'files', d))) if (!get('SELECT 1 FROM files WHERE sha=?', f)) { const x = join(DATA, 'files', d, f); if (now() - statSync(x).mtimeMs > 36e5) rmSync(x, { force: true }) } }).catch(e => console.error(e)); for (const [k, h] of hits) if (now() - h.at(-1) > 36e5) hits.delete(k) }
sweep(); setInterval(sweep, 6 * 36e5).unref()
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
function serve(url, res) { let f = normalize(join(DIST, decodeURIComponent(url))); if (f !== DIST && !f.startsWith(DIST + sep)) f = DIST; if (!existsSync(f) || statSync(f).isDirectory()) f = join(DIST, 'index.html'); if (!existsSync(f)) { res.writeHead(404).end('Run first: npm run build'); return } res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream', 'Content-Security-Policy': CSP, 'Cache-Control': f.includes(sep + 'assets' + sep) ? 'public, max-age=31536000, immutable' : 'no-cache' }); createReadStream(f).pipe(res) }
const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', 'Permissions-Policy': 'microphone=(self), midi=(self), camera=(), geolocation=(), payment=()' }
const srv = createServer(async (req, res) => {
  const url = req.url.split('?')[0]
  try {
    for (const [k, v] of Object.entries(HEAD)) res.setHeader(k, v)
    if (secure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    else if (E.TRUST_PROXY && req.headers['x-forwarded-proto'] === 'http') { need(req.method === 'GET', 403, 'Use HTTPS'); const h = E.PUBLIC_URL ? new URL(E.PUBLIC_URL).host : req.headers.host; need(/^[\w.:-]+$/.test(h || ''), 400, 'Invalid address'); res.writeHead(308, { Location: `https://${h}/` }); return res.end() }
    if (!url.startsWith('/api/')) return serve(url, res)
    limit('all' + ipOf(req), 3000, 6e4)
    const hit = R.find(x => x.m === req.method && x.r.test(url)); need(hit, 404, 'Unknown address')
    need((req.method === 'GET' || req.headers['x-freeband'] === '1') && !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']), 403, 'Request not allowed') // another site can't send this header
    const u = userOf(req); need(hit.open || u, 401, 'Log in to continue')
    const out = await hit.f({ req, res, u, a: { ...hit.r.exec(url).groups }, b: ['GET', 'PUT'].includes(req.method) ? {} : await body(req) })
    if (out !== null) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(out)) }
  } catch (e) { const k = e instanceof Err; if (!k) console.error(req.method, url, e); if (res.headersSent) return res.destroy(); res.writeHead(k ? e.code : e instanceof URIError ? 400 : 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: k ? e.message : 'Server error', ...(k ? e.extra : {}) })) }
})
srv.headersTimeout = 15000; srv.requestTimeout = 15 * 6e4; srv.listen(PORT, E.HOST || '0.0.0.0', () => console.log(`FreeBand on http://localhost:${srv.address().port}`))
const bye = () => { for (const [p, r] of [...rooms]) for (const k of [...r.conns.keys()]) leave(p, k); db.close(); process.exit(0) }
process.on('SIGTERM', bye); process.on('SIGINT', bye)
