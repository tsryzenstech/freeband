# FreeBand

Studio musicale nel browser: registrazione multitraccia, strumenti, batteria, sampler, looper, effetti, mix e mastering.
Gratis e senza account obbligatorio: progetti e audio restano nel browser (IndexedDB).
Con il server incluso si aggiungono account, collaborazione, revisioni e sessioni live.

FreeBand è un progetto indipendente, non affiliato a BandLab. Codice, interfaccia, suoni e pattern sono originali.

## Avvio

```sh
npm install
npm run dev       # sviluppo
npm run build     # sito statico in dist/, pubblicabile su qualsiasi hosting HTTPS
npm test          # algoritmi, MIDI, importazione
npm run e2e       # prova nel browser (richiede Playwright con Chromium)
npm run e2e:collab # due persone che collaborano
```

Il microfono funziona solo su `https://` o `localhost`. Chrome o Edge sono i browser consigliati; la tastiera MIDI richiede Web MIDI.

## Account e collaborazione

`npm start` compila il sito e avvia il server (Node 22.13 o successivo, nessuna dipendenza) su `http://localhost:8787`.
Per lo sviluppo: `npm run server` in un terminale e `npm run dev` in un altro.

```sh
docker build -t freeband .
docker run -p 8787:8787 -v freeband-data:/data -e TRUST_PROXY=1 freeband
```

In rete serve HTTPS, altrimenti il browser blocca microfono e caricamento degli audio: metti davanti un proxy (Caddy, nginx…).
Per le sessioni live il proxy non deve accumulare le risposte `text/event-stream`.

| Variabile | Significato | Predefinito |
| --- | --- | --- |
| `PORT`, `HOST` | indirizzo di ascolto | `8787`, `0.0.0.0` |
| `DATA_DIR` | database e audio: **è la cartella da salvare nei backup** | `./data` |
| `TRUST_PROXY` | `1` solo dietro un proxy HTTPS: legge IP e protocollo reali | spento |
| `REGISTRATION` | `off` chiude le nuove iscrizioni | aperte |
| `QUOTA_MB`, `MAX_FILE_MB` | spazio per account e dimensione massima di un file | `5000`, `300` |

- **Revisioni**: ogni salvataggio è numerato, con autore, nota e tracce cambiate. Si può ascoltare, ripristinare o derivare un progetto nuovo.
- **Conflitti**: le tracce diverse si uniscono da sole; se due persone cambiano la stessa traccia restano entrambe le versioni.
- **Sessione live**: fino a 50 persone, modifiche sincronizzate per traccia. All'uscita dell'ultima persona diventa una revisione.
- **Password**: il server non invia email. Il recupero avviene con il codice mostrato alla registrazione.
- Un solo processo per database: le sessioni live vivono in memoria.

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
| `server/index.mjs` | account, permessi, revisioni, file, sessioni live |
| `src/cloud.ts`, `src/merge.ts`, `src/ui/Cloud.tsx` | sincronizzazione, fusione, interfaccia di collaborazione |
| `src/store.ts`, `src/db.ts` | stato, annulla/ripeti, archivio locale |
| `brand/` | logo |

## Limiti noti

- La separazione in parti usa maschere spettrali, non una rete neurale: è utile per esercitarsi, non per un remix pulito.
- I preset salvati restano sul dispositivo: per spostarli si esporta il file `.freepreset`.
- Cancellare i dati del sito elimina i progetti: conviene esportare copie di sicurezza.
