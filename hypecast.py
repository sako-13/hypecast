"""HypeCast API. Run with .venv/bin/python hypecast.py."""
import asyncio
import base64
import hashlib
import io
import json
import logging
import math
import os
import re
import tempfile
import time
import wave
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import httpx
import certifi

# aiohttp creates its default TLS context at import time.
os.environ.setdefault("SSL_CERT_FILE", certifi.where())

import aiohttp
import av
from dotenv import load_dotenv
from google import genai
from google.genai import types, errors
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.formparsers import MultiPartException, MultiPartParser
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from kit.tts import Tts, SAMPLE_RATE

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")
# On Vercel (VERCEL=1) the deployment is read-only and instances don't share disk:
# keep WAVs in /tmp as a per-instance cache and return them inline as data: URLs.
ON_VERCEL = bool(os.getenv("VERCEL"))
INLINE_AUDIO = ON_VERCEL or os.getenv("HYPECAST_INLINE_AUDIO") == "1"
AUDIO = Path(os.getenv("HYPECAST_AUDIO_DIR") or ("/tmp/hypecast-audio" if ON_VERCEL else ROOT / "out" / "audio"))
AUDIO.mkdir(parents=True, exist_ok=True)
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
VOICE = os.getenv("HYPECAST_VOICE", "flux-kit-en")
MAX_VIDEO = 32 * 1024 * 1024
log = logging.getLogger("uvicorn.error")

class Segment(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, str_strip_whitespace=True)
    id: str = Field(min_length=1, max_length=40)
    start: float = Field(ge=0, lt=60)
    end: float = Field(gt=0, le=60)
    text: str = Field(min_length=1, max_length=600)
    emotion: Literal["calm", "anticipation", "urgent", "celebration", "disappointed", "aftermath", "analytical", "surprised"]
    intensity: int = Field(ge=0, le=100)
    event: str = Field(min_length=1, max_length=80)

    @model_validator(mode="after")
    def check_window(self):
        if self.end <= self.start or any(c in self.text for c in "[]"):
            raise ValueError("Invalid window or bracketed speech direction")
        return self

class Timeline(BaseModel):
    model_config = ConfigDict(extra="forbid")
    segments: list[Segment] = Field(max_length=24)

    @model_validator(mode="after")
    def check_order(self):
        if len({s.id for s in self.segments}) != len(self.segments):
            raise ValueError("Duplicate segment id")
        if any(a.end > b.start for a, b in zip(self.segments, self.segments[1:])):
            raise ValueError("Segments must be chronological and non-overlapping")
        return self

class Synthesis(Timeline):
    mode: Literal["steered", "neutral"]

PROMPT = """Watch the actual sports clip as an elite play-by-play broadcaster and vocal director.
Return chronological, nonoverlapping windows in seconds from the first frame. Use unique string ids.
Speak only about visible action. Follow possession, buildup, attacks, chances, outcomes and recovery.
Start each reaction only AFTER the evidence appears. Never guess a name, team, score or unseen outcome.
Let quiet moments breathe. Aim for 4–7 segments in 20 seconds, fewer for shorter clips.
Each text is ONE short spoken sentence, at most two words per available second. A 3-second window should have 3 to 6 words. No tags or directions.
Plan one arc across adjacent windows: establish the play, lean into a developing chance,
accelerate on the decisive action, then release into celebration or disappointment and settle.
For an unexpected reversal use surprised. Let uneventful clips stay restrained.
Use concrete verbs; omit filler, repeated setup and predictions. Event is a concise description. Use calm/analytical around 20, anticipation 45, urgent 70,
celebration up to 100 only for a clear highlight, disappointed for misses, aftermath around 50.
Return empty segments for clips with no discernible gameplay."""

def inspect_video(data, mime):
    try:
        with av.open(io.BytesIO(data)) as video:
            expected = "mp4" if mime == "video/mp4" else "webm"
            if expected not in video.format.name.split(",") or not video.streams.video:
                raise ValueError()
            stream = video.streams.video[0]
            if stream.width * stream.height > 4096 * 2160:
                raise ValueError()
            frames = video.decode(stream)
            next(frames)
            duration = video.duration / av.time_base if video.duration else None
            if duration is None:  # Some browser-recorded WebMs omit container duration.
                duration = 0
                for i, frame in enumerate(frames):
                    if i > 6000 or frame.time is None or frame.time > 60:
                        raise ValueError()
                    duration = float(frame.time)
                duration += 1 / float(stream.average_rate or 30)
            if not math.isfinite(duration) or not 0 < duration <= 60:
                raise ValueError()
            return duration
    except (av.FFmpegError, ValueError, StopIteration, OverflowError):
        raise HTTPException(422, "Expected a decodable MP4 or WebM of at most 60 seconds")

