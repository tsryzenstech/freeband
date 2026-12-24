// @ts-nocheck
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll } from 'vitest'
let srv
export let url = '', dir = ''
export const server = () => { beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'fb-')); srv = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, QUOTA_MB: '1', REGISTER_LIMIT: '50' } }); url = await new Promise((ok, no) => { srv.stdout.on('data', d => { const m = /http:\S+/.exec(String(d)); if (m) ok(m[0]) }); srv.on('exit', () => no(new Error('server closed'))) }) })
afterAll(() => { srv.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }) }) }
export const PW = 'violet train under rain'
export const user = async un => { let ck = ''; const call = async (m, p, b?, h = {}) => { const r = await fetch(url + '/api' + p, { method: m, headers: { 'X-Freeband': '1', cookie: ck, ...h }, body: b === undefined ? undefined : b instanceof Uint8Array ? b : JSON.stringify(b) }), s = r.headers.get('set-cookie'); if (s) ck = s.split(';')[0]; const ct = r.headers.get('content-type') ?? ''; return { s: r.status, ...(ct.includes('json') ? await r.json() : { bytes: new Uint8Array(await r.arrayBuffer()) }) } }; const reg = await call('POST', '/auth/register', { username: un, name: un, password: PW }); const id = (await call('GET', '/me')).user?.id; return { call, reg, id, cookie: () => ck } }
