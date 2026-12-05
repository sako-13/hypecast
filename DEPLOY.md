# Deploying HypeCast on Vercel

You deploy one Vercel project from the **repo root**. It holds two things:

- the **frontend**: the Vite build of `client/`, served as static files
- the **backend**: `hypecast.py` running as a Python function at `api/index.py`

`vercel.json` rewrites `/api/*` and `/audio/*` to that function, so everything runs on one origin.
You don't need Render or any other host.

```
browser ──► your-app.vercel.app ─┬─ static: client/dist
                                 └─ /api/*, /audio/* ──► api/index.py (Starlette app from hypecast.py)
```

## What's different on Vercel

When `VERCEL=1` is set (Vercel sets it automatically), `hypecast.py` changes two things:

- **Audio storage:** WAVs are cached in `/tmp/hypecast-audio`, because the deployment itself is read-only.
- **Audio delivery:** `audioUrl` is an inline `data:audio/wav;base64,…` URL instead of `/audio/<hash>.wav`.
  Serverless instances don't share disk, so a later `GET /audio/...` could land on an instance that doesn't have the file.

Running it locally (`python hypecast.py`) behaves exactly as before.
To try Vercel mode locally, run `VERCEL=1 .venv/bin/uvicorn api.index:app --port 10000`.

## Steps

> **Rotate your keys first.** Make new Gemini, Deepgram and steering tokens. Parts of the old ones were exposed.

1. In the Vercel dashboard, go to **Add New → Project** and import `sako-13/hypecast`.
   Keep **Root Directory = repo root** (not `client`).
2. Under **Environment Variables**, add these (Production + Preview):

   | Name | Value |
   | --- | --- |
   | `GEMINI_API_KEY` | your new key |
   | `DEEPGRAM_API_KEY` | your new key |
   | `STEER_URL` | from intern-steer.deepgram.com/claim |
   | `STEER_TOKEN` | from the same page |
   | `GEMINI_MODEL` | `gemini-3.5-flash` |
   | `HYPECAST_VOICE` | `flux-kit-en` |
   | `VERCEL_SUPPORT_LARGE_REQUEST_BODY` | `1` (raises the upload limit from 4.5 MB to 20 MiB; this is a Vercel public beta) |

3. Click **Deploy**. Then open `https://<your-app>.vercel.app/api/health`.
   It should return `"status":"ok","steering":true`. The site's top bar should show **API ONLINE**.

If you deploy from the CLI instead, run `npx vercel` then `npx vercel --prod` from the repo root.
`.vercelignore` keeps `.env`, `.venv`, `out/` and the local demo clips from being uploaded.

## Limits

| Limit | Value | Effect |
| --- | --- | --- |
| Function duration | `maxDuration: 300` in `vercel.json` | Analysis normally takes 6–20 s. Gemini's worst case is 2 × 75 s. If your plan caps duration lower, lower this value. |
| Upload size | 4.5 MB, or 20 MiB with `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` | Clips above the cap get HTTP 413. The backend's own limit is 32 MB / 60 s. |
| Response size | 4.5 MB | Inline audio is about 64 KB per second of speech, so 60 s of commentary is about 3.8 MB. |
| In-memory caches | Per instance | Analysis and WAV caches reset on cold starts, so repeat runs may call Gemini and Deepgram again. |
| Upstream | Gemini 502/503 and steering `502 engine error` happen intermittently | The UI shows the failed stage with **Retry**. Takes that already succeeded are reused. |

## Local development (unchanged)

```bash
.venv/bin/python hypecast.py          # backend on :3001 (reads .env)
cd client && npm ci && npm run dev    # frontend on :5173, proxies /api and /audio
```
