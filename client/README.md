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

## Synchronized playback engine (`src/lib/engine.ts`)

The video is the master clock. Each frame, the engine works out which commentary clip should be audible from `video.currentTime` alone:

- One segment is active at a time, so clips never overlap or repeat. Each segment owns the window `[start, nextSegment.start)`.
- The audio offset is `video.currentTime - segment.start`, so seeking into a segment starts its clip mid-line. Drift over 0.3 s is corrected.
- A clip that runs past its window fades out over the last 180 ms and stops before the next segment starts.
- When the video pauses, seeks, stalls or ends, the commentary pauses too. Play and restart pick it back up at the right place.
- Every clip for both modes is preloaded (`preload="auto"`, waiting for `canplaythrough`). Switching A/B swaps tracks without moving the video.

**Test it without the backend:** load a clip, click Generate, then click *Preview with mock data + test tones*. This builds synthetic beep WAVs in the browser. Their pitch and pip rate follow intensity, and segment 4 is deliberately too long so you can hear the cutoff. In dev, `window.__hypecast.debug()` shows which audio elements are playing.
