#!/usr/bin/env python3
"""Korhal Command / Grok Bot Observatory HTTP server — static + resources/status/agents/voice/tts APIs."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8088
RESOURCES_PATH = ROOT / "resources.json"
STATUS_PATH = ROOT / "status.json"
AGENTS_PATH = ROOT / "agents.json"
MAX_DONE = 30
MAX_PLANS = 20
SYNC_INTERVAL_SEC = 30

_lock = threading.Lock()

# Access log rotation — reopen on each write so rename rotation is safe
LOG_FILE = ROOT / "server-8088.log"
LOG_MAX_BYTES = 2 * 1024 * 1024  # 2 MiB
LOG_BACKUP_COUNT = 5
_log_rotate_lock = threading.Lock()


def rotate_server_log_if_needed(path: Path | None = None) -> None:
    """Size-based rotation: path -> path.1 -> ... -> path.N (drop oldest)."""
    path = path or LOG_FILE
    try:
        if not path.exists() or path.stat().st_size < LOG_MAX_BYTES:
            return
        oldest = Path(f"{path}.{LOG_BACKUP_COUNT}")
        if oldest.exists():
            oldest.unlink()
        for i in range(LOG_BACKUP_COUNT - 1, 0, -1):
            src = Path(f"{path}.{i}")
            if src.exists():
                src.replace(Path(f"{path}.{i + 1}"))
        path.replace(Path(f"{path}.1"))
    except OSError as exc:
        print(f"log rotate skip: {exc}", flush=True)


def append_server_log(line: str) -> None:
    with _log_rotate_lock:
        try:
            rotate_server_log_if_needed(LOG_FILE)
            with open(LOG_FILE, "a", encoding="utf-8") as log:
                log.write(line if line.endswith("\n") else line + "\n")
        except OSError:
            pass


DEFAULT_RESOURCES = {"minerals": 0, "vespene": 0, "tech": 0, "updatedAt": None}
DEFAULT_PLANS = [
    {"id": "plan-scout", "text": "Разведка периметра · OSINT-скан", "at": None, "agent": None},
    {"id": "plan-health", "text": "Проверка gateway / health на Armory", "at": None, "agent": None},
    {"id": "plan-archive", "text": "Сводка в Science Facility · archive", "at": None, "agent": None},
    {"id": "plan-brief", "text": "Брифинг на мостик · Command Center", "at": None, "agent": None},
]
DEFAULT_STATUS = {"done": [], "plans": DEFAULT_PLANS, "updatedAt": None}

# Import sync module from same directory
sys.path.insert(0, str(ROOT))
try:
    from sync_agents import sync_agents, sync_if_stale, load_agents_doc, apply_live_status
except ImportError:
    sync_agents = None  # type: ignore
    sync_if_stale = None  # type: ignore
    load_agents_doc = None  # type: ignore
    apply_live_status = None  # type: ignore

try:
    from live_activity import enrich_agents_with_activity, get_activity_payload
except ImportError:
    enrich_agents_with_activity = None  # type: ignore
    get_activity_payload = None  # type: ignore

try:
    from ingest_activity import push_ingest, ensure_watcher as ensure_ingest_watcher
except ImportError:
    push_ingest = None  # type: ignore
    ensure_ingest_watcher = None  # type: ignore

try:
    from local_voice import pick_phrase as local_pick_phrase
except ImportError:
    local_pick_phrase = None  # type: ignore

try:
    from nova_tts_service import synthesize as nova_synthesize
except ImportError:
    nova_synthesize = None  # type: ignore


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def atomic_write(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def ensure_file(path: Path, default: dict) -> dict:
    with _lock:
        if not path.exists():
            payload = dict(default)
            if payload.get("updatedAt") is None:
                payload["updatedAt"] = utc_now_iso()
            if path == STATUS_PATH:
                plans = []
                now = payload["updatedAt"]
                for p in payload.get("plans") or []:
                    item = dict(p)
                    if not item.get("at"):
                        item["at"] = now
                    plans.append(item)
                payload["plans"] = plans
            atomic_write(path, payload)
            return payload
        try:
            with path.open("r", encoding="utf-8") as f:
                return json.load(f)
        except (json.JSONDecodeError, OSError):
            payload = dict(default)
            payload["updatedAt"] = utc_now_iso()
            atomic_write(path, payload)
            return payload


def read_json(path: Path, default: dict) -> dict:
    return ensure_file(path, default)


def write_json(path: Path, data: dict) -> None:
    with _lock:
        atomic_write(path, data)


def normalize_resources(body: dict) -> dict:
    out = {
        "minerals": max(0, int(body.get("minerals", 0) or 0)),
        "vespene": max(0, int(body.get("vespene", 0) or 0)),
        "tech": max(0, int(body.get("tech", 0) or 0)),
        "updatedAt": utc_now_iso(),
    }
    return out


def _norm_item(item: dict, fallback_id: str) -> dict:
    if not isinstance(item, dict):
        return {"id": fallback_id, "text": str(item), "at": utc_now_iso(), "agent": None}
    return {
        "id": str(item.get("id") or fallback_id),
        "text": str(item.get("text") or ""),
        "at": item.get("at") or utc_now_iso(),
        "agent": item.get("agent"),
    }


def merge_status(current: dict, body: dict) -> dict:
    done = list(current.get("done") or [])
    plans = list(current.get("plans") or [])

    if "done" in body and isinstance(body["done"], list):
        done = [_norm_item(x, f"done-{i}") for i, x in enumerate(body["done"])]
    if "plans" in body and isinstance(body["plans"], list):
        plans = [_norm_item(x, f"plan-{i}") for i, x in enumerate(body["plans"])]

    if body.get("appendDone"):
        done.insert(0, _norm_item(body["appendDone"], f"done-{utc_now_iso()}"))
    if body.get("appendPlan"):
        plans.insert(0, _norm_item(body["appendPlan"], f"plan-{utc_now_iso()}"))

    remove_id = body.get("removeId")
    if remove_id:
        rid = str(remove_id)
        done = [x for x in done if str(x.get("id")) != rid]
        plans = [x for x in plans if str(x.get("id")) != rid]

    done = done[:MAX_DONE]
    plans = plans[:MAX_PLANS]
    if not plans:
        now = utc_now_iso()
        plans = []
        for p in DEFAULT_PLANS:
            item = dict(p)
            item["at"] = now
            plans.append(item)

    return {"done": done, "plans": plans, "updatedAt": utc_now_iso()}


def read_agents_payload(*, light_sync: bool = True) -> dict:
    """Return agents with live idle/working overlay from gateway /health."""
    payload: dict | None = None
    if light_sync and sync_if_stale is not None:
        try:
            summary = sync_if_stale()
            payload = {
                "host": summary.get("host") or {},
                "agents": summary.get("agents") or [],
                "live": summary.get("live"),
            }
        except Exception as exc:
            print(f"sync_if_stale error: {exc}", flush=True)
    if payload is None:
        if load_agents_doc is not None:
            try:
                payload = load_agents_doc()
            except Exception:
                payload = None
        if payload is None:
            payload = read_json(AGENTS_PATH, {"host": {}, "agents": []})

    host = payload.get("host") if isinstance(payload.get("host"), dict) else {}
    agents = list(payload.get("agents") or [])
    live_meta = payload.get("live") if isinstance(payload.get("live"), dict) else None

    # Always re-apply live status so /api/agents stays fresh between fleet syncs.
    if apply_live_status is not None:
        try:
            agents, live_meta = apply_live_status(agents, host=host)
        except Exception as exc:
            print(f"apply_live_status error: {exc}", flush=True)

    activity_meta = None
    if enrich_agents_with_activity is not None:
        try:
            agents, activity_meta = enrich_agents_with_activity(agents)
        except Exception as exc:
            print(f"enrich_agents_with_activity error: {exc}", flush=True)

    out = {"host": host, "agents": agents, "liveActivity": True}
    if live_meta:
        out["live"] = live_meta
    if activity_meta:
        out["activity"] = activity_meta
    return out


def background_sync_loop() -> None:
    while True:
        time.sleep(SYNC_INTERVAL_SEC)
        if sync_agents is None:
            continue
        try:
            sync_agents(force=False, quiet=True)
        except Exception as exc:
            print(f"background sync error: {exc}", flush=True)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt: str, *args) -> None:
        msg = "%s - %s" % (self.address_string(), fmt % args)
        append_server_log(msg)

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(raw)

    def _read_body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return {}

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/resources":
            self._send_json(200, read_json(RESOURCES_PATH, DEFAULT_RESOURCES))
            return
        if path == "/api/status":
            data = read_json(STATUS_PATH, DEFAULT_STATUS)
            if not data.get("plans"):
                data = merge_status(data, {"plans": []})
                write_json(STATUS_PATH, data)
            # Annotate with live activity feed (read-only overlay; does not invent harvest)
            if get_activity_payload is not None:
                try:
                    act = get_activity_payload(force=False)
                    feed = act.get("feed") or []
                    # Build fleetId -> display name from current agents
                    agents_payload = read_agents_payload(light_sync=False)
                    by_fleet = {
                        a.get("fleetId"): a
                        for a in (agents_payload.get("agents") or [])
                        if isinstance(a, dict) and a.get("fleetId")
                    }
                    live_done = []
                    for ev in feed[:12]:
                        ag = by_fleet.get(ev.get("agentId")) or {}
                        who = ag.get("name") or None
                        if who and ag.get("role"):
                            who = f"{who} · {ag.get('role')}"
                        text = ev.get("text") or ""
                        if who:
                            text = f"{who}: {text}"
                        live_done.append({
                            "id": f"live-{ev.get('eventId')}",
                            "text": text,
                            "at": ev.get("at"),
                            "agent": who,
                            "live": True,
                        })
                    data = dict(data)
                    data["liveDone"] = live_done
                    data["liveMeta"] = act.get("meta")
                except Exception as exc:
                    print(f"status live overlay error: {exc}", flush=True)
            self._send_json(200, data)
            return
        if path == "/api/agents":
            self._send_json(200, read_agents_payload(light_sync=True))
            return
        if path == "/api/activity":
            if get_activity_payload is None:
                self._send_json(500, {"error": "live_activity unavailable"})
                return
            try:
                self._send_json(200, get_activity_payload(force=False))
            except Exception as exc:
                self._send_json(500, {"error": f"{type(exc).__name__}: {exc}"})
            return
        super().do_GET()

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        body = self._read_body()
        if path == "/api/resources":
            data = normalize_resources(body)
            write_json(RESOURCES_PATH, data)
            self._send_json(200, data)
            return
        if path == "/api/status":
            current = read_json(STATUS_PATH, DEFAULT_STATUS)
            data = merge_status(current, body)
            write_json(STATUS_PATH, data)
            self._send_json(200, data)
            return
        if path == "/api/agents/sync":
            if sync_agents is None:
                self._send_json(500, {"error": "sync_agents unavailable"})
                return
            summary = sync_agents(force=True, quiet=True)
            agents = summary.get("agents") or []
            host = summary.get("host") or {}
            live = summary.get("live")
            if apply_live_status is not None:
                try:
                    agents, live = apply_live_status(list(agents), host=host if isinstance(host, dict) else None)
                except Exception as exc:
                    print(f"apply_live_status sync error: {exc}", flush=True)
            activity_meta = None
            if enrich_agents_with_activity is not None:
                try:
                    agents, activity_meta = enrich_agents_with_activity(list(agents))
                except Exception as exc:
                    print(f"enrich on sync error: {exc}", flush=True)
            payload = {
                "added": summary.get("added") or [],
                "kept": summary.get("kept"),
                "skipped": summary.get("skipped") or [],
                "removed": summary.get("removed") or [],
                "host": host,
                "agents": agents,
                "live": live,
                "liveActivity": True,
            }
            if activity_meta:
                payload["activity"] = activity_meta
            self._send_json(200, payload)
            return
        if path == "/api/tts":
            text = str(body.get("text") or "").strip()
            if not text:
                self._send_json(400, {"error": "text required"})
                return
            voice = str(body.get("voice") or "nova").strip() or "nova"
            if nova_synthesize is None:
                self._send_json(503, {"error": "nova_tts_service unavailable", "engine": None})
                return
            try:
                result = nova_synthesize(text, voice=voice)
                self._send_json(
                    200,
                    {
                        "url": result.get("url"),
                        "engine": result.get("engine"),
                        "cached": bool(result.get("cached")),
                        "ms": int(result.get("ms") or 0),
                    },
                )
            except Exception as exc:
                self._send_json(
                    500,
                    {"error": f"{type(exc).__name__}: {exc}", "engine": None},
                )
            return
        if path == "/api/voice/pick":
            if local_pick_phrase is None:
                cands = body.get("candidates") or []
                last = str(body.get("last") or "")
                exclude = {str(x).strip() for x in (body.get("exclude") or []) if str(x).strip()}
                phrase = ""
                for c in cands:
                    s = str(c or "").strip()
                    if s and s != last and s not in exclude:
                        phrase = s
                        break
                if not phrase:
                    for c in cands:
                        s = str(c or "").strip()
                        if s and s != last:
                            phrase = s
                            break
                if not phrase and cands:
                    phrase = str(cands[0] or "")
                self._send_json(200, {"phrase": phrase, "source": "fallback-no-local", "model": None})
                return
            try:
                self._send_json(200, local_pick_phrase(body))
            except Exception as exc:
                cands = body.get("candidates") or []
                last = str(body.get("last") or "")
                exclude = {str(x).strip() for x in (body.get("exclude") or []) if str(x).strip()}
                phrase = ""
                for c in cands:
                    s = str(c or "").strip()
                    if s and s != last and s not in exclude:
                        phrase = s
                        break
                if not phrase and cands:
                    phrase = str(cands[0] or "")
                self._send_json(200, {"phrase": phrase, "source": f"fallback-exc:{type(exc).__name__}", "model": None})
            return
        if path in ("/api/ingest", "/api/task"):
            if push_ingest is None:
                self._send_json(500, {"error": "ingest_activity unavailable"})
                return
            try:
                result = push_ingest(body, persist=True, source="api")
                # Force fresh agents overlay so caller can verify immediately
                agents_payload = None
                try:
                    agents_payload = read_agents_payload(light_sync=False)
                except Exception:
                    agents_payload = None
                agent_view = None
                if agents_payload and result.get("agent"):
                    want = result["agent"].get("id") or result["agent"].get("fleetId")
                    for a in agents_payload.get("agents") or []:
                        if a.get("id") == want or a.get("fleetId") == result["agent"].get("fleetId"):
                            agent_view = {
                                "id": a.get("id"),
                                "name": a.get("name"),
                                "role": a.get("role"),
                                "status": a.get("status"),
                                "task": a.get("task"),
                                "currentTask": a.get("currentTask"),
                                "lastResult": a.get("lastResult"),
                                "lastActivity": a.get("lastActivity"),
                                "activityEventId": a.get("activityEventId"),
                                "activityKind": a.get("activityKind"),
                            }
                            break
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "added": result.get("added"),
                        "event": result.get("event"),
                        "agent": result.get("agent"),
                        "agentView": agent_view,
                        "hint": "Client polls /api/agents → appendDone+speak (dedupe by eventId)",
                    },
                )
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"{type(exc).__name__}: {exc}"})
            return
        self.send_error(404, "Not Found")


def main() -> None:
    ensure_file(RESOURCES_PATH, DEFAULT_RESOURCES)
    ensure_file(STATUS_PATH, DEFAULT_STATUS)
    if ensure_ingest_watcher is not None:
        try:
            ensure_ingest_watcher()
        except Exception as exc:
            print(f"ingest watcher start error: {exc}", flush=True)
    if sync_agents is not None:
        try:
            sync_agents(force=True, quiet=False)
        except Exception as exc:
            print(f"startup sync error: {exc}", flush=True)
        t = threading.Thread(target=background_sync_loop, name="agents-sync", daemon=True)
        t.start()
        print(f"agents sync thread every {SYNC_INTERVAL_SEC}s", flush=True)
    else:
        print("WARNING: sync_agents not importable — auto-sync disabled", flush=True)

    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"observatory server on http://{HOST}:{PORT} root={ROOT}", flush=True)
    rotate_server_log_if_needed()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
