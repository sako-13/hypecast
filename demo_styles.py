"""Save three same-sentence performances using the production HypeCast API in-process."""
import hashlib
import io
import json
import wave

from starlette.testclient import TestClient

from hypecast import ROOT, SAMPLE_RATE, app

SENTENCE = "He gets past the defender and puts it in."
STYLES = [
    ("01-calm-analysis", "analytical", 20),
    ("02-rising-anticipation", "anticipation", 65),
    ("03-championship-celebration", "celebration", 100),
]


def main():
    folder = ROOT / "out" / "style-demo"
    with TestClient(app) as client:
        health = client.get("/api/health").json()
        if not health["steering"]:
            raise SystemExit("Deepgram steering discovery failed. Check gateway connectivity and credentials.")
        manifest = {"voice": health["voice"], "text": SENTENCE, "takes": []}
        for name, emotion, intensity in STYLES:
            segment = dict(id=name, text=SENTENCE, start=0, end=8, emotion=emotion,
                           intensity=intensity, event="Shot")
            result = client.post("/api/synthesize", json={"segments": [segment], "mode": "steered"})
            if result.is_error:
                raise SystemExit(f"{name}: {result.status_code} {result.json()['error']}")
            line = result.json()["segments"][0]
            audio = client.get(line["audioUrl"])
            audio.raise_for_status()
            with wave.open(io.BytesIO(audio.content)) as wav:
                seconds = wav.getnframes() / wav.getframerate()
                if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (SAMPLE_RATE, 1, 2):
                    raise ValueError("Unexpected gateway audio format")
            if line["text"] != SENTENCE or abs(seconds - line["duration"]) > 0.0001:
                raise ValueError("Unexpected transcript or duration")
            folder.mkdir(parents=True, exist_ok=True)
            filename = name + ".wav"
            (folder / filename).write_bytes(audio.content)
            manifest["takes"].append(dict(file=filename, emotion=emotion, intensity=intensity,
                                          seconds=seconds, sha256=hashlib.sha256(audio.content).hexdigest()))
            print(f"{filename}  {seconds:.2f}s")
        (folder / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        print(folder)


if __name__ == "__main__":
    main()
