// Accounts: passwords, sessions, passkeys, two-step verification and the security log.
import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, randomBytes, scrypt, timingSafeEqual, verify } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
const DAY = 864e5, IDLE = 14 * DAY, MAX_AGE = 30 * DAY
const WORDS = ['password', 'passw0rd', 'qwertyuiop', 'qwerty', 'azerty', 'letmein', 'welcome', 'iloveyou', 'freeband', 'bandlab', 'admin', 'monkey', 'dragon', '1q2w3e4r', 'abc']
/** Common words, digits and symbols don't count: what's left has to be long enough. */
const weak = v => { let s = v.toLowerCase(); if (/^(.{1,6})\1+$/.test(s) || new Set(s).size < 5) return true; for (const w of WORDS) s = s.replaceAll(w, ''); return s !== v.toLowerCase() || /^[\d\W_]+$/.test(s) ? s.replace(/[\d\W_]/g, '').length < 5 : false }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const base32 = b => { let v = 0, n = 0, o = ''; for (const x of b) { v = (v << 8) | x; n += 8; while (n >= 5) { o += B32[(v >>> (n - 5)) & 31]; n -= 5 } v &= (1 << n) - 1 } return n ? o + B32[(v << (5 - n)) & 31] : o }
export const totp = (key, step) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step)); const h = createHmac('sha1', key).update(c).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0') }

