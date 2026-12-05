# Deploying HypeCast

Frontend on **Vercel** (static Vite build) and backend on **Render** (`hypecast.py`, unchanged).
Vercel forwards `/api/*` and `/audio/*` to Render, so the browser only ever talks to one origin.
That means no CORS changes are needed in the backend.

```
browser ──► your-app.vercel.app ──(rewrite /api, /audio)──► hypecast-api.onrender.com
                (client/dist)                                   (uvicorn hypecast:app)
```

> **Before you deploy, rotate your keys.** Make new Gemini, Deepgram and steering tokens,
> then put them only in the Render dashboard. Never commit them.

## 1. Backend on Render

1. In the Render dashboard, go to **New → Blueprint** and pick the `sako-13/hypecast` repo.
   Render reads `render.yaml`.
2. When it asks for the secret values, enter `GEMINI_API_KEY`, `DEEPGRAM_API_KEY`,
   `STEER_URL` and `STEER_TOKEN`.
3. Wait for the deploy to finish, then check:
   `https://hypecast-api.onrender.com/api/health` should return `"status":"ok","steering":true`.
4. If Render gave the service a different URL, change both destinations in
   `client/vercel.json` to that URL and push.

Plan notes:
- **Free** instances sleep after about 15 minutes idle. The first request then takes about a minute,
  and generated audio is lost on restart (it gets regenerated when needed).
  For a live demo, use **Starter** or open `/api/health` a few minutes beforehand.
- The start command is `uvicorn hypecast:app --host 0.0.0.0 --port $PORT`.
  This is the same app object that `python hypecast.py` runs, but bound to Render's port.

## 2. Frontend on Vercel

1. In the Vercel dashboard, go to **Add New → Project** and import `sako-13/hypecast`.
2. Set **Root Directory = `client`**. Vercel reads `client/vercel.json`, which sets
   framework Vite, `npm ci`, `npm run build`, output `dist`, and the rewrites.
3. You don't need any environment variables. Leave `VITE_API_BASE` unset so the app calls
   `/api` on its own origin.
4. Deploy, open the site and check that the top bar shows **API ONLINE**.

## Limits to know about

| Limit | Value | Effect |
| --- | --- | --- |
| Vercel proxy timeout | 120 s until the first response byte | Analysis normally takes 6–20 s. A slow Gemini retry could hit this, and the UI then shows Retry. |
| Upload size through the Vercel proxy | Not documented for external rewrites (Vercel Functions cap at 4.5 MB) | Clips under 4.5 MB are safest. If larger uploads fail, set `VITE_API_BASE` to the Render URL and add the Vercel domain to the backend's CORS `allow_origins`. |
| Backend input | MP4/WebM, ≤ 32 MB, ≤ 60 s | Checked in the browser before upload. |
| Steering gateway | Intermittent `502 engine error` | The UI keeps the analysis and offers "Retry from Steering vocal delivery". Takes that already succeeded are reused, so each retry finishes more of the work. |

## Local development (unchanged)

```bash
.venv/bin/python hypecast.py          # backend on :3001 (reads .env)
cd client && npm ci && npm run dev    # frontend on :5173, proxies /api and /audio
```

`npm run preview` serves the production build with the same proxy, which mirrors the Vercel setup.
The demo cache in `client/public/demo/` is git-ignored, so it never ships to Vercel.
