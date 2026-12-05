# HypeCast

HypeCast turns a short sports clip into timed play-by-play and lets a viewer switch between neutral and emotionally directed readings of the same script.

## Architecture

The React/Vite client uploads a clip to the Python Starlette API. PyAV verifies its format and duration. Gemini watches the clip and returns ordered commentary windows. The backend sends each line to the experimental Deepgram steering gateway, wraps the raw samples in mono 24 kHz PCM16 WAV files, and serves them under `/audio/`. The video clock controls playback in both modes.

Neutral uses the configured voice, an empty dial map and default pace. Steered delivery selects up to two emotion dials advertised by the gateway and sets its supported `pace` parameter. Anticipation blends curiosity with excitement, a reversal uses amazement, and a celebration uses elation and enthusiasm. Nearby calls carry energy and tempo forward. Both takes start from a fresh voice context and preserve the provider's audio samples. The timeline visualizes the script's intended intensity.

## Install and start

Use Python 3.12 or 3.13. From the repository root:

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
test -f .env || cp .env.example .env
```

Fill in the local `.env`. Keep all provider credentials on the backend.

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Required for video analysis and shortening overlong lines. |
| `STEER_URL` | Required for voice discovery and both synthesis modes. Use the event gateway base URL. |
| `STEER_TOKEN` | Required bearer token for that gateway. |
| `GEMINI_MODEL` | Optional override. Defaults to `gemini-3.5-flash`. |
| `HYPECAST_VOICE` | Optional override. Defaults to `flux-kit-en`; the gateway must advertise the voice. |

The separate starter agents below also use `DEEPGRAM_API_KEY`. The HypeCast comparison uses the steering gateway for both modes.

```sh
.venv/bin/python hypecast.py
```

In a second terminal, run `cd client && npm ci && npm run dev`. Open **http://localhost:5173**. Vite forwards both `/api` and `/audio` to **http://127.0.0.1:3001**. Direct browser requests from localhost or 127.0.0.1 on port 5173 are allowed by CORS.

## API and integration

| Endpoint | Request | Successful response |
| --- | --- | --- |
| `GET /api/health` | No body | `status`, `steering`, `geminiConfigured`, `voice`, `model`. |
| `POST /api/analyze` | Multipart file field `video`; MP4 or WebM, up to 32 MiB and 60 seconds | `{"segments":[...]}`. Empty means no discernible gameplay. |
| `POST /api/synthesize` | JSON with the analyzed `segments` and `mode` set to `neutral` or `steered` | Same segments, each with `audioUrl` and measured `duration` in seconds. |
| `POST /api/fit` | JSON with original seven-field `segments` and `overruns`, mapping affected IDs to their longest measured duration across both takes | Analyze-shaped response with shorter text for affected calls. |
| `GET /audio/{filename}.wav` | Relative URL from synthesis | WAV bytes. |

Times are seconds from clip start. Segment IDs are strings and intensity is an integer from 0 to 100 on the wire. Example analysis segment from the archery clip:

```json
{"id":"seg_01","start":0.0,"end":3.0,"text":"Two archers prepare on the line.","emotion":"calm","intensity":20,"event":"archers preparing"}
```

Example synthesis response from a live single-line test:

```json
{"segments":[{"id":"1","start":0.0,"end":4.0,"text":"He sends it straight down the middle!","emotion":"calm","intensity":20,"event":"Shot","audioUrl":"/audio/7940737fe91445b68b1010cd9901beb65c08f7f76cc2b788d3a71dd016667f86.wav","duration":1.74}]}
```

Use the URL returned by your server. Generated WAVs stay on the machine that synthesized them.

```sh
api=http://127.0.0.1:3001
curl -fsS "$api/api/health"
curl -fsS -F 'video=@clip.mp4;type=video/mp4' "$api/api/analyze" > timeline.json
for mode in neutral steered; do
  jq --arg mode "$mode" '. + {$mode}' timeline.json |
    curl -fsS -H 'Content-Type: application/json' --data-binary @- "$api/api/synthesize" > "$mode.json"
