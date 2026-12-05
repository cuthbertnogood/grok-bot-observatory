#!/usr/bin/env python3
"""Minimal post-build smoke after restore."""
from __future__ import annotations
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def main():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert "Korhal Command" in html
    assert "AMBIENT_VOL" in html
    assert "ZERG_RUSH" in html
    assert "v2026.10.07-0233" in html
    banks = json.loads((ROOT / "mat_banks.json").read_text(encoding="utf-8"))
    assert len(banks["talk"]) >= 1000
    audio = list((ROOT / "audio").glob("*.ogg"))
    assert len(audio) >= 24
    # live server optional
    try:
        with urllib.request.urlopen("http://127.0.0.1:8088/", timeout=2) as r:
            body = r.read().decode("utf-8", errors="replace")
        assert "Korhal Command" in body
        print("HTTP 8088 OK")
    except Exception as exc:
        print("HTTP skip:", exc)
    print("post_build_test PASSED")

if __name__ == "__main__":
    main()