async def read_video(request):
    if request.headers.get("content-type","").split(";")[0] != "multipart/form-data":
        raise HTTPException(415, "Use multipart/form-data with field video")
    async def limited():
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > MAX_VIDEO + 65536:
                raise MultiPartException("Upload exceeds 32 MiB")
            yield chunk
    try:
        form = await MultiPartParser(request.headers, limited(), max_files=1, max_fields=0).parse()
    except MultiPartException as exc:
        raise HTTPException(413 if "32 MiB" in exc.message else 400, exc.message)
    try:
        file = form.get("video")
        if not file or not hasattr(file, "read"):
            raise HTTPException(400, "Missing video file")
        mime = file.content_type
        if mime not in ("video/mp4", "video/webm"):
            raise HTTPException(415, "Supported types are video/mp4 and video/webm")
        if file.size > MAX_VIDEO:
            raise HTTPException(413, "Upload exceeds 32 MiB")
        return await file.read(), mime
    finally:
        await form.close()

async def analyze(request):
    state = request.app.state
    if not state.gemini:
        raise HTTPException(503, "GEMINI_API_KEY is missing")
    data, mime = await read_video(request)
    key = (mime, hashlib.sha256(data).digest())
    if key in state.analyses:
        state.analyses.move_to_end(key)
        return JSONResponse(state.analyses[key])
    duration = await asyncio.to_thread(inspect_video, data, mime)
    prompt = PROMPT + f" The clip ends at {math.floor(duration*100)/100} seconds."
    for _ in range(2):
        async with asyncio.timeout(75):
            response = await state.gemini.models.generate_content(
                model=MODEL, contents=[types.Part.from_bytes(data=data, mime_type=mime), prompt],
                config=types.GenerateContentConfig(response_mime_type="application/json",
                                                   response_json_schema=Timeline.model_json_schema()))
        try:
            timeline = Timeline.model_validate_json(response.text or "")
            if any(s.end > duration + 0.001 for s in timeline.segments):
                raise ValueError("window exceeds clip length")
            for s in timeline.segments:
                if len(s.text.split()) > max(1, math.floor(2 * (s.end - s.start) + 1e-6)):
                    raise ValueError(f"{s.id} has too many words for its window")
            result = timeline.model_dump()
            state.analyses[key] = result
            if len(state.analyses) > 16:
                state.analyses.popitem(last=False)
            return JSONResponse(result)
        except ValueError as exc:
            prompt += f" Previous issue: {str(exc)[:240]}. Correct your output: respect the exact clip length, allowed fields and window order. Shorten each line to fit the window word budget."
    raise HTTPException(502, "Gemini returned an invalid commentary timeline")

# Two emotion dials and a target pace for each play-by-play beat.
PROFILES = {
    "calm": ("serene", "confident", 0.96),
    "analytical": ("confident", "enunciate", 0.98),
    "anticipation": ("curious", "excited", 1.10),
    "urgent": ("excited", "enunciate", 1.23),
    "surprised": ("amazed", "excited", 1.14),
    "celebration": ("elated", "enthusiastic", 1.18),
    "disappointed": ("frustrated", "sympathetic", 0.93),
    "aftermath": ("serene", "enunciate", 0.97),
}


