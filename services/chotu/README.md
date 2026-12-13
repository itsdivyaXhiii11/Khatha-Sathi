# Chotu local service

This directory contains the source for the optional local Chotu companion. It is loaded only when
the shopkeeper enables Chotu in the app. The service runs on `127.0.0.1:8790`.

Private assets are **not** in this directory:

- secrets: `.local/chotu/.env`
- model: `.local/chotu/pretrained_models/`
- voice profile and recordings: `.local/chotu/voice_auth/`
- virtual environment: `.local/chotu/.venv/`

Setup and usage: [`docs/17-chotu-local.md`](../../docs/17-chotu-local.md).

```bash
./scripts/setup-chotu.sh
./scripts/start-chotu.sh
```

The React client is in `src/app/screens/Chotu.jsx`, with the loopback API in
`src/app/lib/chotu.js`.
