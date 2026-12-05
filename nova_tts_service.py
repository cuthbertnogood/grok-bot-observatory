"""Observatory bridge to Nova TTS daemon / CLI."""
from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

DAEMON_URL = os.environ.get("NOVA_TTS_DAEMON", "http://127.0.0.1:8099/synthesize")
VENV_PY = Path("/workspace/starcraft-tts/.venv311/bin/python")
CLI = Path("/workspace/starcraft-tts/scripts/nova_tts.py")
CACHE_DIR = Path(__file__).resolve().parent / "tts-cache"
DEFAULT_TIMEOUT = float(os.environ.get("NOVA_TTS_TIMEOUT", "2.5"))


def _daemon_synthesize(text: str, voice: str, timeout: float) -> dict | None:
    payload = json.dumps({"text": text, "voice": voice, "prefer_rvc": True}).encode("utf-8")
    req = urllib.request.Request(
        DAEMON_URL,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def _cli_synthesize(text: str, voice: str, timeout: float) -> dict:
    if not VENV_PY.is_file() or not CLI.is_file():
        raise RuntimeError("nova_tts CLI / venv missing")
    env = os.environ.copy()
    env["NOVA_TTS_CACHE"] = str(CACHE_DIR)
    r = subprocess.run(
        [str(VENV_PY), str(CLI), "--text", text, "--voice", voice],
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout or "cli failed")[:400])
    # Parse last-ish lines
    engine = "unknown"
    url = ""
    cached = False
    ms = 0
    for line in (r.stdout or "").splitlines():
        if line.startswith("engine="):
            # engine=nova-rvc cached=False ms=1234
            parts = dict(
                p.split("=", 1) for p in line.split() if "=" in p
            )
            engine = parts.get("engine", engine)
            cached = parts.get("cached", "False") == "True"
            try:
                ms = int(parts.get("ms", "0"))
            except ValueError:
                ms = 0
        elif line.startswith("url="):
            url = line.split("=", 1)[1].strip()
    if not url:
        raise RuntimeError(f"cli produced no url: {(r.stdout or '')[:200]}")
    return {"url": url, "engine": engine, "cached": cached, "ms": ms}


def synthesize(text: str, voice: str = "nova", timeout: float | None = None) -> dict:
    text = (text or "").strip()
    if not text:
        raise ValueError("empty text")
    voice = (voice or "nova").strip() or "nova"
    timeout = DEFAULT_TIMEOUT if timeout is None else timeout
    t0 = time.perf_counter()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    result = _daemon_synthesize(text, voice, timeout)
    if result and result.get("url"):
        result.setdefault("ms", int((time.perf_counter() - t0) * 1000))
        return result

    return _cli_synthesize(text, voice, timeout)