def performance_plan(segments, mode, tts):
    plan = []
    previous = None
    last_pace = 1.0
    last_energy = 0.0
    for segment in segments:
        energy = segment.intensity / 100
        connected = previous is not None and segment.start - previous.end < 3
        if connected:
            # Keep momentum between nearby calls, but let a decisive event land.
            energy = 0.75 * energy + 0.25 * last_energy
        first, second, target_pace = PROFILES[segment.emotion]
        if connected and segment.emotion == "aftermath":
            if previous.emotion == "disappointed":
                second = "sympathetic"
            elif previous.emotion == "celebration":
                second = "joyful"
        pace = 1 + (target_pace - 1) * (0.5 + 0.5 * energy)
        if connected:
            pace = 0.8 * pace + 0.2 * last_pace
        pace = round(pace, 2)
        dials = {}
        if mode == "steered":
            for name, gain in ((first, 0.47 + 0.53 * energy), (second, 0.27 + 0.48 * energy)):
                if tts.dials.get(name) == "emotion":
                    lo, hi = tts.dial_ranges.get(name, (0, 1))
                    dials[name] = round(min(hi, max(lo, gain)), 2)
            if not dials:
                raise HTTPException(503, f"No supported emotion dial for {segment.emotion}")
        plan.append((dials, pace if mode == "steered" else 1.0))
        previous, last_energy, last_pace = segment, energy, pace
    return plan


async def synthesize_segment(state, segment, mode, dials, pace):
    key = hashlib.sha256(json.dumps([2, state.tts.steer_url, VOICE, segment.text, dials, pace],
                                    sort_keys=True).encode()).hexdigest()
    path = AUDIO / f"{key}.wav"
    # Each cached clip starts from a fresh voice context in either mode.
    async with state.locks[int(key[:2],16) % len(state.locks)]:
        if not path.exists():
            async with state.slots:
                async with asyncio.timeout(70):
                    for attempt in range(2):
                        try:
                            stream = state.tts.speak(VOICE, segment.text, dials,
                                                     pace=pace, fresh_context=True)
                            pcm = b"".join([chunk async for chunk in stream])
                            break
                        except RuntimeError as exc:
                            status = re.match(r"steering (\d{3}):", str(exc))
                            upstream = int(status[1]) if status else 0
                            log.warning("Deepgram synthesis status=%s attempt=%d", upstream, attempt + 1)
                            if upstream == 502 and attempt == 0:
                                await asyncio.sleep(0.75)
                                continue
                            raise HTTPException(503 if upstream in (429,503) else 502,
                                                f"Deepgram synthesis failed (provider status {upstream})") from exc
                if not pcm:
                    raise HTTPException(502, "Deepgram returned empty audio")
                with tempfile.NamedTemporaryFile(dir=AUDIO.parent, delete=False) as tmp:
                    try:
                        with wave.open(tmp, "wb") as wav:
                            wav.setparams((1, 2, SAMPLE_RATE, 0, "NONE", ""))
                            wav.writeframes(pcm)
                        tmp.flush()
                        os.replace(tmp.name, path)
                    finally:
                        Path(tmp.name).unlink(missing_ok=True)
    with wave.open(str(path)) as wav:
        seconds = wav.getnframes() / wav.getframerate()
    if seconds > segment.end - segment.start:
        log.warning("Timing overrun id=%s mode=%s audio=%.3fs window=%.3fs", segment.id,
                    mode, seconds, segment.end - segment.start)
    url = (f"data:audio/wav;base64,{base64.b64encode(path.read_bytes()).decode()}"
           if INLINE_AUDIO else f"/audio/{path.name}")
    return {**segment.model_dump(), "audioUrl":url, "duration":round(seconds, 4)}

async def read_json(request, schema):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 65536:
            raise HTTPException(413, "JSON exceeds 64 KiB")
        raw.extend(chunk)
    try:
        return schema.model_validate_json(bytes(raw))
    except ValidationError as exc:
        err = exc.errors(include_input=False)[0]
        raise HTTPException(422, f"{'.'.join(map(str, err['loc']))}: {err['msg']}")

class TimingReview(Timeline):
    # Longest measured take for each segment that missed its deadline.
    overruns: dict[str, float] = Field(max_length=24)


class ShortLines(BaseModel):
    lines: list[str] = Field(max_length=24)


