import asyncio
import io
import json
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import av
from starlette.testclient import TestClient

import hypecast as h


class PipelineTest(unittest.TestCase):
    def test_upload_fit_and_both_takes(self):
        lines = [
            dict(id="setup", start=0, end=1, text="He waits.", emotion="analytical", intensity=5, event="Setup"),
            dict(id="shot", start=1, end=3, text="He takes the shot.", emotion="urgent", intensity=80, event="Shot")
        ]
        video = io.BytesIO()
        with av.open(video, "w", format="mp4") as container:
            stream = container.add_stream("mpeg4", rate=2)
            stream.width = stream.height = 32
            stream.pix_fmt = "yuv420p"
            for _ in range(6):
                frame = av.VideoFrame(32, 32, "yuv420p")
                container.mux(stream.encode(frame))
            container.mux(stream.encode())

        calls = []
        pcm = bytes(range(256)) * 375  # two seconds of distinct bytes
        active = peak = 0

        class Response:
            status = 200
            headers = {"x-context-id": "previous-context"}

            async def __aenter__(self):
                nonlocal active, peak
                active += 1
                peak = max(peak, active)
                await asyncio.sleep(0.005)
                return self

            async def __aexit__(self, *args):
                nonlocal active
                active -= 1

            @property
            def content(self):
                return self

            async def iter_chunked(self, size):
                yield pcm[:501]
                yield pcm[501:]

        def post(url, *, json, headers):
            calls.append(json)
            return Response()

        async def connect(tts):
            tts.steering = True
            tts.voices = [h.VOICE]
            tts.dials = {name: "emotion" for first, second, _ in h.PROFILES.values()
                         for name in (first, second)}

        gemini = AsyncMock()
        gemini.models.generate_content.side_effect = [
            SimpleNamespace(text=json.dumps({"segments": lines})),
            SimpleNamespace(text=json.dumps({"lines": ["Waiting."]})),
        ]
        mount = next(route for route in h.app.routes if route.path == "/audio")
        with tempfile.TemporaryDirectory() as tmp, patch.object(h, "AUDIO", Path(tmp)), \
                patch.object(mount, "app", h.StaticFiles(directory=tmp)), \
                patch.object(h.Tts, "connect", connect), \
                patch.object(h.Tts, "_session", return_value=SimpleNamespace(post=post)), \
                TestClient(h.app) as client:
            original = h.app.state.gemini
            h.app.state.gemini = gemini
            try:
                health = client.get("/api/health").json()
                self.assertEqual(set(health), {"status", "steering", "geminiConfigured", "voice", "model"})
                for _ in range(2):
                    result = client.post("/api/analyze", files={"video": ("clip.mp4", video.getvalue(), "video/mp4")})
                    self.assertEqual(result.json(), {"segments": lines})
                for mode in ("neutral", "steered", "steered"):
                    response = client.post("/api/synthesize", json={"segments": lines, "mode": mode})
                    self.assertEqual(set(response.json()), {"segments"})
                    for segment, output in zip(lines, response.json()["segments"], strict=True):
                        url = output.pop("audioUrl")
                        duration = output.pop("duration")
                        self.assertEqual(output, segment)
                        media = client.get(url)
                        self.assertEqual(media.status_code, 200)
                        with wave.open(io.BytesIO(media.content)) as wav:
                            self.assertEqual(duration, wav.getnframes() / wav.getframerate())
                            self.assertEqual(wav.readframes(wav.getnframes()), pcm)
                self.assertEqual(len(calls), 4)
                self.assertEqual(peak, 2)
                for segment in lines:
                    a, b = [call for call in calls if call["text"] == segment["text"]]
                    self.assertEqual(a["voice"], b["voice"])
                    self.assertEqual(a["dials"], {})
                    self.assertNotIn("pace", a)
                    self.assertTrue(b["dials"])
                    self.assertIn("pace", b)
                    self.assertIsNone(a["context_id"])
                    self.assertIsNone(b["context_id"])
                fit = client.post("/api/fit", json={"segments": lines, "overruns": {"setup": 2}})
                self.assertEqual(fit.json(), {"segments": [{**lines[0], "text": "Waiting."}, lines[1]]})
                self.assertEqual(gemini.models.generate_content.await_count, 2)
                invalid = client.post("/api/synthesize", json={"segments": lines, "mode": "other"})
                self.assertEqual(invalid.status_code, 422)
                self.assertEqual(set(invalid.json()), {"error"})
            finally:
                h.app.state.gemini = original
