import { useEffect, useState } from 'react'
import { unzipSync } from 'fflate'
import { buffers, decode } from '../audio/engine'
import { FX, mkFx } from '../audio/fx'
import { chans, work } from '../audio/work'
import { db } from '../db'
import { bpmFromName, guess, isMixdown, parsePreset } from '../migrate'
import * as S from '../store'
import { newClip, newProject, newTrack, NOTES, SCALES, uid, type Fx } from '../types'
import { Dialog, Knob, menu, Num } from './bits'
import { savePreset } from './Panels'
import { pick } from './Timeline'
interface Group { id: string; name: string; bpm: number; key: number; scale: number; files: { name: string; blob: Blob; use: boolean }[]; state?: string }
const OK = (n: string) => (S.AUDIO.test(n) || /\.midi?$/i.test(n)) && !/__MACOSX|\/\._|^\._/.test(n), base = (n: string) => n.split('/').pop()!

/** Uno zip = un progetto; una cartella = un progetto; i file sciolti formano un progetto unico. */
export async function group(files: File[]): Promise<Group[]> {
  const g = new Map<string, Group>(), add = (k: string, name: string, blob: Blob) => { if (!g.has(k)) g.set(k, { id: uid(), name: k, bpm: bpmFromName(k), key: 0, scale: 0, files: [] }); const x = g.get(k)!; x.bpm ||= bpmFromName(name); x.files.push({ name: base(name), blob, use: true }) }
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) { const z = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: e => OK(e.name) }); for (const [n, d] of Object.entries(z)) add(f.name.replace(/\.zip$/i, ''), n, new Blob([d as BlobPart])) }
    else if (OK(f.name)) add(f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(-2)[0] : 'Progetto importato', f.name, f)
  }
  // il mixdown insieme agli stem raddoppierebbe tutto: parte escluso
  for (const x of g.values()) if (x.files.length > 1) x.files.forEach(f => { if (isMixdown(f.name)) f.use = false })
  return [...g.values()]
}
async function build(g: Group, say: (s: string) => void) {
  const p = newProject(g.name), audio: { name: string; id: string; b: AudioBuffer }[] = []; p.key = g.key; p.scale = g.scale; let bpm = g.bpm, midiBpm = 0; const err: string[] = [], mids: { b: ArrayBuffer; n: string }[] = []
  for (const f of g.files.filter(f => f.use)) try {
    if (/\.midi?$/i.test(f.name)) { const b = await f.blob.arrayBuffer(); mids.push({ b, n: f.name }); midiBpm ||= S.midiTracks(b, f.name, 0, 0).bpm }
    else { say(`Leggo ${f.name}`); const b = await decode(await f.blob.arrayBuffer()), id = uid(); await db.files.put({ id, name: f.name, blob: f.blob }); buffers.set(id, b); audio.push({ name: f.name, id, b }) }
  } catch { err.push(f.name) }
  bpm ||= midiBpm; if (!bpm && audio.length) { say('Rilevo il tempo'); const a = audio.find(x => guess(x.name).type === 'drums') ?? audio[0]; bpm = await work<number>('bpm', [chans(a.b), a.b.sampleRate]) }
  p.bpm = Math.min(300, Math.max(30, bpm || 120))
  for (const a of audio) { const n = guess(a.name).label; p.tracks.push(newTrack('audio', p.tracks.length, { name: n, clips: [newClip({ name: n, len: (a.b.duration * p.bpm) / 60, file: a.id })] })) }
  for (const m of mids) p.tracks.push(...S.midiTracks(m.b, m.n, 0, p.tracks.length).tracks.map(t => ({ ...t, mute: audio.length > 0 })))
  if (!p.tracks.length) throw new Error('nessun file leggibile'); await db.projects.put(p); return { p, err }
}
export function Migrate({ close, start }: { close: () => void; start?: 'preset' }) {
  const [tab, setTab] = useState<'proj' | 'preset'>(start ?? 'proj'); return <Dialog title="Porta il tuo lavoro in FreeBand" close={close} wide><div className="seg"><button aria-pressed={tab === 'proj'} onClick={() => setTab('proj')}>Progetti</button><button aria-pressed={tab === 'preset'} onClick={() => setTab('preset')}>Preset vocali</button></div>{tab === 'proj' ? <Projects close={close} /> : <Presets close={close} />}</Dialog>
}
function Projects({ close }: { close: () => void }) {
  const [gs, set] = useState<Group[]>([]), [run, setRun] = useState(false), add = async (f: File[]) => { try { const n = await group(f); if (!n.length) S.toast('Nessun file audio o MIDI trovato'); set(x => [...x, ...n]) } catch (e) { S.toast('Archivio non leggibile: ' + (e as Error).message) } }, up = (id: string, o: Partial<Group>) => set(x => x.map(g => g.id === id ? { ...g, ...o } : g))
  const go = async () => { setRun(true); let last; for (const g of gs) { if (g.state?.startsWith('✓')) continue; try { const r = await build(g, s => up(g.id, { state: s + '…' })); last = r.p; up(g.id, { state: `✓ ${r.p.tracks.length} tracce a ${r.p.bpm} BPM` + (r.err.length ? ` · non letti: ${r.err.join(', ')}` : '') }) } catch (e) { up(g.id, { state: 'Non importato: ' + (e as Error).message }) } } setRun(false); dispatchEvent(new Event('fb-projects')); if (gs.length === 1 && last) { close(); S.openProject(last) } }
  return <><ol className="how"><li>In BandLab Studio apri il progetto, poi dal menu del progetto scegli <b>Download → Tracks</b> e il formato <b>WAV</b>. Ottieni una traccia per ogni strumento.</li><li>Per le parti suonate, clic destro sulla regione → <b>Export Region → As MIDI</b>: così restano modificabili.</li><li>Trascina tutto qui sotto. Puoi mettere più zip insieme: ogni zip o cartella diventa un progetto.</li></ol>
    <div className="drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add([...e.dataTransfer.files]) }}><p>Trascina qui zip, WAV, M4A, MP3 o MIDI</p><button className="b pri" onClick={() => pick(add, '.zip,audio/*,.mid,.midi,.m4a,.wav,.mp3')}>Scegli file</button> <button className="b" onClick={() => { const i = document.createElement('input'); i.type = 'file'; i.webkitdirectory = true; i.onchange = () => i.files && add([...i.files]); i.click() }}>Scegli cartella</button></div>
    {gs.map(g => <fieldset key={g.id} className="mg" disabled={run}><div className="ptools"><input className="tname" aria-label="Nome progetto" value={g.name} onChange={e => up(g.id, { name: e.target.value })} /><label>BPM <input className="num" type="number" placeholder="auto" min="30" max="300" value={g.bpm || ''} onChange={e => up(g.id, { bpm: +e.target.value })} /></label><label>Tonalità <select value={g.key} onChange={e => up(g.id, { key: +e.target.value })}>{NOTES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label><select aria-label="Scala" value={g.scale} onChange={e => up(g.id, { scale: +e.target.value })}>{SCALES.slice(0, 2).map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select><button className="link" onClick={() => set(x => x.filter(q => q.id !== g.id))}>Togli</button></div>
      <div className="mf">{g.files.map((f, i) => <label key={i} className="chk"><input type="checkbox" checked={f.use} onChange={e => up(g.id, { files: g.files.map((x, j) => j === i ? { ...x, use: e.target.checked } : x) })} />{f.name}</label>)}</div>{g.state && <p role="status">{g.state}</p>}</fieldset>)}
    {gs.length > 0 && <footer><p className="hint">Scrivi il BPM esatto se lo conosci: il rilevamento automatico può sbagliare. Se importi insieme stem e MIDI, le tracce MIDI partono in muto per non sentire le parti doppie. Gli effetti di BandLab restano dentro l'audio degli stem, non sono regolabili.</p>{gs.every(g => g.state?.startsWith('✓')) ? <button className="b pri" onClick={close}>Fine</button> : <button className="b pri" disabled={run} onClick={go}>{run ? 'Importazione…' : `Importa ${gs.length === 1 ? 'il progetto' : gs.length + ' progetti'}`}</button>}</footer>}</>
}
function Presets({ close }: { close: () => void }) {
  const [name, setName] = useState('Il mio preset vocale'), [text, setText] = useState(''), [fx, setFx] = useState<Fx[]>([]), [unk, setUnk] = useState<string[]>([]), [ab, setAb] = useState<{ dry?: File; wet?: File }>({}), u = S.useUI()
  useEffect(() => { if (!text.trim()) return; const r = parsePreset(text); setFx(r.fx); setUnk(r.unknown) }, [text])
  const mod = (f: (x: Fx[]) => void) => setFx(x => { const n = structuredClone(x); f(n); return n })
  const match = () => S.busy('Confronto le due registrazioni…', async () => { const [a, b] = await Promise.all([ab.dry!, ab.wet!].map(async f => decode(await f.arrayBuffer()))), m = await work<{ eq: number[]; ratio: number; threshold: number; gain: number }>('match', [chans(a), chans(b), a.sampleRate]); const c = [mkFx('eq', Object.fromEntries(m.eq.map((v, i) => ['g' + (i + 1), v])))]; if (m.ratio > 1.2) c.push(mkFx('comp', { ratio: m.ratio, th: Math.max(-60, Math.min(0, m.threshold)), gain: Math.max(-12, Math.min(30, m.gain)) })); setFx(x => [...c, ...x.filter(f => f.type !== 'eq' && f.type !== 'comp')]) })
  const done = async (use: boolean) => { const p = { id: uid(), name: name || 'Preset', group: 'I miei preset', user: true, fx }; await savePreset(p); if (use) { S.set({ fxTarget: 'track', panel: 'fx' }); S.applyPreset(p) } S.toast(`"${p.name}" salvato fra i tuoi preset`); close() }
  return <><p>BandLab non permette di scaricare i preset e i link di condivisione si aprono solo lì. Puoi ricostruirli qui: tieni aperto il preset in BandLab e copia i valori, oppure lascia che FreeBand stimi il suono da una registrazione.</p>
    <div className="two"><section><h3>Scrivi la catena</h3><textarea rows={7} aria-label="Catena di effetti" placeholder={'Noise gate: threshold -45\nAutoPitch: key A minor, speed 10 ms\nEQ: low cut 100 Hz, 250 Hz -3, 5 kHz +3\nCompressor: threshold -24, ratio 4\nDelay: time 1/8, feedback 30, mix 15\nReverb: decay 1.8 s, mix 20'} value={text} onChange={e => setText(e.target.value)} />{unk.length > 0 && <p className="warn">Da sistemare a mano: {unk.join(' · ')}</p>}</section>
      <section><h3>Oppure confronta prima e dopo</h3><p className="hint">Scarica la stessa voce due volte da BandLab: senza effetti e con il preset. FreeBand stima equalizzatore e compressione; riverbero, delay e intonazione vanno aggiunti a mano.</p>{(['dry', 'wet'] as const).map(k => <p key={k}><button className="b" onClick={() => pick(f => setAb(x => ({ ...x, [k]: f[0] })), 'audio/*', false)}>{k === 'dry' ? 'Voce senza effetti' : 'Voce con il preset'}</button> <small>{ab[k]?.name}</small></p>)}<button className="b pri" disabled={!ab.dry || !ab.wet} onClick={match}>Stima il preset</button></section></div>
    <h3>Risultato <button className="b" onClick={e => menu(e, Object.entries(FX).map(([k, d]) => ({ n: d.n, f: () => mod(x => { x.push(mkFx(k)) }) })))}>+ Effetto</button></h3>
    {fx.length ? <div className="fxl flow">{fx.map((f, i) => <section className="fxc" key={i}><header><h3>{i + 1}. {FX[f.type].n}</h3><button className="link" onClick={() => mod(x => { x.splice(i, 1) })}>Togli</button></header><div className="knobs">{FX[f.type].p.map(d => <Knob key={d.k} d={d} v={f.params[d.k]} set={v => mod(x => { x[i].params[d.k] = v })} />)}</div></section>)}</div> : <p className="hint">Gli effetti riconosciuti compariranno qui, pronti da ritoccare.</p>}
    <footer><input className="tname" aria-label="Nome del preset" value={name} onChange={e => setName(e.target.value)} />{u.view === 'studio' && u.track && <button className="b" disabled={!fx.length} onClick={() => done(true)}>Salva e applica alla traccia</button>}<button className="b pri" disabled={!fx.length} onClick={() => done(false)}>Salva preset</button></footer><p className="hint">Gli effetti di FreeBand sono scritti da zero: a parità di valori il suono è vicino, non identico. Rifinisci a orecchio.</p></>
}
export { Num }
