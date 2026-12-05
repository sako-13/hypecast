# HypeCast — client

React + TypeScript + Vite dashboard for AI sports commentary.

```bash
cd client
npm install
npm run dev   # http://localhost:5173
```

`/api/*` and `/audio/*` are proxied to `http://localhost:3001` (`hypecast.py`). If the server isn't
running, the proxy returns a 503 and the UI shows a retryable error.

## API contract used by the client (`src/lib/api.ts`)

- `POST /api/analyze` — multipart, field `video` → `{ segments: [{ id, start, end, text, emotion, intensity, event }] }`
- `POST /api/synthesize` — JSON `{ segments, mode: "steered" | "neutral" }` → `{ segments: [{ ...segment, audioUrl, duration }] }`

`intensity` is an integer percentage on the wire. The client converts it to 0–1 for display and back to a percentage for requests.
`audioUrl` is played in sync with the video when the playhead enters each segment.

## Generation pipeline

| Stage shown | What actually happens |
| --- | --- |
| Analyzing gameplay | `POST /api/analyze`: real upload progress, then waiting for the server |
| Writing commentary | Marked done when segments arrive (they come back in the same analyze response) |
| Steering vocal delivery | `POST /api/synthesize` for `steered` and `neutral`, in parallel |
| Fitting long calls | When either take overruns, `POST /api/fit` shortens the shared script. Both takes are synthesized again. |
| Preparing broadcast | Every audio clip is fetched and buffered (live count) |

When something fails, the UI shows the stage that failed, the server's error message, and a **Retry** button that restarts from that stage, so a synthesis failure doesn't upload the clip again. If only the neutral track fails, steered playback still works and a **Retry neutral** button appears.

Emotion tags accept HypeCast labels (`calm`, `analytical`, `anticipation`, `excited`, `explosive`, `surprised`, `disappointed`) and Deepgram steering dial names (`elated`, `amazed`, `serene`, ...), mapped in `src/lib/emotions.ts`. A tag always shows the exact label the backend sent.

## Synchronized playback engine (`src/lib/engine.ts`)

The video is the master clock. Each frame, the engine works out which commentary clip should be audible from `video.currentTime` alone:

- One segment is active at a time, so clips never overlap or repeat. Each segment owns the window `[start, end)`.
- The audio offset is `video.currentTime - segment.start`, so seeking into a segment starts its clip mid-line. Drift over 0.3 s is corrected.
- A clip that runs past its window fades out over the last 180 ms and stops at its declared end.
- When the video pauses, seeks, stalls or ends, the commentary pauses too. Play and restart pick it back up at the right place.
- Every clip for both modes is fetched into memory (a blob URL) before playback, so seeking works even if the server ignores HTTP Range requests. Switching A/B swaps tracks without moving the video.

In dev, `window.__hypecast.debug()` shows which audio elements are playing and where.
