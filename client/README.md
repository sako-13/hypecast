# HypeCast — client

React + TypeScript + Vite dashboard for AI sports commentary.

```bash
cd client
npm install
npm run dev   # http://localhost:5173
```

`/api/*` is proxied to `http://localhost:3001` (the `server/` package). If the server
isn't running, the proxy returns a 503 and the UI offers a **mock data** preview.

## API contract used by the client (`src/lib/api.ts`)

- `POST /api/analyze` — multipart, field `video` → `{ segments: [{ id, start, end, text, emotion, intensity, event }] }`
- `POST /api/synthesize` — JSON `{ segments, mode: "steered" | "neutral" }` → `{ segments: [{ ...segment, audioUrl, duration }] }`

`intensity` may be 0–1, 0–10 or 0–100; the client normalizes it to 0–1.
`audioUrl` is played in sync with the video when the playhead enters each segment.

## Mock data

`src/lib/mock.ts` holds hand-written placeholder commentary. It is only loaded when the user
clicks **Preview UI with mock data**, and every view labels it as mock / not AI output.
