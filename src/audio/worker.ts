import * as d from './dsp'
const fns: Record<string, (a: any[], prog: (p: number) => void) => unknown> = {
  transform: a => d.transform(a[0], a[1], a[2], a[3]), bpm: a => d.detectBpm(a[0], a[1]), notes: a => d.toNotes(a[0], a[1]),
  lufs: a => d.lufs(a[0], a[1]), split: (a, p) => d.split(a[0], a[1], p), match: a => d.matchTone(a[0], a[1], a[2])
}
self.onmessage = e => {
  const { id, fn, args } = e.data
  try { postMessage({ id, ok: fns[fn](args, p => postMessage({ id, prog: p })) }) } catch (err) { postMessage({ id, err: String(err) }) }
}
