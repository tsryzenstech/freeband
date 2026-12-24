<p align="center"><img src="brand/logo-light-text.svg#gh-dark-mode-only" alt="FreeBand" width="300"><img src="brand/logo-dark-text.svg#gh-light-mode-only" alt="FreeBand" width="300"></p>

<p align="center"><b>The free alternative now that BandLab Studio is leaving the free plan.</b><br>
Record, produce, mix and collaborate in your browser. No subscription, no track paywall, no feed.</p>

![The FreeBand studio with the piano roll open](brand/studio.png)

From **January 22, 2027**, BandLab Studio [needs a Pro or Max membership](https://help.bandlab.com/hc/en-us/articles/63415042774553-An-update-to-BandLab-s-Free-Plan) to open, create or edit projects (the date can vary by region). FreeBand gives you a studio you can keep, and host yourself.

## What you get

- **Studio**: multitrack recording with takes, piano roll, step sequencer, sampler, looper, 25 synth instruments, automation, mixer
- **Sound**: vocal effects and presets, AutoPitch-style tuning, mastering, export to WAV, MP3, stems and MIDI
- **Tools**: stem separation, audio to MIDI, time-stretch, tempo detection, idea generator, tuner
- **Together**: accounts, invites, bands, numbered revisions with automatic merging, comments, live sessions for up to 50 people
- **Yours**: works offline and without an account. Projects stay on your device unless you share them

## Quick start

You need Node 22.13 or newer.

```sh
npm install
npm start        # http://localhost:8787
```

## Move from BandLab

1. On BandLab, use **Download → Tracks** (WAV) for each project you want to keep. BandLab says stems stay downloadable from your Library after the change.
2. In FreeBand, click **Import from BandLab** and pick the folder you saved them in.

Every zip, folder or set of matching stems becomes a project, with its tempo detected. In Chrome and Edge, FreeBand remembers the folder: from then on, one click imports whatever is new.

BandLab has no public API and no project file to download, so FreeBand works from its exports. That means effects are baked into the stems. Vocal presets can't be downloaded either: **Bring vocal presets** rebuilds them from their values, or estimates EQ and compression from a before/after recording.

## Host it

```sh
docker build -t freeband .
docker run -d -p 8787:8787 -v freeband-data:/data -e TRUST_PROXY=1 -e PUBLIC_URL=https://studio.example.com freeband
```

Put an HTTPS proxy in front of it. Browsers block the microphone without HTTPS. With [Caddy](https://caddyserver.com), the whole config is:

```
studio.example.com {
  reverse_proxy localhost:8787
}
```

Keep port 8787 closed to the internet, so nobody can go around the proxy.

Only need the solo studio? `npm run build` creates a static site in `dist/` that any static host can serve.

| Variable | What it does | Default |
| --- | --- | --- |
| `PUBLIC_URL` | Your site's address, used to check passkeys | from the request |
| `TRUST_PROXY` | Set to `1` only behind an HTTPS proxy | off |
| `DATA_DIR` | Database, audio and `secret.key` | `./data` |
| `SECRET_KEY` | Replaces `secret.key`, to keep it away from the data | generated |
| `REGISTRATION` | `off` closes sign-ups | open |
| `CHECK_BREACHES` | `1` checks new passwords against Have I Been Pwned (sends 5 characters of a hash) | off |
| `QUOTA_MB`, `MAX_FILE_MB` | Storage per account, size per file | `5000`, `300` |
| `PORT`, `HOST` | Where the server listens | `8787`, `0.0.0.0` |

**Back up `DATA_DIR` including `secret.key`.** Without that key nobody can log in with a password. Run one server process per database.

## Security

- Passkeys, and two-step verification with single-use backup codes
- Passwords hashed with scrypt and a key kept outside the database; weak ones are refused
- Sessions you can see and revoke, stored only as hashes, in HttpOnly SameSite=Strict cookies
- Password asked again for sensitive changes, limits on guessing, and an activity log
- Strict content security policy, HTTPS enforcement behind the proxy, access checked on every project and file

The server sends no email, so the recovery code shown at sign-up is the only way to reset a forgotten password. This code hasn't had an independent security audit.

## Develop

```sh
npm run server      # API on 8787
npm run dev         # app with live reload
npm test            # audio, merging, import, server and accounts
npm run e2e         # studio in a real browser (needs Playwright)
npm run e2e:collab  # several people working together
```

| Path | What's inside |
| --- | --- |
| `src/audio/` | engine, effects, instruments, analysis, export |
| `src/ui/` | interface |
| `src/sync.ts` | BandLab import |
| `src/cloud.ts`, `src/merge.ts` | collaboration and merging |
| `server/` | accounts, permissions, revisions, files, live sessions |

## Good to know

- Chrome and Edge work best. MIDI keyboards need Web MIDI.
- Stem separation uses spectral masks, not a neural network. It's good for practice, not for clean remixes.
- Clearing your browser's site data deletes projects that aren't in an account. Export a backup now and then.

FreeBand is independent and not affiliated with BandLab. Its code, interface, sounds and patterns are original.
