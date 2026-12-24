import type { Chs } from './dsp'
let w: Worker | undefined, n = 0
const wait = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; prog?: (p: number) => void }>()
export function work<T>(fn: string, args: unknown[], prog?: (p: number) => void): Promise<T> {
  if (!w) {
    w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = e => { const j = wait.get(e.data.id); if (!j) return; if ('prog' in e.data) return j.prog?.(e.data.prog); wait.delete(e.data.id); 'err' in e.data ? j.rej(new Error(e.data.err)) : j.res(e.data.ok) }
  }
  return new Promise((res, rej) => { wait.set(++n, { res, rej, prog }); w!.postMessage({ id: n, fn, args }) })
}
export const chans = (b: AudioBuffer): Chs => Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i))
export function toBuffer(c: BaseAudioContext, chs: Chs, sr: number) { const b = c.createBuffer(chs.length, Math.max(1, chs[0].length), sr); chs.forEach((x, i) => b.copyToChannel(x as Float32Array<ArrayBuffer>, i)); return b }
