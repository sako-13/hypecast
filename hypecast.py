"""HypeCast API. Run with .venv/bin/python hypecast.py."""
import asyncio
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
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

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
AUDIO = ROOT / "out" / "audio"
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
    emotion: Literal["calm", "anticipation", "urgent", "celebration", "disappointed", "aftermath", "analytical"]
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
Each text is ONE short spoken sentence, at most 2.5 words per available second. A 3-second window should have 3 to 7 words. No tags or directions.
Event is a concise description. Use calm/analytical around 20, anticipation 45, urgent 70,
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
            return JSONResponse(timeline.model_dump())
        except ValueError:
            prompt += " Correct your output: respect the exact clip length, allowed fields and window order. Shorten each line to fit the window word budget."
    raise HTTPException(502, "Gemini returned an invalid commentary timeline")

DIALS = {"calm":"serene", "analytical":"confident", "anticipation":"curious",
         "urgent":"excited", "celebration":"elated", "aftermath":"joyful", "disappointed":"sad"}

async def synthesize_segment(state, segment, mode):
    dial = DIALS[segment.emotion]
    gain = round(0.20 + 0.80 * segment.intensity / 100, 2)
    dials = {dial:gain} if mode == "steered" else {}
    if dial not in state.tts.dials and dials:
        raise HTTPException(503, f"Steering gateway does not offer {dial}")
    key = hashlib.sha256(json.dumps([1, state.tts.steer_url, VOICE, segment.text, dials],
                                    sort_keys=True).encode()).hexdigest()
    path = AUDIO / f"{key}.wav"
    # Each cached clip starts from a fresh voice context in either mode.
    async with state.locks[int(key[:2],16) % len(state.locks)]:
        if not path.exists():
            async with state.slots:
                tts = Tts("", state.tts.steer_url, state.tts.steer_token)
                tts.steering = state.tts.steering
                try:
                    async with asyncio.timeout(70):
                        for attempt in range(2):
                            try:
                                pcm = b"".join([chunk async for chunk in tts.speak(VOICE, segment.text, dials)])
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
                finally:
                    await tts.close()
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
    return {**segment.model_dump(), "audioUrl":f"/audio/{path.name}", "duration":round(seconds, 4)}

async def synthesize(request):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 65536:
            raise HTTPException(413, "JSON exceeds 64 KiB")
        raw.extend(chunk)
    try:
        payload = Synthesis.model_validate_json(bytes(raw))
    except ValidationError as exc:
        err = exc.errors(include_input=False)[0]
        raise HTTPException(422, f"{'.'.join(map(str, err['loc']))}: {err['msg']}")
    state = request.app.state
    if not state.tts.steering or VOICE not in state.tts.voices:
        raise HTTPException(503, "Steering gateway or configured voice unavailable")
    result = await asyncio.gather(*(synthesize_segment(state,s,payload.mode) for s in payload.segments))
    return JSONResponse({"segments":result})

@asynccontextmanager
async def lifespan(app):
    state = app.state
    state.tts = Tts(os.getenv("DEEPGRAM_API_KEY",""), os.getenv("STEER_URL",""), os.getenv("STEER_TOKEN",""))
    await state.tts.connect()
    state.gemini = (genai.Client(api_key=os.environ["GEMINI_API_KEY"],
                    http_options=types.HttpOptions(timeout=70000)).aio if os.getenv("GEMINI_API_KEY") else None)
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
    Route("/api/synthesize", synthesize, methods=["POST"]),
    Mount("/audio", StaticFiles(directory=AUDIO))],
    exception_handlers={kind:api_error for kind in (HTTPException, TimeoutError, errors.APIError, RuntimeError,
                                                    aiohttp.ClientError)})
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173","http://127.0.0.1:5173"],
                   allow_methods=["GET","POST","HEAD"], allow_headers=["Content-Type","Range"])

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=3001)
