#!/usr/bin/env python3
"""Size-rotate server-8088.log (2 MiB x 5)."""
from pathlib import Path
import os
ROOT = Path(__file__).resolve().parent
LOG = ROOT / "server-8088.log"
MAX = 2 * 1024 * 1024
N = 5

def main():
    if not LOG.exists() or LOG.stat().st_size < MAX:
        return
    oldest = Path(f"{LOG}.{N}")
    if oldest.exists():
        oldest.unlink()
    for i in range(N - 1, 0, -1):
        src = Path(f"{LOG}.{i}")
        if src.exists():
            src.replace(Path(f"{LOG}.{i + 1}"))
    LOG.replace(Path(f"{LOG}.1"))
    print("rotated", LOG)

if __name__ == "__main__":
    main()
