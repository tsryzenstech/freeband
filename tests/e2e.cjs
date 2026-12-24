// Tests the real app: dev server + Chromium with a fake microphone.
const { chromium } = require('playwright'), { spawn } = require('child_process'), fs = require('fs'), path = require('path')
const out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true })
const part = process.argv[2]
const port = 5199, url = `http://localhost:${port}/`, up = async () => { for (let i = 0; i < 60; i++) { try { if ((await fetch(url)).ok) return true } catch { /* not ready yet */ } await new Promise(r => setTimeout(r, 200)) } throw new Error('server didn\'t start') }
const serve = () => spawn('npx', ['vite', '--port', String(port), '--strictPort'], { cwd: path.join(__dirname, '..'), stdio: 'ignore', detached: true })
if (!part) { // without arguments: the three independent parts in parallel, on one server
  const srv = serve(); up().then(() => Promise.all(['effects', 'studio', 'migration'].map(p => new Promise(r => spawn(process.execPath, [__filename, p], { stdio: 'inherit', env: { ...process.env, E2E_SERVER: '1' } }).on('exit', r))))).then(c => { process.kill(-srv.pid); process.exit(c.some(Boolean) ? 1 : 0) }); return
}
let bad = 0; const ok = (c, n, x = '') => { console.log((c ? '✓ ' : '✗ ') + part + ': ' + n, x); if (!c) bad++ }
;(async () => {
  const srv = process.env.E2E_SERVER ? null : serve(); await up()
  const br = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
  try {
    const cx = await br.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'], acceptDownloads: true }), pg = await cx.newPage(), errs = []
    pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !m.location().url.endsWith('/api/health') && errs.push(m.text())); pg.on('dialog', d => d.accept(d.defaultValue()))
    const shot = n => pg.screenshot({ path: path.join(out, n + '.png') }), state = f => pg.evaluate(`(async()=>{const S=await import('/src/store.ts'),E=await import('/src/audio/engine.ts');return (${f})(S,E)})()`)
    await pg.goto(url); await pg.waitForSelector('.hero'); await shot('1-home')

    if (part === 'effects') {
    // --- effects on the signal ---
    const fx = await pg.evaluate(async () => {
      const E = await import('/src/audio/engine.ts'), F = await import('/src/audio/fx.ts'), D = await import('/src/audio/dsp.ts'), T = await import('/src/types.ts'), X = await import('/src/audio/export.ts')
      const sr = 48000, tone = (f, a) => Float32Array.from({ length: sr * 3 }, (_, i) => { let s = 0; for (let h = 1; h < 6; h++) s += Math.sin(2 * Math.PI * f * h * i / sr) / h; return s * a })
      const run = async (x, fx) => { const id = await X.storeAudio([x], sr, 't'), p = T.newProject(); p.bpm = 120; p.master.vol = 1; p.tracks = [T.newTrack('audio', 0, { vol: 1, fx, clips: [T.newClip({ len: 6, file: id })] })]; const b = await E.render(p, { tail: 0.5 }); return b.getChannelData(0) }
      const lv = x => { let e = 0; for (let i = sr; i < sr * 2; i++) e += x[i] ** 2; return 10 * Math.log10(e / sr + 1e-12) }, v = tone(233, 0.2), base = await run(v, []), r = { base: lv(base), dry: lv(v), all: {} }
      r.align = Math.max(...Array.from({ length: 1000 }, (_, i) => Math.abs(base[sr + i] - v[sr + i])))
      const hz = x => D.yin(x, sr, sr)
      r.tuned = hz(await run(tone(226, 0.2), [F.mkFx('autopitch', { scale: 2, speed: 0 })])); r.semi = hz(await run(v, [F.mkFx('pitch', { semi: 7 })])); r.down = hz(await run(v, [F.mkFx('pitch', { semi: -5 })]))
      const lim = await run(tone(233, 0.5), [F.mkFx('limiter', { gain: 12, th: -3 })]); r.peak = 0; for (const s of lim) r.peak = Math.max(r.peak, Math.abs(s)); r.gate = lv(await run(tone(233, 0.002), [F.mkFx('gate', { th: -30 })])); r.comp = lv(await run(v, [F.mkFx('comp', { th: -40, ratio: 10, gain: 0 })]))
      for (const k of Object.keys(F.FX)) { const o = await run(v, [F.mkFx(k)]); r.all[k] = o.every(Number.isFinite) ? lv(o) : NaN } return r
    })
    ok(Math.abs(fx.base - fx.dry) < 0.2 && fx.align < 0.01, 'transparent, aligned render', JSON.stringify([fx.base, fx.dry, fx.align])); ok(Math.abs(fx.tuned - 220) < 1.5, 'tuning 226 → 220 Hz', fx.tuned); ok(Math.abs(fx.semi - 349.1) < 3, 'pitch +7', fx.semi); ok(Math.abs(fx.down - 174.6) < 2, 'pitch −5', fx.down)
    ok(fx.peak <= 0.71, 'limiter at −3 dB', fx.peak); ok(fx.gate < -80, 'gate', fx.gate); ok(fx.comp < fx.base - 12, 'compressor', fx.comp); const odd = Object.entries(fx.all).filter(([, v]) => !(v > -45 && v < 0)); ok(!odd.length, `all ${Object.keys(fx.all).length} effects make sound`, JSON.stringify(odd))

    // automation and instruments when rendering
    const au = await pg.evaluate(async () => { const E = await import('/src/audio/engine.ts'), T = await import('/src/types.ts'), I = await import('/src/audio/synth.ts'); const p = T.newProject(), rms = (b, a, z) => { let e = 0; const x = b.getChannelData(0); for (let i = Math.floor(a * 48000); i < z * 48000; i++) e += x[i] ** 2; return Math.sqrt(e / ((z - a) * 48000)) }; p.tracks = [T.newTrack('instrument', 0, { preset: 'organ', auto: { vol: [{ b: 0, v: 0.05 }, { b: 8, v: 1 }] }, clips: [T.newClip({ len: 8, notes: [{ p: 60, s: 0, d: 8, v: 1 }] })] })]; const b = await E.render(p), silent = []; for (const k of Object.keys(I.INSTR)) { p.tracks = [T.newTrack('instrument', 0, { preset: k, clips: [T.newClip({ len: 2, notes: [{ p: 48, s: 0, d: 2, v: 1 }] })] })]; const o = await E.render(p); if (!(rms(o, 0.1, 0.8) > 0.005)) silent.push(k) } p.tracks = [T.newTrack('looper', 0, { clips: [T.newClip({ len: 16, notes: [{ p: 0, s: 0, d: 16, v: 1 }, { p: 24, s: 0, d: 16, v: 1 }] })] })]; const l = await E.render(p); return { r: rms(b, 3.5, 3.9) / rms(b, 0.1, 0.5), silent, loop: rms(l, 0, 7) } }); ok(au.r > 4, 'volume automation', au.r); ok(!au.silent.length, 'all instruments make sound', au.silent); ok(au.loop > 0.01, 'looper', au.loop)
    }
    if (part === 'studio') {
    // --- user flow ---
    await pg.click('text=New project'); await pg.click('text=Make a beat'); await pg.click('text=New step pattern'); await pg.waitForSelector('.stcells')
    const cell = (r, i) => pg.locator('.strow').nth(r).locator('.stcells button').nth(i); for (const i of [0, 8]) await cell(0, i).click(); await cell(1, 4).click(); await cell(1, 12).click()
    ok(await state('S=>S.getP().tracks[0].clips[0].notes.length') === 4, 'step pattern'); await state('S=>S.edit(p=>{p.loop={on:true,a:0,b:4}})'); await pg.keyboard.press('Space'); await pg.waitForTimeout(700)
    const pk = await state('async(S,E)=>{let m=0;for(let i=0;i<60;i++){const b=new Float32Array(1024);E.engine.mix.master.meter.getFloatTimeDomainData(b);for(const x of b)m=Math.max(m,Math.abs(x));await new Promise(r=>setTimeout(r,30))}return m}'); ok(pk > 0.1, 'the beat is audible', pk); await pg.waitForTimeout(700); const lp = await state('(S,E)=>[E.engine.playing,E.engine.now()]'); ok(lp[0] && lp[1] < 4, 'the loop wraps around', lp[1]); await pg.keyboard.press('Space')
    // ideas
    await state('S=>S.edit(p=>{p.loop.on=false})'); await pg.click('.rail >> text=Ideas'); await pg.click('text=Add to project'); ok(await state('S=>S.getP().tracks.length') === 5, 'idea added'); await pg.click('[aria-label="Close panel"]')
    // piano roll
    await pg.locator('.trow').nth(3).locator('.clip').dblclick(); await pg.waitForSelector('[data-roll]'); const n0 = await state('S=>S.findClip(S.getP(),S.getUI().clips[0]).c.notes.length'); const rb = await pg.locator('.rbox').boundingBox(); await pg.mouse.move(rb.x + 500, rb.y + 20); await pg.mouse.down(); await pg.mouse.move(rb.x + 560, rb.y + 20, { steps: 4 }); await pg.mouse.up(); ok(await state('S=>S.findClip(S.getP(),S.getUI().clips[0]).c.notes.length') === n0 + 1, 'note drawn'); await shot('2-pianoroll'); await pg.locator('.pname').blur(); await pg.keyboard.press('Control+z'); ok(await state('S=>S.findClip(S.getP(),S.getUI().clips[0]).c.notes.length') === n0, 'undo in one step')
    // dragging clips
    const cb = await pg.locator('.trow').nth(3).locator('.clip').boundingBox(), s0 = await state('S=>S.getP().tracks[3].clips[0].start'); await pg.mouse.move(cb.x + 100, cb.y + 40); await pg.mouse.down(); await pg.mouse.move(cb.x + 204, cb.y + 40, { steps: 5 }); await pg.mouse.up(); ok(await state('S=>S.getP().tracks[3].clips[0].start') === s0 + 4, 'clip moved by 4 beats'); await pg.keyboard.press('Control+z')
    // audio recording
    await state('S=>{S.set({countIn:false,panel:null});S.addTrack("audio");}'); await state('(S,E)=>{E.engine.seek(0)}'); await pg.keyboard.press('r'); await pg.waitForTimeout(2600); ok(await state('(S,E)=>E.engine.recording'), 'recording'); await shot('3-recording'); await pg.keyboard.press('r'); await pg.waitForTimeout(700)
    const rc = await state('async(S,E)=>{const c=S.getP().tracks.at(-1).clips[0];if(!c)return null;const b=E.buffers.get(c.file);let m=0;for(const x of b.getChannelData(0))m=Math.max(m,Math.abs(x));return{len:c.len*60/S.getP().bpm,dur:b.duration,m,start:c.start}}'); ok(rc && rc.m > 0.01 && rc.len > 1.8 && rc.start < 0.2, 'vocal recorded', JSON.stringify(rc))
    // loop takes
    await state('(S,E)=>{S.edit(p=>{p.loop={on:true,a:0,b:2}});S.addTrack("audio");E.engine.seek(0)}'); await pg.keyboard.press('r'); await pg.waitForTimeout(4600); await pg.keyboard.press('r'); await pg.waitForTimeout(700); const tk = await state('S=>S.getP().tracks.at(-1).clips.map(c=>[c.takes?.length,c.start,c.len])'); ok(tk.length === 1 && tk[0][0] >= 3, 'multiple loop takes', JSON.stringify(tk)); await state('S=>S.edit(p=>{p.loop.on=false})')
    // split, effects, mixer, automation
    await state('(S,E)=>{S.set({clips:[S.getP().tracks.at(-2).clips[0].id]});E.engine.seek(1)}'); await pg.keyboard.press('s'); ok(await state('S=>S.getP().tracks.at(-2).clips.length') === 2, 'clip split')
    await state('S=>S.set({track:S.getP().tracks.at(-2).id,panel:"fx",fxTarget:"track"})'); await pg.locator('[aria-label=Preset]').selectOption({ label: 'Tuned trap' }); await state('S=>S.editTrack(S.getUI().track,t=>{t.autoShow="vol";t.auto.vol=[{b:0,v:.2},{b:8,v:1}]})'); await pg.waitForTimeout(300); await shot('4-effects'); await pg.click('.tabs >> text=Mixer'); await pg.waitForTimeout(200); await shot('5-mixer')
    // live looper
    await state('S=>S.addTrack("looper")'); await pg.waitForSelector('.lgrid'); await pg.locator('.lgrid button').nth(0).click(); await pg.waitForTimeout(900); await pg.locator('.lgrid button').nth(9).click(); await pg.waitForTimeout(2600); await shot('6-looper'); await pg.keyboard.press('Space'); await pg.waitForTimeout(200); const lc = await state('S=>S.getP().tracks.at(-1).clips[0]'); ok(lc && lc.len < 100 && lc.notes.length === 2 && lc.notes.every(n => n.d < 100), 'scenes recorded', lc && JSON.stringify([lc.len, lc.notes])); await state('(S)=>S.delTrack(S.getUI().track)')
    // export
    const dl = async (sel, n) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 90000 }), pg.click(sel)]); const f = path.join(out, n); await d.saveAs(f); await pg.waitForFunction(() => !document.querySelector('.busy')); return f }
    await pg.click('.top >> text=Export'); await shot('7-export'); const w = await dl('text=Export song', 'mix.wav'); ok(fs.statSync(w).size > 2e6, 'WAV mix', fs.statSync(w).size); await pg.locator('dialog select').first().selectOption('mp3'); await pg.locator('dialog select').nth(1).selectOption('-14'); const m3 = await dl('text=Export song', 'mix.mp3'), t3 = await pg.textContent('.toast'); ok(fs.statSync(m3).size > 2e5 && /-1[345]\.\d/.test(t3), 'MP3 at −14 LUFS', t3); await dl("text=Export stems", "stems.zip"); await dl('text=Export .freeband file', 'p.freeband'); await dl('text=Export MIDI', 'p.mid'); await pg.click('dialog [aria-label=Close]')
    const nt = await state('S=>S.getP().tracks.length'); await pg.waitForFunction(() => document.querySelector('.sv')?.textContent === 'Saved'); await pg.reload(); await pg.waitForSelector('.popen'); ok(await pg.locator('.popen').count() === 1, 'project saved')
    }
    if (part === 'migration') {
    // --- clip operations through the worker ---
    const op = await pg.evaluate(async () => {
      const S = await import('/src/store.ts'), E = await import('/src/audio/engine.ts'), T = await import('/src/types.ts'), X = await import('/src/audio/export.ts'), D = await import('/src/audio/dsp.ts'), sr = 48000
      const x = Float32Array.from({ length: sr * 2 }, (_, i) => 0.4 * Math.sin(2 * Math.PI * (i < sr ? 261.63 : 392) * i / sr)), id = await X.storeAudio([x], sr, 'melody'), r = {}
      await S.createProject('Op', p => { p.tracks = [T.newTrack('audio', 0, { vol: 1, clips: [T.newClip({ len: 4, file: id })] })] }); const c = () => S.getP().tracks[0].clips[0]
      await S.audioToMidi(c()); r.notes = S.getP().tracks[1].clips[0].notes.map(n => n.p); await S.splitStems(c()); r.tracks = S.getP().tracks.map(t => t.name); r.muted = c().muted
      S.undo(); S.undo(); S.editClip(c().id, k => { k.pitch = 12; k.stretch = 2; k.len = 8 }); const b = await E.render(S.getP()); r.dur = b.duration; r.hz = D.yin(b.getChannelData(0), sr, sr); S.setBpm(60); r.len = c().len
      const p = T.newProject(); p.tracks = [T.newTrack('sampler', 0, { clips: [T.newClip({ len: 2, notes: [{ p: 36, s: 0, d: 1, v: 1 }] })] })]; Object.assign(p.tracks[0].pads[0], { file: id, end: 0.5 }); const q = (await E.render(p)).getChannelData(0); r.samp = Math.max(...q.slice(4000, 20000)); await S.goHome(); return r
    })
    ok(op.notes.join() === '60,67', 'melody to MIDI', op.notes); ok(op.tracks.length === 6 && op.muted, 'split into four tracks', op.tracks.join()); ok(Math.abs(op.hz - 523.3) < 4 && op.dur > 5.5, 'length ×2 and +12 semitones', [op.hz, op.dur]); ok(op.len === 4, 'BPM change: audio keeps its length', op.len); ok(op.samp > 0.2, 'sampler', op.samp)
    await pg.evaluate(async () => { const { db } = await import('/src/db.ts'); for (const p of await db.projects.all()) await db.projects.del(p.id) })
    let fc; const pj = path.join(out, 'm.freeband'), zp = path.join(out, 'm.zip'), nt = 1
    const mk = await pg.evaluate(async () => { const T = await import('/src/types.ts'), X = await import('/src/audio/export.ts'), D = await import('/src/db.ts'); const x = Float32Array.from({ length: 96000 }, (_, i) => Math.sin(i / 30) * 0.3), id = await X.storeAudio([x], 48000, 'voice'), p = T.newProject('Demo'); p.tracks = [T.newTrack('audio', 0, { name: 'Vocals', clips: [T.newClip({ len: 4, file: id })] }), T.newTrack('instrument', 1, { clips: [T.newClip({ notes: [{ p: 60, s: 0, d: 2, v: 1 }] })] })]; await D.db.projects.put(p); const b = async q => [...new Uint8Array(await q.arrayBuffer())]; const s = await X.stems({ ...p, tracks: [p.tracks[0]] }, true, () => {}); return [await b(await X.packProject(p)), await b(s)] })
    fs.writeFileSync(pj, Buffer.from(mk[0])); fs.writeFileSync(zp, Buffer.from(mk[1])); await pg.reload(); await pg.waitForSelector('.popen')
    ;[fc] = await Promise.all([pg.waitForEvent('filechooser'), (async () => { await pg.click('[aria-label="More ways to start"]'); await pg.click('.menu >> text=Open project file') })()]); await fc.setFiles(pj); await pg.waitForFunction(() => document.querySelectorAll('.popen').length === 2); ok(true, '.freeband file reopened')
    // stem migration
    await pg.click('text=Import from BandLab'); [fc] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('dialog >> text=choose files')]); fs.copyFileSync(zp, path.join(out, 'Night 88 BPM.zip')); await fc.setFiles(path.join(out, 'Night 88 BPM.zip')); await pg.waitForSelector('.imp >> text=Open', { timeout: 30000 }); ok(await pg.locator('.imp .num').inputValue() === '88', 'BPM from the name'); await shot('8-import'); await pg.click('.imp >> text=Open'); await pg.waitForSelector('.studio', { timeout: 30000 }); const mt = await state('S=>[S.getP().name,S.getP().bpm,S.getP().tracks.length,S.getP().tracks.filter(t=>t.type==="audio").length]'); ok(mt[1] === 88 && mt[3] === nt, 'stems imported', JSON.stringify(mt)); await pg.waitForTimeout(600); await shot('9-imported'); await pg.click('.lb')
    // preset migration
    // connected folder: a private browser folder stands in for the native picker
    const z = [...fs.readFileSync(zp)], put = names => pg.evaluate(async ([z, names]) => { const d = await navigator.storage.getDirectory(); for (const n of names) { const h = await d.getFileHandle(n, { create: true }), w = await h.createWritable(); await w.write(new Uint8Array(z)); await w.close() } window.showDirectoryPicker = async () => d }, [z, names]), count = () => pg.evaluate(async () => (await (await import('/src/db.ts')).db.projects.all()).length), had = await count()
    await put(['First 90 BPM.zip', 'Second 120 BPM.zip', 'notes.zip'].slice(0, 2)); await pg.waitForTimeout(1700); await pg.click('text=Import from BandLab'); await pg.click('text=Import my BandLab projects'); await pg.waitForFunction(() => document.querySelectorAll('.imp .num').length === 2, null, { timeout: 30000 }); ok(await count() === had + 2, 'one click imports every project in the folder'); await shot('8b-folder')
    const secs = () => pg.evaluate(async () => { const p = (await (await import('/src/db.ts')).db.projects.all()).find(x => x.name.startsWith('First')); return [p.bpm, p.tracks[0].clips[0].len * 60 / p.bpm] }), was = await secs(), fb = pg.locator('.imp li', { hasText: 'First' }).locator('.num'); await fb.fill('100'); await fb.blur(); await pg.waitForTimeout(300); const is = await secs(); ok(is[0] === 100 && Math.abs(is[1] - was[1]) < 0.001, 'BPM fix keeps the audio length', JSON.stringify([was, is])); await pg.click('dialog >> text="Done"')
    await put(['Third 100 BPM.zip']); await pg.waitForTimeout(1700); await pg.evaluate(() => dispatchEvent(new Event('focus'))); await pg.waitForSelector('text=1 new'); await pg.click('text=Import from BandLab'); await pg.waitForFunction(() => document.querySelectorAll('.imp .num').length === 1, null, { timeout: 30000 }); ok(await count() === had + 3, 'later only new downloads are imported'); await pg.click('dialog >> text="Done"')
    await pg.click('[aria-label="More ways to start"]'); await pg.click('.menu >> text=Bring vocal presets'); await pg.fill('dialog textarea', 'Noise gate: threshold -45\nAutoPitch: key A minor, speed 10 ms\nCompressor: threshold -24, ratio 4\nReverb: decay 1.8 s, mix 20'); await pg.waitForSelector('dialog .fxc'); await shot('10-preset'); await pg.click('text="Save preset"'); await pg.waitForTimeout(300); ok(await pg.evaluate(async () => (await (await import('/src/db.ts')).db.presets.all())[0]?.fx.length) === 4, 'preset saved')
    // light theme and phone
    await pg.click('[aria-label="Light or dark theme"]'); await pg.waitForTimeout(200); await shot('11-light'); await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(200); await shot('12-phone'); await pg.locator('.popen').first().click(); await pg.waitForTimeout(400); await shot('13-phone-studio')
    }
    ok(!errs.length, 'no console errors', errs.slice(0, 5).join(' | '))
  } catch (e) { ok(false, 'stopped', e.message.slice(0, 700)) } finally { await br.close(); if (srv) process.kill(-srv.pid) }
  console.log(part + ': ' + (bad ? `${bad} problems` : 'all good')); process.exit(bad ? 1 : 0)
})()