async def fit(request):
    review = await read_json(request, TimingReview)
    budgets = {}
    for seg in review.segments:
        elapsed = review.overruns.get(seg.id)
        if elapsed is None:
            continue
        window = seg.end - seg.start
        if not math.isfinite(elapsed) or elapsed <= window:
            raise HTTPException(422, f"Expected an overrun for {seg.id}")
        words = len(seg.text.split())
        budgets[seg.id] = max(1, min(words - 1, int(words * window / elapsed * 0.85)))
    if budgets.keys() != review.overruns.keys():
        raise HTTPException(422, "Unknown overrun segment")
    affected = [seg for seg in review.segments if seg.id in budgets]
    if affected:
        gemini = request.app.state.gemini
        if not gemini:
            raise HTTPException(503, "GEMINI_API_KEY is missing")
        prompt = ("Shorten these sports calls in order. Preserve the visible action and outcome. "
                  "One natural spoken phrase per item, no markup, within max_words. "
                  + json.dumps([{"call": seg.text, "max_words": budgets[seg.id]} for seg in affected]))
        async with asyncio.timeout(75):
            response = await gemini.models.generate_content(model=MODEL, contents=prompt,
                config=types.GenerateContentConfig(response_mime_type="application/json",
                                                   response_json_schema=ShortLines.model_json_schema()))
        try:
            lines = ShortLines.model_validate_json(response.text or "").lines
            for seg, line in zip(affected, lines, strict=True):
                replacement = Segment.model_validate({**seg.model_dump(), "text": line})
                if len(replacement.text.split()) > budgets[seg.id]:
                    raise ValueError("too long")
                seg.text = replacement.text
        except ValueError as exc:
            raise HTTPException(502, "Gemini returned an invalid shortened script") from exc
    return JSONResponse({"segments": [s.model_dump() for s in review.segments]})


async def synthesize(request):
    payload = await read_json(request, Synthesis)
    state = request.app.state
    if not state.tts.steering or VOICE not in state.tts.voices:
        raise HTTPException(503, "Steering gateway or configured voice unavailable")
    plan = performance_plan(payload.segments, payload.mode, state.tts)
    result = await asyncio.gather(*(synthesize_segment(state, segment, payload.mode, *direction)
                                    for segment, direction in zip(payload.segments, plan)))
    return JSONResponse({"segments":result})

@asynccontextmanager
async def lifespan(app):
    state = app.state
    state.tts = Tts(os.getenv("DEEPGRAM_API_KEY",""), os.getenv("STEER_URL",""), os.getenv("STEER_TOKEN",""))
    await state.tts.connect()
    state.gemini = (genai.Client(api_key=os.environ["GEMINI_API_KEY"],
                    http_options=types.HttpOptions(timeout=70000)).aio if os.getenv("GEMINI_API_KEY") else None)
    state.analyses = OrderedDict()
    state.slots = asyncio.Semaphore(2)
    state.locks = [asyncio.Lock() for _ in range(64)]
    log.info("HypeCast model=%s voice=%s steering=%s", MODEL, VOICE, state.tts.steering)
    yield
    await state.tts.close()
    if state.gemini:
        await state.gemini.aclose()

async def health(request):
    state = request.app.state
    steering = state.tts.steering and VOICE in state.tts.voices
    return JSONResponse({"status":"ok" if steering and state.gemini else "degraded", "steering":steering,
                         "geminiConfigured":bool(state.gemini), "voice":VOICE, "model":MODEL})

async def api_error(request, exc):
    if isinstance(exc, HTTPException):
        code, detail = exc.status_code, exc.detail
    elif isinstance(exc, TimeoutError):
        code, detail = 504, "Provider request timed out"
    elif isinstance(exc, errors.APIError):
        code = 503 if exc.code in (429,503) else 502
        detail = f"Gemini request failed (provider status {exc.code})"
    else:
        code, detail = 502, "Provider request failed"
    log.warning("%s failed status=%s cause=%s", request.url.path, code, type(exc).__name__)
    return JSONResponse({"error":detail}, status_code=code)

app = Starlette(lifespan=lifespan, routes=[
    Route("/api/health", health), Route("/api/analyze", analyze, methods=["POST"]),
    Route("/api/fit", fit, methods=["POST"]),
    Route("/api/synthesize", synthesize, methods=["POST"]),
    Mount("/audio", StaticFiles(directory=AUDIO))],
    exception_handlers={kind:api_error for kind in (HTTPException, TimeoutError, errors.APIError, RuntimeError,
                                                    aiohttp.ClientError, httpx.RequestError)})
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173","http://127.0.0.1:5173"],
                   allow_methods=["GET","POST","HEAD"], allow_headers=["Content-Type","Range"])

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=3001)