export function auth({ db, get, all, run, tx, on, need, str, limit, hits, id, sha, now, ipOf, secure, onRevoke, onDelete, E, DATA }) {
  const add = (t, c, d) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`) }
  add('users', 'totp', 'TEXT'); add('users', 'totp_last', 'INTEGER DEFAULT 0'); add('sessions', 'created', 'INTEGER DEFAULT 0'); add('sessions', 'seen', 'INTEGER DEFAULT 0'); add('sessions', 'agent', "TEXT DEFAULT ''"); add('sessions', 'id', "TEXT DEFAULT ''")
  db.exec(`CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, key TEXT NOT NULL, count INTEGER, name TEXT, created INTEGER, used INTEGER);
  CREATE TABLE IF NOT EXISTS backup_codes(user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, hash TEXT NOT NULL, PRIMARY KEY(user,hash));
  CREATE TABLE IF NOT EXISTS events(user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, what TEXT, agent TEXT, at INTEGER); CREATE INDEX IF NOT EXISTS i5 ON events(user,at);`)

  // The key lives outside the database: a leaked database alone can't be used to guess passwords or read two-step secrets.
  const file = join(DATA, 'secret.key')
  if (!E.SECRET_KEY && !existsSync(file)) { if (get('SELECT 1 FROM users WHERE pass LIKE ?', 'v2:%')) throw new Error(`${file} is missing. Restore it from your backup, or accounts can't log in`); writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' }) }
  const secret = E.SECRET_KEY || readFileSync(file, 'utf8').trim(); if (secret.length < 32) throw new Error('SECRET_KEY must be at least 32 characters')
  const derive = n => createHmac('sha256', secret).update(n).digest(), PEPPER = derive('password'), BOX = derive('totp')
  const seal = b => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', BOX, iv); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]).toString('base64') }
  const unseal = s => { const b = Buffer.from(s, 'base64'), d = createDecipheriv('aes-256-gcm', BOX, b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]) }

  // ---------- passwords ----------
  const kdf = promisify(scrypt); let busy = 0; const queue = []
  const slow = async (p, s, o) => { if (busy >= 2) { need(queue.length < 50, 503, 'The server is busy. Try again in a moment'); await new Promise(r => queue.push(r)) } else busy++; try { return await kdf(p, s, 32, { ...o, maxmem: 2 ** 28 }) } finally { const n = queue.shift(); if (n) n(); else busy-- } }
  const V2 = { N: 65536, r: 8, p: 2 }, V1 = { N: 32768, r: 8, p: 1 }, pepper = p => createHmac('sha256', PEPPER).update(p.normalize('NFKC')).digest()
  const hashPw = async p => { const s = randomBytes(16); return `v2:${s.toString('hex')}:${(await slow(pepper(p), s, V2)).toString('hex')}` }
  const checkPw = async (p, h) => { const v2 = h.startsWith('v2:'), [s, k] = h.split(':').slice(v2 ? 1 : 0); return timingSafeEqual(await slow(v2 ? pepper(p) : p, Buffer.from(s, 'hex'), v2 ? V2 : V1), Buffer.from(k, 'hex')) }
  const FAKE = await_(hashPw(id()))
  async function goodPw(v, username) {
    need(typeof v === 'string' && v.length >= 12 && v.length <= 200, 400, 'Use a password of at least 12 characters'); need(!weak(v), 400, 'That password is too easy to guess'); need(!username || !v.toLowerCase().includes(username.toLowerCase()), 400, 'Your password can\'t contain your username')
    if (E.CHECK_BREACHES) { // only the first 5 characters of the hash leave the server
      const h = createHash('sha1').update(v).digest('hex').toUpperCase(), r = await fetch('https://api.pwnedpasswords.com/range/' + h.slice(0, 5), { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(3000) }).then(x => x.ok ? x.text() : '').catch(() => '')
      need(!r.split('\n').some(l => { const [t, n] = l.trim().split(':'); return t === h.slice(5) && +n > 0 }), 400, 'That password appeared in a known data breach. Choose another one')
    } return v
  }
  const code = () => randomBytes(16).toString('hex').match(/.{4}/g).join('-'), norm = c => String(c ?? '').toLowerCase().replace(/[^0-9a-f]/g, '')
  const newCode = () => { const c = code(); return [c, sha(norm(c))] }

  // ---------- sessions ----------
  const agentOf = req => { const a = String(req.headers['user-agent'] || ''), b = /Edg\//.test(a) ? 'Edge' : /OPR\//.test(a) ? 'Opera' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : 'Unknown browser', o = /Android/.test(a) ? 'Android' : /iPhone|iPad/.test(a) ? 'iOS' : /Windows/.test(a) ? 'Windows' : /Mac OS/.test(a) ? 'macOS' : /CrOS/.test(a) ? 'ChromeOS' : /Linux/.test(a) ? 'Linux' : ''; return o ? `${b} on ${o}` : b }
  const log = (u, what, req) => run('INSERT INTO events VALUES(?,?,?,?)', u, what, agentOf(req), now())
  const cookie = (req, v, age) => `${secure(req) ? '__Host-fb' : 'fb'}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure(req) ? '; Secure' : ''}`
  const tokenOf = req => (secure(req) ? /(?:^|;\s*)__Host-fb=([\w-]+)/ : /(?:^|;\s*)fb=([\w-]+)/).exec(req.headers.cookie || '')?.[1]
  function login(req, res, u, how) { const old = tokenOf(req), t = id(32); if (old) end('hash', sha(old), u); run('INSERT INTO sessions(hash,user,expires,created,seen,agent,id) VALUES(?,?,?,?,?,?,?)', sha(t), u, now() + MAX_AGE, now(), now(), agentOf(req), id()); if (how) log(u, how, req); res.setHeader('Set-Cookie', cookie(req, t, MAX_AGE / 1000)) }
  const end = (col, v, u) => { for (const s of all(`SELECT hash FROM sessions WHERE ${col}=? AND user=?`, v, u)) { run('DELETE FROM sessions WHERE hash=?', s.hash); onRevoke(s.hash) } }
  const endAll = (u, but) => { for (const s of all('SELECT hash FROM sessions WHERE user=? AND hash<>?', u, but ?? '')) end('hash', s.hash, u) }
  function userOf(req) {
    const t = tokenOf(req); if (!t) return; const h = sha(t), u = get('SELECT u.id,u.username,u.name,s.hash sid,s.seen FROM sessions s JOIN users u ON u.id=s.user WHERE s.hash=? AND s.expires>? AND s.seen>?', h, now(), now() - IDLE)
    if (u && now() - u.seen > 3e5) run('UPDATE sessions SET seen=? WHERE hash=?', now(), h); return u
  }

  // ---------- two-step verification ----------
  /** Accepts an app code (never twice) or a single-use backup code. */
  function second(u, c) {
    const s = String(c ?? '').replace(/\s/g, '')
    if (/^\d{6}$/.test(s)) { const k = unseal(u.totp), t = Math.floor(now() / 30000); for (const n of [t - 1, t, t + 1]) if (timingSafeEqual(Buffer.from(totp(k, n)), Buffer.from(s))) return run('UPDATE users SET totp_last=? WHERE id=? AND totp_last<?', n, u.id, n).changes === 1; return false }
    return !!norm(s) && run('DELETE FROM backup_codes WHERE user=? AND hash=?', u.id, sha(norm(s))).changes === 1
  }
  const full = u => get('SELECT * FROM users WHERE id=?', u)
  /** Sensitive changes ask again for the password, and for a code when two-step verification is on. */
  async function confirm(u, b) { limit('pw' + u.id, 10, 9e5); const f = full(u.id); need(await checkPw(String(b.current ?? '').slice(0, 200), f.pass), 403, 'Wrong password'); if (f.totp) { need(b.code, 403, 'Enter your two-step code', { code: true }); need(second(f, b.code), 403, 'That code isn\'t right or was already used', { code: true }) } return f }

  on('POST', '/auth/register', async ({ req, res, b }) => {
    limit('reg' + ipOf(req), +(E.REGISTER_LIMIT || 10), 36e5); need(E.REGISTRATION !== 'off', 403, 'Sign-ups are closed'); const un = str(b.username, 30, 'Username', 3); need(/^[a-z0-9_.-]+$/i.test(un), 400, 'Usernames can only use letters, numbers, dots and dashes'); const name = str(b.name || un, 60, 'Name'), h = await hashPw(await goodPw(b.password, un)); need(!get('SELECT 1 FROM users WHERE username=?', un), 409, 'That username is taken'); const u = id(), [c, ch] = newCode()
    run('INSERT INTO users(id,username,name,pass,recovery,created) VALUES(?,?,?,?,?,?)', u, un, name, h, ch, now()); login(req, res, u, 'Account created'); return { recovery: c }
  }, true)
  on('POST', '/auth/login', async ({ req, res, b }) => {
    const un = String(b.username ?? '').trim().slice(0, 60), k = 'lg' + ipOf(req) + un.toLowerCase(), g = 'ac' + un.toLowerCase(); limit('ip' + ipOf(req), 60, 9e5); limit(k, 10, 9e5); limit(g, 60, 36e5)
    const p = String(b.password ?? '').slice(0, 200), u = get('SELECT * FROM users WHERE username=?', un), ok = await checkPw(p, u?.pass ?? await FAKE); if (u && !ok) log(u.id, 'Failed login', req); need(u && ok, 401, 'Wrong username or password')
    if (u.totp) { if (!b.code) return { code: true }; const good = second(u, b.code); if (!good) log(u.id, 'Failed two-step code', req); need(good, 401, 'That code isn\'t right or was already used', { code: true }) }
    if (!u.pass.startsWith('v2:')) run('UPDATE users SET pass=? WHERE id=?', await hashPw(p), u.id); hits.delete(k); hits.delete(g); login(req, res, u.id, 'Logged in'); return {}
  }, true)
  on('POST', '/auth/recover', async ({ req, res, b }) => {
    limit('rc' + ipOf(req), 8, 9e5); const un = String(b.username ?? '').trim(); limit('ra' + un.toLowerCase(), 20, 36e5); const u = get('SELECT * FROM users WHERE username=? AND recovery=?', un, sha(norm(b.recovery))) ?? get('SELECT * FROM users WHERE username=? AND recovery=?', un, sha(String(b.recovery ?? '').trim().toLowerCase())); need(u, 401, 'Wrong username or code')
    const h = await hashPw(await goodPw(b.password, u.username)); if (u.totp) { need(b.code, 401, 'Enter your two-step code', { code: true }); need(second(u, b.code), 401, 'That code isn\'t right or was already used', { code: true }) }
    const [c, ch] = newCode(); need(run('UPDATE users SET pass=?,recovery=? WHERE id=? AND recovery=?', h, ch, u.id, u.recovery).changes, 401, 'Wrong username or code'); endAll(u.id); login(req, res, u.id, 'Password reset with the recovery code'); return { recovery: c }
  }, true)
  on('POST', '/auth/logout', ({ req, res }) => { const t = tokenOf(req), s = t && get('SELECT user FROM sessions WHERE hash=?', sha(t)); if (s) end('hash', sha(t), s.user); res.setHeader('Set-Cookie', cookie(req, '', 0)); return {} }, true)

  on('GET', '/me/security', ({ u }) => { const f = full(u.id); return {
    totp: !!f.totp, backup: get('SELECT COUNT(*) n FROM backup_codes WHERE user=?', u.id).n, passkeys: all('SELECT id,name,created,used FROM passkeys WHERE user=? ORDER BY created', u.id),
    sessions: all('SELECT id,agent,created,seen,hash FROM sessions WHERE user=? AND expires>? AND seen>? ORDER BY seen DESC', u.id, now(), now() - IDLE).map(({ hash, ...s }) => ({ ...s, here: hash === u.sid })), events: all('SELECT what,agent,at FROM events WHERE user=? ORDER BY at DESC, rowid DESC LIMIT 30', u.id)
  } })
  on('POST', '/me/password', async ({ u, b, req, res }) => { await confirm(u, b); const h = await hashPw(await goodPw(b.password, u.username)); run('UPDATE users SET pass=? WHERE id=?', h, u.id); endAll(u.id); login(req, res, u.id, 'Password changed'); return {} })
  on('POST', '/me/recovery', async ({ u, b, req }) => { await confirm(u, b); const [c, h] = newCode(); run('UPDATE users SET recovery=? WHERE id=?', h, u.id); log(u.id, 'New recovery code created', req); return { recovery: c } })
  on('DELETE', '/me/sessions/:s', ({ u, a, req }) => { if (a.s === 'others') endAll(u.id, u.sid); else end('id', a.s, u.id); log(u.id, 'Device logged out', req); return {} })
  on('POST', '/me/delete', async ({ u, b, req, res }) => { await confirm(u, b); endAll(u.id); onDelete(u); res.setHeader('Set-Cookie', cookie(req, '', 0)); return {} })

  const pending = new Map(), once = (k, v) => { pending.set(k, { v, t: now() }); if (pending.size > 5000) pending.delete(pending.keys().next().value) }, take = k => { const x = pending.get(k); pending.delete(k); return x && now() - x.t < 3e5 ? x.v : undefined }
  on('POST', '/me/totp', async ({ u, b }) => { const f = await confirm(u, b); need(!f.totp, 409, 'Two-step verification is already on'); const k = randomBytes(20), s = base32(k); once('totp' + u.sid, k); return { secret: s, uri: `otpauth://totp/FreeBand:${encodeURIComponent(u.username)}?secret=${s}&issuer=FreeBand` } })
  on('POST', '/me/totp/on', ({ u, b, req }) => {
    limit('t2' + u.id, 10, 9e5); const p = pending.get('totp' + u.sid); need(p && now() - p.t < 6e5, 409, 'This setup expired. Start again'); const t = Math.floor(now() / 30000), n = [t - 1, t, t + 1].find(x => totp(p.v, x) === String(b.code ?? '').replace(/\s/g, '')); need(n, 400, 'That code isn\'t right. Check your device\'s clock'); pending.delete('totp' + u.sid)
    const codes = Array.from({ length: 10 }, () => randomBytes(8).toString('hex').match(/.{4}/g).join('-')); tx(() => { run('UPDATE users SET totp=?,totp_last=? WHERE id=?', seal(p.v), n, u.id); run('DELETE FROM backup_codes WHERE user=?', u.id); for (const c of codes) run('INSERT INTO backup_codes VALUES(?,?)', u.id, sha(norm(c))) }); endAll(u.id, u.sid); log(u.id, 'Two-step verification turned on', req); return { codes }
  })
  on('POST', '/me/totp/off', async ({ u, b, req }) => { await confirm(u, b); tx(() => { run('UPDATE users SET totp=NULL,totp_last=0 WHERE id=?', u.id); run('DELETE FROM backup_codes WHERE user=?', u.id) }); log(u.id, 'Two-step verification turned off', req); return {} })

  // ---------- passkeys (WebAuthn) ----------
  const site = req => { const o = E.PUBLIC_URL ? new URL(E.PUBLIC_URL) : new URL(`${secure(req) ? 'https' : 'http'}://${req.headers.host}`); return { origin: o.origin, rp: o.hostname } }
  const b64 = v => { need(typeof v === 'string' && v.length < 8000, 400, 'Invalid passkey'); return Buffer.from(v, 'base64url') }
  function client(req, b, type, challenge) { const bad = type.endsWith('create') ? 400 : 401 // a 401 would read as "logged out"
   
    const { origin, rp } = site(req), raw = b64(b.client), a = b64(b.data); let c; try { c = JSON.parse(raw.toString()) } catch { need(false, 400, 'Invalid passkey') }
    need(challenge && c.type === type && c.challenge === challenge && c.origin === origin && c.crossOrigin !== true, bad, 'This passkey request expired. Try again'); need(a.length >= 37 && a.subarray(0, 32).equals(createHash('sha256').update(rp).digest()) && (a[32] & 5) === 5, bad, 'The passkey didn\'t verify you'); return { a, raw, count: a.readUInt32BE(33) }
  }
  on('POST', '/me/passkeys/start', async ({ u, b, req }) => { await confirm(u, b); need(get('SELECT COUNT(*) n FROM passkeys WHERE user=?', u.id).n < 20, 409, 'You have too many passkeys'); const c = id(32); once('pk' + u.sid, c); return { challenge: c, rp: site(req).rp, user: { id: Buffer.from(u.id).toString('base64url'), name: u.username, display: u.name }, exclude: all('SELECT id FROM passkeys WHERE user=?', u.id).map(x => x.id) } })
  on('POST', '/me/passkeys', ({ u, b, req }) => {
    const { a, count } = client(req, b, 'webauthn.create', take('pk' + u.sid)), n = a.length > 55 ? a.readUInt16BE(53) : 0; need(a[32] & 64 && n && a.subarray(55, 55 + n).toString('base64url') === b.id, 400, 'Invalid passkey')
    let k; try { k = createPublicKey({ key: b64(b.key), format: 'der', type: 'spki' }) } catch { need(false, 400, 'Invalid passkey') } need((k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails.namedCurve === 'prime256v1') || (k.asymmetricKeyType === 'rsa' && k.asymmetricKeyDetails.modulusLength >= 2048), 400, 'This passkey type isn\'t supported')
    need(!get('SELECT 1 FROM passkeys WHERE id=?', b.id), 409, 'That passkey is already registered'); run('INSERT INTO passkeys VALUES(?,?,?,?,?,?,NULL)', b.id, u.id, b.key, count, String(b.name || agentOf(req)).slice(0, 60), now()); log(u.id, 'Passkey added', req); return {}
  })
  on('POST', '/me/passkeys/remove', async ({ u, b, req }) => { await confirm(u, b); if (run('DELETE FROM passkeys WHERE id=? AND user=?', String(b.id ?? ''), u.id).changes) log(u.id, 'Passkey removed', req); return {} })
  on('POST', '/auth/passkey/start', ({ req }) => { limit('ps' + ipOf(req), 60, 9e5); const c = id(32); once('pl' + c, c); return { challenge: c, rp: site(req).rp } }, true)
  on('POST', '/auth/passkey', ({ req, res, b }) => {
    limit('pk' + ipOf(req), 30, 9e5); const p = get('SELECT * FROM passkeys WHERE id=?', String(b.id ?? '')), { a, raw, count } = client(req, b, 'webauthn.get', take('pl' + String(b.challenge ?? ''))); need(p, 401, 'This passkey isn\'t registered here')
    let ok = false; try { ok = verify('sha256', Buffer.concat([a, createHash('sha256').update(raw).digest()]), createPublicKey({ key: Buffer.from(p.key, 'base64url'), format: 'der', type: 'spki' }), b64(b.sig)) } catch { /* malformed signature */ } need(ok, 401, 'The passkey didn\'t verify you')
    need((!count && !p.count) || count > p.count, 401, 'This passkey may have been copied. Remove it and add a new one'); run('UPDATE passkeys SET count=?,used=? WHERE id=?', count, now(), p.id); login(req, res, p.user, 'Logged in with a passkey'); return {}
  }, true)

  const clean = () => { run('DELETE FROM sessions WHERE expires<? OR seen<?', now(), now() - IDLE); run('DELETE FROM events WHERE at<?', now() - 180 * DAY); for (const [k, x] of pending) if (now() - x.t > 6e5) pending.delete(k) }
  return { userOf, clean }
}
const await_ = p => { p.catch(() => {}); return p }
