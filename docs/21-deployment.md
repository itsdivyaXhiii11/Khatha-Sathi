# 21 — Deployment: frontend, backend, database

Three separate pieces. Only the first needs one click from the repo owner.

## 1. Frontend (Vercel) — one authorization click, then automatic

`vercel.json` is committed (`npm run build` → `dist/`). The deploy has been
blocked until now only on **Vercel authorization for the repo owner's team**
(the red Vercel check on every PR says exactly this). To unblock:

1. Open the failed Vercel check link on any PR (or vercel.com → Add New →
   Project → import `Shravyabharadwaj06/Khatha-Sathi`).
2. Approve the GitHub authorization for the `shravyabharadwaj06` team.
3. Deploy. `dist/index.html` (app), `/landing.html`, `/ledger.html` are
   served; `/` and the hash routes work as-is.

No code change is needed from this side. Docker alternative (root
`Dockerfile` + nginx) works today without Vercel: `docker compose up`.

## 2. Backend — Chotu voice service (`services/chotu/`)

Local (default, recommended today):

```bash
./scripts/setup-chotu.sh            # light deps; CHOTU_WITH_VOICE_AUTH=1 for full
./scripts/start-chotu.sh            # 127.0.0.1:8790
```

Hosted (any container host):

```bash
docker build -t chotu-service services/chotu
docker run -p 8790:8790 --env-file .local/chotu/.env \
  -e CHOTU_HOST=0.0.0.0 \
  -e CHOTU_CORS_ORIGINS=https://YOUR-FRONTEND-DOMAIN \
  chotu-service
```

Set the deployed frontend's `chotuEndpoint` (Settings → Chotu) to that URL.
**Security:** this service has no auth and spends your Groq/Gnani keys.
Keep it on localhost/LAN, or put auth/reverse-proxy protection in front
before any public exposure. `CHOTU_CORS_ORIGINS` is an exact allowlist —
never `*`.

The credit-intelligence backend (`backend/`, `/data/chotu.db` SQLite) deploys
via its existing `backend/Dockerfile` the same way.

## 3. Database — there is no server database, by design

The khata ledger lives **on the shopkeeper's device** (IndexedDB,
PIN-encrypted at rest when a PIN is set). That is a feature for this
product (works offline, data never leaves the device unasked), not a
missing deploy step:

- Backup/restore and device-to-device sync move the database as encrypted
  files the shopkeeper controls (Settings → Backup / Sync).
- A hosted multi-device database is future work; `lib/sync.js` defines the
  append-only merge contract it would implement (fast-forward only,
  diverged chains refuse rather than rewrite).

## Voice model status

- Groq chat + Gnani STT/TTS: working (keys in `.local/chotu/.env`).
- ECAPA speaker verification: first use downloads the checkpoint into
  `.local/chotu/pretrained_models/` (one-time, needs network), then runs
  fully offline. Enrol with ≥3 owner samples (Chotu screen → Enroll voice,
  or `POST /api/voice/enroll`).
- Local wake-word model (`wake_word: false` in health): the offline model
  file is not present; browser “Hey Chotu” (Chrome speech) is the working
  wake path today.
