#!/usr/bin/env python3
"""Push user-assigned tasks into the observatory live activity bridge.

Agents / parent chat publish via:
  POST /api/ingest  {"agent":"WEB Server","text":"…","kind":"task"}
  or append a JSON line to ingest.jsonl / /workspace/observatory-ingest/*.jsonl

Events get unique eventId → client applyLiveActivityEvents → appendDone + speak.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
INGEST_JSONL = ROOT / "ingest.jsonl"
WATCH_DIR = Path("/workspace/observatory-ingest")
AGENTS_PATH = ROOT / "agents.json"
MAX_RING = 120
MAX_TEXT = 160
TAIL_POLL_SEC = 1.5
MSK = timezone(timedelta(hours=3))

_lock = threading.Lock()
_ring: list[dict[str, Any]] = []  # newest last
_seen_ids: set[str] = set()
_offsets: dict[str, int] = {}  # path -> byte offset
_watcher_started = False


def _utc_now_ms() -> int:
    return int(time.time() * 1000)


def _utc_iso(ms: int | None = None) -> str:
    ms = int(ms if ms is not None else _utc_now_ms())
    dt = datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms % 1000:03d}Z"


def _clip(text: str, n: int = MAX_TEXT) -> str:
    s = re.sub(r"\s+", " ", (text or "").strip())
    if len(s) <= n:
        return s
    return s[: max(0, n - 1)].rstrip() + "…"


def _norm_key(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def load_agents_list() -> list[dict[str, Any]]:
    try:
        with AGENTS_PATH.open("r", encoding="utf-8") as f:
            data = json.load(f)
        return list(data.get("agents") or [])
    except (OSError, json.JSONDecodeError):
        return []


def resolve_agent(ref: str | None, agents: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    """Match fleetId / id / name / role (exact then substring, case-insensitive)."""
    if not ref:
        return None
    key = _norm_key(str(ref))
    if not key:
        return None
    agents = agents if agents is not None else load_agents_list()

    def score(a: dict) -> int:
        fields = [
            (str(a.get("fleetId") or ""), 100),
            (str(a.get("id") or ""), 90),
            (str(a.get("role") or ""), 80),
            (str(a.get("name") or ""), 70),
        ]
        best = 0
        for val, base in fields:
            nk = _norm_key(val)
            if not nk:
                continue
            if nk == key:
                best = max(best, base)
            elif key in nk or nk in key:
                best = max(best, base - 20)
        return best

    ranked = sorted(((score(a), a) for a in agents), key=lambda x: -x[0])
    if ranked and ranked[0][0] > 0:
        return ranked[0][1]
    return None


def _invalidate_activity_cache() -> None:
    try:
        import live_activity

        with live_activity._lock:
            live_activity._cache["at"] = 0.0
    except Exception:
        pass


def _append_ring(ev: dict[str, Any]) -> bool:
    eid = str(ev.get("eventId") or "")
    with _lock:
        if eid and eid in _seen_ids:
            return False
        if eid:
            _seen_ids.add(eid)
        _ring.append(ev)
        while len(_ring) > MAX_RING:
            old = _ring.pop(0)
            oid = str(old.get("eventId") or "")
            if oid and oid in _seen_ids and not any(
                str(x.get("eventId")) == oid for x in _ring
            ):
                _seen_ids.discard(oid)
        # Cap seen set
        if len(_seen_ids) > MAX_RING * 3:
            keep = {str(x.get("eventId")) for x in _ring if x.get("eventId")}
            _seen_ids.clear()
            _seen_ids.update(keep)
    return True


def _persist_line(ev: dict[str, Any], *, skip_persist: bool = False) -> None:
    if skip_persist:
        return
    try:
        INGEST_JSONL.parent.mkdir(parents=True, exist_ok=True)
        line = json.dumps(ev, ensure_ascii=False) + "\n"
        with open(INGEST_JSONL, "a", encoding="utf-8") as f:
            f.write(line)
            f.flush()
    except OSError as exc:
        print(f"ingest persist skip: {exc}", flush=True)


def push_ingest(
    body: dict[str, Any],
    *,
    persist: bool = True,
    source: str = "api",
) -> dict[str, Any]:
    """Normalize body → event, resolve agent, push to ring (+ optional jsonl).

    Accepted keys: agent | agentId | agentName | id | fleetId,
                   text | summary | task | message,
                   kind?: task|plan|done (default task),
                   eventId?: optional.
    """
    if not isinstance(body, dict):
        raise ValueError("body must be object")

    ref = (
        body.get("agent")
        or body.get("agentId")
        or body.get("agentName")
        or body.get("id")
        or body.get("fleetId")
        or body.get("name")
    )
    text = (
        body.get("text")
        or body.get("summary")
        or body.get("task")
        or body.get("message")
        or ""
    )
    text = _clip(str(text))
    if not text:
        raise ValueError("text/summary required")

    kind = str(body.get("kind") or "task").strip().lower() or "task"
    if kind not in {"task", "plan", "done"}:
        kind = "task"

    agents = load_agents_list()
    agent = resolve_agent(str(ref) if ref else None, agents)
    if not agent:
        raise ValueError(f"unknown agent: {ref!r}")

    fleet_id = str(agent.get("fleetId") or agent.get("id") or "")
    at_ms = body.get("atMs")
    try:
        at_ms = int(at_ms) if at_ms is not None else _utc_now_ms()
    except (TypeError, ValueError):
        at_ms = _utc_now_ms()

    event_id = str(body.get("eventId") or body.get("id") or "").strip()
    if not event_id or event_id == str(agent.get("id") or ""):
        event_id = f"ingest:{fleet_id}:{at_ms}:{uuid.uuid4().hex[:8]}"

    # Prefix kind for display clarity
    if kind == "task":
        display = text
    elif kind == "plan":
        display = text if text.lower().startswith("план") else f"План · {text}"
    else:
        display = text if any(text.lower().startswith(p) for p in ("готово", "сдан", "✓")) else f"Готово · {text}"

    ev: dict[str, Any] = {
        "eventId": event_id,
        "agentId": fleet_id,
        "mapId": agent.get("id"),
        "agentName": agent.get("name"),
        "agentRole": agent.get("role"),
        "atMs": at_ms,
        "at": _utc_iso(at_ms),
        "kind": kind,
        "text": display,
        "source": source if source.startswith("ingest") else f"ingest:{source}",
        "rawText": text,
    }

    added = _append_ring(ev)
    if added and persist:
        _persist_line(ev)
    if added:
        _invalidate_activity_cache()
    return {
        "ok": True,
        "added": added,
        "event": ev,
        "agent": {
            "id": agent.get("id"),
            "name": agent.get("name"),
            "role": agent.get("role"),
            "fleetId": fleet_id,
        },
    }


def get_ingest_events(*, limit: int = MAX_RING) -> list[dict[str, Any]]:
    with _lock:
        return list(_ring[-limit:])


def ingest_overlay_for_fleet() -> dict[str, dict[str, Any]]:
    """Newest ingest per fleetId → fields for enrich_agents_with_activity."""
    now_ms = _utc_now_ms()
    by: dict[str, dict[str, Any]] = {}
    with _lock:
        for ev in _ring:
            aid = ev.get("agentId")
            if not aid:
                continue
            prev = by.get(aid)
            if prev is None or int(ev.get("atMs") or 0) >= int(prev.get("atMs") or 0):
                by[aid] = ev

    out: dict[str, dict[str, Any]] = {}
    for aid, ev in by.items():
        at_ms = int(ev.get("atMs") or 0)
        recent = bool(at_ms and (now_ms - at_ms) <= 15 * 60 * 1000)
        kind = str(ev.get("kind") or "task")
        text = ev.get("text") or ""
        entry: dict[str, Any] = {
            "fleetId": aid,
            "lastActivity": text,
            "lastResult": text,
            "activityEventId": ev.get("eventId"),
            "activityKind": kind,
            "activitySource": ev.get("source"),
            "lastSeenAt": ev.get("at") or _utc_iso(at_ms),
            "lastSeenAtMs": at_ms,
            "isRecent": recent,
            "ingest": True,
        }
        if kind in {"task", "plan"} and recent:
            entry["currentTask"] = text
            entry["forceWorking"] = True
        out[aid] = entry
    return out


def _parse_line(line: str, *, source: str) -> dict[str, Any] | None:
    line = (line or "").strip()
    if not line or not line.startswith("{"):
        return None
    try:
        body = json.loads(line)
    except json.JSONDecodeError:
        return None
    if not isinstance(body, dict):
        return None
    # Already a normalized event from our persist?
    if body.get("eventId") and body.get("agentId") and body.get("text") and body.get("source", "").startswith("ingest"):
        if _append_ring(body):
            _invalidate_activity_cache()
        return body
    try:
        return push_ingest(body, persist=False, source=source).get("event")
    except ValueError:
        return None


def _tail_path(path: Path, *, source: str) -> int:
    key = str(path)
    try:
        size = path.stat().st_size
    except OSError:
        return 0
    with _lock:
        offset = int(_offsets.get(key, 0))
        if size < offset:
            offset = 0  # truncated/rotated
        _offsets[key] = size
    if size <= offset:
        return 0
    try:
        with path.open("rb") as f:
            f.seek(offset)
            raw = f.read()
    except OSError:
        return 0
    text = raw.decode("utf-8", errors="replace")
    n = 0
    for line in text.splitlines():
        if _parse_line(line, source=source):
            n += 1
    return n


def _load_existing_jsonl() -> None:
    if not INGEST_JSONL.is_file():
        return
    try:
        with INGEST_JSONL.open("r", encoding="utf-8") as f:
            lines = f.readlines()[-MAX_RING:]
        for line in lines:
            _parse_line(line, source="ingest:jsonl-boot")
        with _lock:
            _offsets[str(INGEST_JSONL)] = INGEST_JSONL.stat().st_size
    except OSError as exc:
        print(f"ingest boot load skip: {exc}", flush=True)


def _watcher_loop() -> None:
    WATCH_DIR.mkdir(parents=True, exist_ok=True)
    while True:
        try:
            if INGEST_JSONL.is_file():
                _tail_path(INGEST_JSONL, source="ingest:jsonl")
            if WATCH_DIR.is_dir():
                for child in sorted(WATCH_DIR.glob("*.jsonl")):
                    _tail_path(child, source=f"ingest:watch:{child.name}")
                # also accept single-shot .json files (rename-atomic)
                for child in sorted(WATCH_DIR.glob("*.json")):
                    try:
                        raw = child.read_text(encoding="utf-8").strip()
                        if raw:
                            for line in raw.splitlines():
                                _parse_line(line, source=f"ingest:watch:{child.name}")
                        child.unlink(missing_ok=True)
                    except OSError:
                        pass
        except Exception as exc:
            print(f"ingest watcher: {exc}", flush=True)
        time.sleep(TAIL_POLL_SEC)


def ensure_watcher() -> None:
    global _watcher_started
    with _lock:
        if _watcher_started:
            return
        _watcher_started = True
    _load_existing_jsonl()
    t = threading.Thread(target=_watcher_loop, name="ingest-watch", daemon=True)
    t.start()
    print(f"ingest watcher → {INGEST_JSONL} + {WATCH_DIR}", flush=True)


if __name__ == "__main__":
    import argparse
    import sys

    p = argparse.ArgumentParser(description="Publish task gist to Korhal observatory")
    p.add_argument("--agent", "-a", required=True, help="agent id|name|role|fleetId")
    p.add_argument("--text", "-t", required=True, help="task gist / summary")
    p.add_argument("--kind", "-k", default="task", choices=("task", "plan", "done"))
    p.add_argument("--url", default=os.environ.get("OBSERVATORY_URL", "http://127.0.0.1:8088"))
    p.add_argument("--file", action="store_true", help="append to ingest.jsonl instead of HTTP")
    args = p.parse_args()
    body = {"agent": args.agent, "text": args.text, "kind": args.kind}
    if args.file:
        ensure_watcher()
        out = push_ingest(body, persist=True, source="cli")
        print(json.dumps(out, ensure_ascii=False, indent=2))
        sys.exit(0 if out.get("ok") else 1)
    import urllib.request

    raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        args.url.rstrip("/") + "/api/ingest",
        data=raw,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            print(resp.read().decode("utf-8"))
    except Exception as exc:
        print(f"HTTP failed ({exc}); falling back to jsonl", file=sys.stderr)
        ensure_watcher()
        out = push_ingest(body, persist=True, source="cli-fallback")
        print(json.dumps(out, ensure_ascii=False, indent=2))
