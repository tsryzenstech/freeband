// @ts-nocheck
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { totp } from '../server/auth.mjs'
import { dir, PW, server, url, user } from './helpers'
server(); vi.setConfig({ testTimeout: 25000 }) // password hashing is slow on purpose
const b32 = s => { let v = 0, n = 0; const o = []; for (const c of s) { v = (v << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c); n += 5; if (n >= 8) { o.push((v >>> (n - 8)) & 255); n -= 8 } v &= 255 } return Buffer.from(o) }, step = () => Math.floor(Date.now() / 30000)
it('two-step codes match RFC 6238', () => { expect(totp(Buffer.from('12345678901234567890'), 1)).toBe('287082'); expect(totp(Buffer.from('12345678901234567890'), 37037036)).toBe('081804') })
it('accounts: passwords, login, recovery', async () => {
  const a = await user('anna'), log = b => a.call('POST', '/auth/login', b); expect(a.reg.s).toBe(200); expect((await user('ANNA')).reg.s).toBe(409)
  for (const password of ['short', 'passwordpassword', 'aaaaaaaaaaaaaaaa', '123456789012345', 'abcabcabcabcabc', 'my name is weakling', 'Qwerty123456!!']) expect((await a.call('POST', '/auth/register', { username: 'weakling', password })).s, password).toBe(400)
  const t0 = performance.now(); await a.call('POST', '/auth/register', { username: 'slow1', password: 'a'.repeat(199) + '!' }); expect(performance.now() - t0).toBeLessThan(500)
  expect((await log({ username: 'anna', password: 'wrong wrong wrong' })).error).toBe((await log({ username: 'nobody', password: 'wrong wrong wrong' })).error)
  const n = 'another long secret', r = await a.call('POST', '/auth/recover', { username: 'anna', recovery: a.reg.recovery.toUpperCase(), password: n }); expect(r.s).toBe(200); expect((await a.call('POST', '/auth/recover', { username: 'anna', recovery: a.reg.recovery, password: n })).s).toBe(401)
  await a.call('POST', '/auth/logout', {}); expect((await a.call('GET', '/me')).s).toBe(401); expect((await log({ username: 'anna', password: PW })).s).toBe(401); expect((await log({ username: 'anna', password: n })).s).toBe(200)
})
it('devices can be logged out, and a password change logs out the rest', async () => {
  const a = await user('dev'), old = a.cookie(), me = c => fetch(url + '/api/me', { headers: { cookie: c } }).then(r => r.status), again = async () => { const r = await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'X-Freeband': '1' }, body: JSON.stringify({ username: 'dev', password: PW }) }); return r.headers.get('set-cookie').split(';')[0] }
  const b = await again(), c = await again(), l = (await a.call('GET', '/me/security')).sessions; expect(l).toHaveLength(3); expect(JSON.stringify(l)).not.toMatch(/hash/); expect(l.filter(x => x.here)).toHaveLength(1)
  await a.call('DELETE', '/me/sessions/others'); expect([await me(b), await me(c), await me(old)]).toEqual([401, 401, 200]); const d = await again(); expect((await a.call('POST', '/me/password', { current: 'nope nope nope', password: 'brand new secret 9' })).s).toBe(403); expect((await a.call('POST', '/me/password', { current: PW, password: 'brand new secret 9' })).s).toBe(200); expect([await me(d), await me(old), await me(a.cookie())]).toEqual([401, 401, 200])
})
it('two-step verification: required, never reusable, backup codes work once', async () => {
  const a = await user('tfa'); expect((await a.call('POST', '/me/totp', { current: 'wrong wrong wrong' })).s).toBe(403); const { secret } = await a.call('POST', '/me/totp', { current: PW }), k = b32(secret); expect((await a.call('POST', '/me/totp/on', { code: '000000' })).s).toBe(400); const c0 = totp(k, step()), { codes } = await a.call('POST', '/me/totp/on', { code: c0 }); expect(codes).toHaveLength(10)
  const log = code => a.call('POST', '/auth/login', { username: 'tfa', password: PW, code }); await a.call('POST', '/auth/logout', {}); expect(await log()).toMatchObject({ s: 200, code: true }); expect((await a.call('GET', '/me')).s).toBe(401); expect((await log('123123')).s).toBe(401); expect((await log(c0)).s).toBe(401); expect((await log(codes[0])).s).toBe(200); await a.call('POST', '/auth/logout', {}); expect((await log(codes[0])).s).toBe(401); expect((await log(totp(k, step() + 1))).s).toBe(200)
  expect((await a.call('POST', '/me/delete', { current: PW })).s).toBe(403); expect((await a.call('POST', '/auth/recover', { username: 'tfa', recovery: a.reg.recovery, password: 'yet another secret' })).s).toBe(401); expect((await a.call('POST', '/me/totp/off', { current: PW, code: codes[1] })).s).toBe(200)
  const db = new DatabaseSync(join(dir, 'freeband.db'), { readOnly: true }), raw = JSON.stringify(db.prepare('SELECT * FROM users').all()) + JSON.stringify(db.prepare('SELECT * FROM sessions').all()); db.close(); expect(raw).not.toContain(PW); expect(raw).not.toContain(a.cookie().split('=')[1]); expect(raw).not.toContain(a.reg.recovery)
})
it('guessing is throttled', async () => { const a = await user('thr'); const r = []; for (let i = 0; i < 11; i++) r.push((await a.call('POST', '/auth/login', { username: 'thr', password: 'guess number ' + i })).s); expect(r.slice(0, 10).every(x => x === 401)).toBe(true); expect(r[10]).toBe(429) })
it('rejects other sites and sends protective headers', async () => {
  expect((await fetch(url + '/api/me')).status).toBe(401); expect((await fetch(url + '/api/auth/login', { method: 'POST', body: '{}' })).status).toBe(403); expect((await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'X-Freeband': '1', 'Sec-Fetch-Site': 'cross-site' }, body: '{}' })).status).toBe(403)
  const r = await fetch(url + '/api/health'); expect(r.headers.get('x-frame-options')).toBe('DENY'); expect(r.headers.get('x-content-type-options')).toBe('nosniff'); expect((await fetch(url + '/api/auth/passkey', { method: 'POST', headers: { 'X-Freeband': '1' }, body: JSON.stringify({ id: 'x', client: 'e30', data: 'AA', sig: 'AA', challenge: 'x' }) })).status).toBe(401)
})