done
curl -fsS "$api$(jq -r '.segments[0].audioUrl' steered.json)" -o first-steered.wav
```

Person A should analyze once, submit the identical script for both modes, and preload the returned audio URLs. If a take exceeds its window, submit the maximum duration for each late ID to `/api/fit` once, then synthesize both modes from the revised script. Start each WAV at `start`, seek relative to that time, and stop at `end`. The included client handles this flow. Check HTTP status before reading the body. API failures return `{"error":"message"}`. The [integration guide](HYPECAST_HANDOFF.txt) includes the timing repair example and rehearsal steps.

## Verification and limits

- The running backend reported healthy gateway discovery and Gemini configuration. Gemini analyzed a real 10-second archery MP4 into four commentary windows.
- Three live steered readings of “He sends it straight down the middle!” returned HTTP 200. Downloaded WAV frame counts confirmed 1.74 seconds for calm, 1.77 for anticipation and 1.04 for celebration.
- The isolated contract test covers upload, analysis, neutral and steered requests, identical text and voice, duration, static audio downloads, timing repair and cache reuse. Run `.venv/bin/python -m unittest discover -s tests -v`.
- CORS preflights passed for both supported frontend origins. Cached WAV requests with the frontend origin returned HTTP 200 and the matching allow-origin header.
- The experimental gateway returned intermittent 502s during neutral and multi-segment synthesis. A healthy discovery response alone cannot guarantee a complete live broadcast. The backend bounds concurrency at two requests per process and caches successful WAVs for retry. A shortened take can still exceed its window and the player cuts it off at the declared end.
- Registry access prevented a clean frontend dependency installation during final verification. Production build and browser playback remain unverified.
- To produce the standalone three-style sample, run `.venv/bin/python demo_styles.py` with provider access. The output goes to `out/style-demo/`.

## Included voice-agent starters


Two small starters for voice agents on Deepgram, with voices you can **steer**: excited, sarcastic,
whispering, an Irish accent, a cowboy.

## Get your keys

| Step | What | Get it at | Put it in `.env` as |
| --- | --- | --- | --- |
| 1 | Speech-to-text key | [console.deepgram.com](https://console.deepgram.com) | `DEEPGRAM_API_KEY` |
| 2 | LLM key: pick one | [console.groq.com](https://console.groq.com) or [aistudio.google.com](https://aistudio.google.com) | `GROQ_API_KEY` or `GEMINI_API_KEY` |
| 3 | TTS steering token (your name and the event password) | [intern-steer.deepgram.com/claim](https://intern-steer.deepgram.com/claim) | `STEER_URL` and `STEER_TOKEN` |

Starter repo: [github.com/deepgram/agent-to-agent-basic](https://github.com/deepgram/agent-to-agent-basic)

## The starters

| Starter | What it does | Run | Open |
| --- | --- | --- | --- |
| **Voice agent** | You talk to one agent. It picks an emotion for each sentence and its voice acts it out. | `voice_agent.py` | <http://localhost:7860> |
| **Agent to agent** | Two agents talk a topic through (by default: launch on Friday, or test for another week?). You can type a twist mid-scene. | `agent_to_agent.py` | <http://localhost:7861> |

Each starter is one short Python file, plus a page that shows what's happening as it happens. Copy one and make it yours.

## Quick start

You need Python 3.12 or 3.13, Chrome and the keys above.

```bash
cp .env.example .env      # paste in your keys
uv sync
uv run voice_agent.py     # or: uv run agent_to_agent.py
```

No uv? `python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt`, then `python voice_agent.py`.

**Steering (step 3) is optional.** Without it you get plain voices. The terminal and the page both show whether steering is on. Everything else about steering is in [STEERING.md](STEERING.md).

## Barge-in

- **Voice agent: off by default.** You take turns: while the agent talks, the mic is muted, so on laptop speakers it can't hear itself and cut itself off. Pausing mid-sentence is fine: if you carry on before it speaks, it drops that reply and keeps listening. Wearing headphones? Set `BARGE_IN = True` in [voice_agent.py](voice_agent.py) and it stops as soon as you talk.
- **Agent to agent: none.** The agents take strict turns and never talk over each other. There's no mic, so you can't interrupt them. A twist you type goes into the next line they write, and the stop button ends the scene.

## How it works

The LLM starts every sentence with an emotion tag, and steering TTS performs it:

```
LLM:   [excited] Oh, I love that idea! [skeptical 0.6] But will it actually work?
         → ("Oh, I love that idea!", {"excited": 0.8})        → POST /speak → audio
         → ("But will it actually work?", {"skeptical": 0.6}) → POST /speak → audio
