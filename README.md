# FreeBand

Studio musicale nel browser: registrazione multitraccia, strumenti, batteria, sampler, looper, effetti, mix e mastering.
Gratis, senza account e senza server: progetti e audio restano nel browser (IndexedDB).

FreeBand è un progetto indipendente, non affiliato a BandLab. Codice, interfaccia, suoni e pattern sono originali.

## Avvio

```sh
npm install
npm run dev       # sviluppo
npm run build     # sito statico in dist/, pubblicabile su qualsiasi hosting HTTPS
npm test          # algoritmi, MIDI, importazione
npm run e2e       # prova nel browser (richiede Playwright con Chromium)
```

Il microfono funziona solo su `https://` o `localhost`. Chrome o Edge sono i browser consigliati; la tastiera MIDI richiede Web MIDI.

## Portare qui i progetti da BandLab

BandLab non offre un file di progetto riapribile, quindi si passa dagli stem.

1. In BandLab Studio: menu del progetto → **Download → Tracks**, formato WAV.
2. Per le parti MIDI: clic destro sulla regione → **Export Region → As MIDI**.
3. In FreeBand: **Importa da BandLab** e trascina gli zip. Ogni zip o cartella diventa un progetto.

I **preset** non si possono scaricare da BandLab. In **Porta i preset vocali** si ricostruiscono scrivendo la catena
(`Compressor: threshold -24, ratio 4`) oppure confrontando la stessa voce con e senza preset, da cui FreeBand stima EQ e compressione.
Il risultato si avvicina all'originale, non è identico.

## Struttura

| Percorso | Contenuto |
| --- | --- |
| `src/audio/engine.ts` | mixer, trasporto, registrazione, rendering offline |
| `src/audio/fx.ts`, `public/worklets.js` | effetti, preset, mastering |
| `src/audio/synth.ts`, `drums.ts`, `packs.ts` | strumenti, kit e pattern sintetizzati |
| `src/audio/dsp.ts` | time-stretch, BPM, separazione, LUFS, audio→MIDI |
| `src/migrate.ts`, `src/ui/Migrate.tsx` | importazione di stem e preset |
| `src/store.ts`, `src/db.ts` | stato, annulla/ripeti, archivio locale |
| `brand/` | logo |

## Limiti noti

- La separazione in parti usa maschere spettrali, non una rete neurale: è utile per esercitarsi, non per un remix pulito.
- Nessuna sincronizzazione fra dispositivi: per spostare un progetto si esporta il file `.freeband`.
- Cancellare i dati del sito elimina i progetti: conviene esportare copie di sicurezza.
