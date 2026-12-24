/** All timeline positions are in beats (quarter notes). */
export interface Note { p: number; s: number; d: number; v: number }
export interface Take { file: string; offset: number }
export interface Clip {
  id: string; name: string; start: number; len: number
  /** Content start: seconds for audio (after stretch), beats for MIDI. */
  offset: number
  /** If set, the content repeats every `loop` beats. */
  loop?: number
  gain: number; fadeIn: number; fadeOut: number; muted?: boolean
  notes?: Note[]
  file?: string; stretch?: number; pitch?: number; reverse?: boolean
  /** If true, the audio is re-stretched when the project tempo changes. */
  follow?: boolean
  takes?: Take[]
}
export type TrackType = 'audio' | 'instrument' | 'drums' | 'sampler' | 'looper'
export interface Fx { id: string; type: string; on: boolean; params: Record<string, number> }
export interface AutoPoint { b: number; v: number }
export interface Pad { file?: string; name: string; start: number; end: number; pitch: number; gain: number; oneShot: boolean }
export interface Synth {
  w1: OscillatorType; w2: OscillatorType; oct2: number; det: number; mix2: number
  fmR: number; fmA: number; fmD: number; noise: number
  cut: number; q: number; env: number; a: number; d: number; s: number; r: number; vib: number
}
export interface Track {
  id: string; name: string; type: TrackType; color: string
  vol: number; pan: number; mute: boolean; solo: boolean; monitor?: boolean
  fx: Fx[]; sends: [number, number]; clips: Clip[]
  auto: Record<string, AutoPoint[]>; autoShow?: string
  preset?: string; synth?: Partial<Synth>; kit?: string; pads?: Pad[]
  pack?: string; cells?: Record<number, { file: string; name: string }>
}
export interface Bus { name: string; vol: number; fx: Fx[] }
export interface Project {
  id: string; name: string; bpm: number; sig: [number, number]; key: number; scale: number
  tracks: Track[]; master: Bus; aux: [Bus, Bus]
  loop: { on: boolean; a: number; b: number }
  lyrics: string; created: number; updated: number
  /** Link to the copy in the account; not part of the shared document. */
  cloud?: { id: string; rev: number; role: Role; dirty: boolean; user: string }
}
export type Role = 'viewer' | 'editor' | 'owner'
export interface Preset { id: string; name: string; group: string; fx: Fx[]; user?: boolean }

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3)
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const noteName = (p: number) => NOTES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1)
export const SCALES: { name: string; iv: number[] }[] = [
  { name: 'Major', iv: [0, 2, 4, 5, 7, 9, 11] }, { name: 'Minor', iv: [0, 2, 3, 5, 7, 8, 10] },
  { name: 'Chromatic', iv: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { name: 'Major pentatonic', iv: [0, 2, 4, 7, 9] }, { name: 'Minor pentatonic', iv: [0, 3, 5, 7, 10] },
  { name: 'Blues', iv: [0, 3, 5, 6, 7, 10] }, { name: 'Dorian', iv: [0, 2, 3, 5, 7, 9, 10] }, { name: 'Harmonic minor', iv: [0, 2, 3, 5, 7, 8, 11] }
]
export const inScale = (p: number, key: number, scale: number) => SCALES[scale].iv.includes((((p - key) % 12) + 12) % 12)
export const COLORS = ['#f0a35e', '#7fc8a9', '#8fb4f0', '#e08bb4', '#d9cf6b', '#a99bef', '#6cc5d1', '#e58973']
export const barBeats = (p: { sig: [number, number] }) => (p.sig[0] * 4) / p.sig[1]
export const endBeat = (p: Project) => p.tracks.reduce((m, t) => t.clips.reduce((a, c) => Math.max(a, c.start + c.len), m), 0)

export const newClip = (o: Partial<Clip>): Clip => ({ id: uid(), name: 'Clip', start: 0, len: 4, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0, ...o })
const TYPE_NAME: Record<TrackType, string> = { audio: 'Voice/Audio', instrument: 'Instrument', drums: 'Drums', sampler: 'Sampler', looper: 'Looper' }
export function newTrack(type: TrackType, n: number, o: Partial<Track> = {}): Track {
  const t: Track = { id: uid(), name: TYPE_NAME[type], type, color: COLORS[n % COLORS.length], vol: 0.8, pan: 0, mute: false, solo: false, fx: [], sends: [0, 0], clips: [], auto: {} }
  if (type === 'instrument') t.preset = 'piano'
  if (type === 'drums') t.kit = 'club'
  if (type === 'sampler') t.pads = Array.from({ length: 16 }, (_, i) => ({ name: 'Pad ' + (i + 1), start: 0, end: 1, pitch: 0, gain: 1, oneShot: true }))
  if (type === 'looper') { t.pack = 'nocturne'; t.cells = {} }
  return { ...t, ...o }
}
export function newProject(name = 'New project'): Project {
  return {
    id: uid(), name, bpm: 120, sig: [4, 4], key: 0, scale: 0, tracks: [], master: { name: 'Master', vol: 0.9, fx: [] },
    aux: [
      { name: 'Aux A', vol: 1, fx: [{ id: uid(), type: 'reverb', on: true, params: { mix: 100, decay: 2.2, pre: 20, tone: 6000 } }] },
      { name: 'Aux B', vol: 1, fx: [{ id: uid(), type: 'delay', on: true, params: { mix: 100, time: 3, fb: 35, pp: 1, tone: 5000 } }] }],
    loop: { on: false, a: 0, b: 16 }, lyrics: '', created: Date.now(), updated: Date.now()
  }
}
/** Kits and packs were renamed: projects saved with the old ids keep working. */
const RENAMED: Record<string, string> = { notturno: 'nocturne', periferia: 'outskirts', terrazza: 'rooftop', asfalto: 'asphalt', cortile: 'courtyard', industria: 'industrial', acustica: 'acoustic' }
export const currentIds = (t: Track): Track => ({ ...t, ...(t.kit && RENAMED[t.kit] ? { kit: RENAMED[t.kit] } : {}), ...(t.pack && RENAMED[t.pack] ? { pack: RENAMED[t.pack] } : {}) })
