# Vercel Python entrypoint: exposes the HypeCast Starlette app as a serverless function.
# vercel.json rewrites /api/* and /audio/* here; the app sees the original path.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hypecast import app  # noqa: E402,F401