```

Each sentence goes to TTS as soon as it's complete, so the agent starts talking before the LLM finishes.

- **Voice agent:** Flux STT → LLM → steering TTS → playback.
- **Agent to agent:** each agent is a system prompt and a voice. While one agent speaks, the next is already writing its line, so there are no gaps.

On the page:
- The orb's color shows the current emotion.
- The pipeline lights up the stage that's working and shows its timing.
- The ribbon adds one tile per sentence, colored by its emotion. Hover over a tile to read the sentence.

## Make it yours

The settings are at the top of each starter file. After editing `web/`, reload the page; after editing a `.py` file, restart the server.

| To change | Edit |
| --- | --- |
| Name, personality, greeting | `NAME`, `PERSONA`, `GREETING` in [voice_agent.py](voice_agent.py) |
| Let people interrupt the agent (use headphones) | `BARGE_IN = True` in [voice_agent.py](voice_agent.py) |
| The agents, topic, number of turns | `AGENTS`, `TOPIC`, `TURNS` in [agent_to_agent.py](agent_to_agent.py) |
| Voice (there are 50) | `VOICE`, or `Agent(..., voice=...)`. The list is in [STEERING.md](STEERING.md#9-full-reference-the-exact-rules) |
| An accent or character that's always on | `BASE_DIALS`, e.g. `{"accent_scotland": 0.7}` or `{"cowboy": 0.6}` |
| What the LLM is told about emotions | `emotion_rules()` in [kit/llm.py](kit/llm.py) |
| Another model, or OpenAI | `LLM_MODEL` in `.env`, or `OPENAI_API_KEY` (plus `OPENAI_BASE_URL` for any OpenAI-compatible server) |
| Emotion emoji and colors | [web/shared/look.js](web/shared/look.js) |

Some ideas:
- Let the agents hear you by giving `AgentToAgent` the `Ears` from `voice_agent.py`.
- Give the voice agent tools.
- Teach the LLM steering's `[[pause=0.5]]` markup ([STEERING.md](STEERING.md#inline-markup-in-the-raw-api)).

## Files

```
voice_agent.py      the voice agent
agent_to_agent.py   two agents talking
kit/                shared plumbing
  stt.py            Flux STT: you started talking, what you said, your turn ended
  llm.py            streams the LLM and splits it into (sentence, dials)
  tts.py            steering TTS, or plain Flux TTS when steering is off
  speaker.py        plays audio at real-time speed and keeps page events in sync with it
  app.py            web server: serves web/, one tab at a time on /ws
web/                the two pages, and shared/ (mic, playback, orb, pipeline, ribbon)
```

## Events

One WebSocket (`/ws`) carries audio as binary and events as JSON. `speak` and `turn_done` arrive when you hear them, not when they're generated.

| Event | Meaning |
| --- | --- |
| `ready` | You connected; carries the agents, voices, LLM and steering status |
| `user_start` / `user_partial` / `user_end` | You started talking / what you've said so far / you finished |
| `interrupted` | The voice agent was cut off: you typed, or talked over it with `BARGE_IN` on |
| `thinking` / `llm_first` / `llm_done` | The LLM started / wrote its first sentence (`ms`) / finished |
| `sentence` | A sentence and its `dials` |
| `tts` / `tts_audio` | A TTS request went out / its first audio came back (`ms`) |
| `speak` / `turn_done` | A sentence starts playing / the turn finished |
| `note` / `stopped` / `finished` | Agent to agent: your twist arrived / you pressed stop / the scene ended |
| `error` | Something failed |

The page sends mic audio as binary, `text` (a message to the voice agent, or a twist for agent to agent), and `start` / `stop` (agent to agent).

## Troubleshooting

- **The voice agent keeps cutting itself off:** `BARGE_IN = True` on speakers lets the mic hear the agent. Use headphones, or set it back to `False`.
- **"Steering OFF":** check `STEER_URL` and `STEER_TOKEN` in `.env`. Everything still works, with plain voices.
- **"another tab took over":** only one tab can be connected at a time.
- **No sound:** use Chrome on localhost, and click the page first.
- **429 errors:** both starters share one steering token, which allows 2 requests at a time. Run one starter at a time.
