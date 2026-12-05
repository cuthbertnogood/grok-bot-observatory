#!/usr/bin/env python3
"""Bridge real agent activity (gateway / audit / store / ingest) into observatory payloads.

Does NOT invent harvest or wake agents. Read-only against agent-data + gateway /health.
User-assigned tasks arrive via ingest_activity (POST /api/ingest or ingest.jsonl).
"""
from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

FLEET_ROOT = Path("/home/box/agent-data/agents")
OUTBOX_PATH = FLEET_ROOT / "audit-outbox.json"
ACTIVITY_CACHE_TTL_SEC = 8.0
AUDIT_TAIL_BYTES = 48_000
OUTBOX_TAIL_EVENTS = 120
MAX_ACTIVITY_FEED = 40
RECENT_BUSY_MS = 15 * 60 * 1000  # 15 min — treat as "current" work candiate
MAX_SUMMARY_LEN = 72

MSK = timezone(timedelta(hours=3))

_lock = threading.Lock()
_cache: dict[str, Any] = {"at": 0.0, "by_fleet": {}, "feed": [], "meta": {}}

# Lazy import sync helpers (same package)
def _fetch_health() -> dict[str, Any] | None:
    try:
        from sync_agents import fetch_gateway_health

        return fetch_gateway_health()
    except Exception:
        return None


def utc_iso_from_ms(ms: int | float | None) -> str | None:
    if ms is None:
        return None
    try:
        ms_f = float(ms)
    except (TypeError, ValueError):
        return None
    if ms_f <= 0:
        return None
    # Heuristic: seconds vs ms
    if ms_f < 1e12:
        ms_f *= 1000.0
    dt = datetime.fromtimestamp(ms_f / 1000.0, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{int(ms_f) % 1000:03d}Z"


def msk_label_from_ms(ms: int | float | None) -> str | None:
    iso = utc_iso_from_ms(ms)
    if not iso:
        return None
    try:
        ms_f = float(ms)
        if ms_f < 1e12:
            ms_f *= 1000.0
        dt = datetime.fromtimestamp(ms_f / 1000.0, tz=timezone.utc).astimezone(MSK)
        return dt.strftime("%Y-%m-%d %H:%M MSK")
    except Exception:
        return None


def _clip(text: str, n: int = MAX_SUMMARY_LEN) -> str:
    s = re.sub(r"\s+", " ", (text or "").strip())
    if len(s) <= n:
        return s
    return s[: max(0, n - 1)].rstrip() + "…"


def _shell_summary(cmd: str) -> str:
    raw = (cmd or "").strip()
    if not raw:
        return "Shell"
    first = raw.split("\n", 1)[0].strip()
    # Drop leading env/assignments noise lightly
    tok = first.split()
    bin_name = tok[0] if tok else "cmd"
    bin_name = bin_name.rsplit("/", 1)[-1]
    # Keep short useful arg
    arg = ""
    for t in tok[1:6]:
        if t.startswith("-"):
            continue
        arg = t
        break
    if arg:
        arg = arg if len(arg) <= 36 else arg[:33] + "…"
        return _clip(f"Shell · {bin_name} {arg}")
    return _clip(f"Shell · {bin_name}")


def _mcp_summary(tool: str, server: str | None = None) -> str:
    name = (tool or "").strip()
    # Strip common prefixes: user-Gmail-search_threads → search_threads
    if "-" in name:
        parts = name.split("-")
        # keep last 1–2 meaningful segments
        name = parts[-1] if parts[-1] else name
        if len(parts) >= 2 and parts[-2] and not parts[-2].lower().startswith("user"):
            # e.g. calendar-list_calendars already collapsed
            pass
    label = name.replace("_", " ")
    if server:
        short = server.replace("user-", "").replace("cursor-", "")
        short = short.split("-")[0] if short else ""
        if short:
            return _clip(f"MCP · {short} · {label}")
    return _clip(f"MCP · {label}")


def summarize_event(ev: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize audit.jsonl or outbox event → {eventId, agentId, atMs, kind, text}."""
    if not isinstance(ev, dict):
        return None
    agent_id = ev.get("agentId") or ev.get("boxId")
    event_id = ev.get("eventId") or ev.get("id")
    action = ev.get("action") if isinstance(ev.get("action"), dict) else None

    at_ms = ev.get("occurredAtMs")
    if at_ms is None and ev.get("ts"):
        try:
            ts = str(ev["ts"]).replace("Z", "+00:00")
            at_ms = int(datetime.fromisoformat(ts).timestamp() * 1000)
        except Exception:
            at_ms = None

    kind = None
    text = None

    if action:
        kind = action.get("kind") or "action"
        k = str(kind)
        if k in {"shellCommand", "shell_command"}:
            text = _shell_summary(str(action.get("command") or ""))
            kind = "shell"
        elif k in {"mcpToolCall", "mcp_tool_call"}:
            text = _mcp_summary(str(action.get("toolName") or ""), action.get("serverIdentifier"))
            kind = "mcp"
        elif k in {"browserNavigation", "browser_navigation"}:
            url = str(action.get("url") or action.get("pageTitle") or "")
            host = re.sub(r"^https?://", "", url).split("/", 1)[0] or "web"
            text = _clip(f"Browser · {host}")
            kind = "browser"
        else:
            text = _clip(f"{k}")
    else:
        typ = str(ev.get("type") or "")
        if typ in {"shell_command", "shellCommand"}:
            text = _shell_summary(str(ev.get("command") or ""))
            kind = "shell"
        elif typ in {"mcp_tool_call", "mcpToolCall"}:
            text = _mcp_summary(str(ev.get("toolName") or ""), ev.get("serverIdentifier"))
            kind = "mcp"
        elif typ in {"browser_navigation", "browserNavigation"}:
            url = str(ev.get("url") or "")
            host = re.sub(r"^https?://", "", url).split("/", 1)[0] or "web"
            text = _clip(f"Browser · {host}")
            kind = "browser"
        elif typ:
            text = _clip(typ.replace("_", " "))
            kind = typ
        else:
            return None

    if not agent_id or not text:
        return None
    if not event_id:
        event_id = f"{agent_id}:{at_ms}:{kind}:{text[:24]}"

    return {
        "eventId": str(event_id),
        "agentId": str(agent_id),
        "atMs": int(at_ms) if at_ms else None,
        "kind": str(kind or "event"),
        "text": text,
        "source": "audit",
    }


def _tail_text_file(path: Path, max_bytes: int = AUDIT_TAIL_BYTES) -> str:
    try:
        size = path.stat().st_size
    except OSError:
        return ""
    try:
        with path.open("rb") as f:
            if size > max_bytes:
                f.seek(size - max_bytes)
            raw = f.read()
        return raw.decode("utf-8", errors="replace")
    except OSError:
        return ""


def read_audit_jsonl_events(agent_dir: Path, limit: int = 40) -> list[dict[str, Any]]:
    path = agent_dir / "audit.jsonl"
    if not path.is_file():
        return []
    text = _tail_text_file(path)
    if not text:
        return []
    lines = text.strip().split("\n")
    out: list[dict[str, Any]] = []
    for line in lines[-limit:]:
        line = line.strip()
        if not line or not line.startswith("{"):
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        norm = summarize_event(ev)
        if norm:
            out.append(norm)
    return out


def read_outbox_events(limit: int = OUTBOX_TAIL_EVENTS) -> list[dict[str, Any]]:
    if not OUTBOX_PATH.is_file():
        return []
    try:
        # Outbox is a JSON array; for MVP load fully (≈2MB) — cached by TTL.
        with OUTBOX_PATH.open("r", encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError):
        return []
    if not isinstance(data, list):
        return []
    out: list[dict[str, Any]] = []
    for ev in data[-limit:]:
        norm = summarize_event(ev if isinstance(ev, dict) else {})
        if norm:
            norm["source"] = "outbox"
            out.append(norm)
    return out


def read_store_activity(agent_dir: Path) -> dict[str, Any] | None:
    """Pull lastActivityAt + last transcript / automation snippet from store.db."""
    db = agent_dir / "store.db"
    if not db.is_file():
        return None
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        con.execute("PRAGMA query_only=ON")
    except sqlite3.Error:
        return None

    result: dict[str, Any] = {"agentId": agent_dir.name, "source": "store"}
    try:
        row = con.execute("SELECT value FROM kv WHERE key='unreadState'").fetchone()
        if row:
            try:
                u = json.loads(row[0])
                result["atMs"] = u.get("lastActivityAt")
            except (json.JSONDecodeError, TypeError):
                pass

        # Prefer recent automation completion (often more "result"-like)
        try:
            inbox = con.execute(
                "SELECT id, text, attribution FROM automation_completion_inbox ORDER BY seq DESC LIMIT 1"
            ).fetchone()
        except sqlite3.Error:
            inbox = None
        if inbox:
            text = str(inbox[1] or "")
            # First line, strip Automation prefix noise
            first = text.strip().split("\n", 1)[0]
            first = re.sub(r"^Automation\s+'[^']+'\s+completed:\s*", "", first, flags=re.I)
            attr = str(inbox[2] or "")
            if attr.startswith("Automation:"):
                name = attr.split(":", 1)[-1].strip()
                summary = _clip(f"Авто · {name}: {first}" if first else f"Авто · {name}")
            else:
                summary = _clip(f"Авто · {first}" if first else "Автоматизация")
            result["automation"] = {
                "eventId": str(inbox[0]),
                "text": summary,
            }

        try:
            tr = con.execute(
                "SELECT id, entry FROM transcript_entries ORDER BY seq DESC LIMIT 1"
            ).fetchone()
        except sqlite3.Error:
            tr = None
        if tr:
            try:
                entry = json.loads(tr[1])
            except (json.JSONDecodeError, TypeError):
                entry = {}
            content = ""
            msg = entry.get("message") if isinstance(entry, dict) else None
            if isinstance(msg, dict):
                content = str(msg.get("content") or "")
            elif isinstance(entry, dict):
                content = str(entry.get("content") or "")
            ts = None
            if isinstance(entry, dict):
                ts = entry.get("timestampMs") or entry.get("atMs")
            if content:
                result["transcript"] = {
                    "eventId": str(tr[0]),
                    "text": _clip("Отчёт · " + content),
                    "atMs": ts,
                }
                if not result.get("atMs") and ts:
                    result["atMs"] = ts
    finally:
        try:
            con.close()
        except Exception:
            pass

    if not any(k in result for k in ("atMs", "automation", "transcript")):
        return None
    return result


def _best_from_store(store: dict[str, Any] | None) -> dict[str, Any] | None:
    if not store:
        return None
    # Prefer automation result, then transcript
    for key in ("automation", "transcript"):
        block = store.get(key)
        if isinstance(block, dict) and block.get("text"):
            at = block.get("atMs") or store.get("atMs")
            return {
                "eventId": str(block.get("eventId") or f"store:{store.get('agentId')}:{key}"),
                "agentId": store.get("agentId"),
                "atMs": int(at) if at else None,
                "kind": key,
                "text": block["text"],
                "source": "store",
            }
    if store.get("atMs"):
        return {
            "eventId": f"store:{store.get('agentId')}:seen",
            "agentId": store.get("agentId"),
            "atMs": int(store["atMs"]),
            "kind": "seen",
            "text": "активность в сессии",
            "source": "store",
        }
    return None


def collect_activity_by_fleet(*, force: bool = False) -> tuple[dict[str, dict], list[dict], dict]:
    """Return (by_fleetId -> activity, feed, meta). Cached briefly."""
    now = time.time()
    with _lock:
        if not force and _cache["by_fleet"] and (now - float(_cache["at"] or 0)) < ACTIVITY_CACHE_TTL_SEC:
            return (
                dict(_cache["by_fleet"]),
                list(_cache["feed"]),
                dict(_cache["meta"]),
            )

    health = _fetch_health() or {}
    active = health.get("activeAgentId")
    is_busy = bool(health.get("isBusy"))
    awaiting = bool(health.get("busyOnlyAwaitingApproval"))
    now_ms = int(time.time() * 1000)

    by_fleet: dict[str, dict[str, Any]] = {}
    all_events: list[dict[str, Any]] = []

    # Outbox (cross-agent)
    for ev in read_outbox_events():
        all_events.append(ev)

    # User/agent ingest (POST /api/ingest or ingest.jsonl) — prefer over stale audit
    try:
        from ingest_activity import get_ingest_events

        for ev in get_ingest_events():
            all_events.append(
                {
                    "eventId": ev.get("eventId"),
                    "agentId": ev.get("agentId"),
                    "atMs": ev.get("atMs"),
                    "kind": ev.get("kind") or "task",
                    "text": ev.get("text"),
                    "source": ev.get("source") or "ingest",
                }
            )
    except Exception:
        pass

    if FLEET_ROOT.is_dir():
        for child in FLEET_ROOT.iterdir():
            if not child.is_dir():
                continue
            if not re.match(
                r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
                child.name,
                re.I,
            ):
                continue
            for ev in read_audit_jsonl_events(child, limit=30):
                all_events.append(ev)
            store = read_store_activity(child)
            best = _best_from_store(store)
            if best:
                all_events.append(best)

    # Dedup by eventId, keep newest per agent
    seen_ids: set[str] = set()
    per_agent: dict[str, dict[str, Any]] = {}
    # Sort oldest→newest so newer overwrites
    def sort_key(e: dict) -> int:
        return int(e.get("atMs") or 0)

    for ev in sorted(all_events, key=sort_key):
        eid = ev.get("eventId")
        if eid and eid in seen_ids:
            continue
        if eid:
            seen_ids.add(str(eid))
        aid = ev.get("agentId")
        if not aid:
            continue
        prev = per_agent.get(aid)
        if prev is None or int(ev.get("atMs") or 0) >= int(prev.get("atMs") or 0):
            # Prefer non-"seen" over bare seen when same-ish time
            if prev and prev.get("kind") != "seen" and ev.get("kind") == "seen":
                if int(ev.get("atMs") or 0) <= int(prev.get("atMs") or 0):
                    continue
            per_agent[aid] = ev

    for aid, ev in per_agent.items():
        at_ms = ev.get("atMs")
        recent = bool(at_ms and (now_ms - int(at_ms)) <= RECENT_BUSY_MS)
        entry = {
            "fleetId": aid,
            "lastActivity": ev.get("text"),
            "lastResult": ev.get("text"),
            "activityEventId": ev.get("eventId"),
            "activityKind": ev.get("kind"),
            "activitySource": ev.get("source"),
            "lastSeenAt": utc_iso_from_ms(at_ms),
            "lastSeenAtMs": at_ms,
            "lastSeenLabel": msk_label_from_ms(at_ms),
            "isRecent": recent,
        }
        by_fleet[aid] = entry

    # Gateway busy overlay for active agent
    if active:
        slot = by_fleet.setdefault(active, {"fleetId": active})
        slot["gatewayBusy"] = bool(is_busy)
        slot["gatewayAwaiting"] = bool(awaiting)
        if is_busy:
            # Current task from latest activity or generic
            if slot.get("lastActivity") and slot.get("isRecent"):
                slot["currentTask"] = slot["lastActivity"]
            elif slot.get("lastActivity"):
                slot["currentTask"] = slot["lastActivity"]
            else:
                slot["currentTask"] = "думает / ждёт approval" if awaiting else "выполняет задачу"
            slot["isBusy"] = True
        else:
            slot["isBusy"] = False

    # Feed: newest events across fleet
    feed_sorted = sorted(
        (e for e in all_events if e.get("text")),
        key=lambda e: int(e.get("atMs") or 0),
        reverse=True,
    )
    feed: list[dict[str, Any]] = []
    feed_seen: set[str] = set()
    for ev in feed_sorted:
        eid = str(ev.get("eventId") or "")
        if eid and eid in feed_seen:
            continue
        if eid:
            feed_seen.add(eid)
        feed.append(
            {
                "eventId": eid,
                "agentId": ev.get("agentId"),
                "kind": ev.get("kind"),
                "text": ev.get("text"),
                "at": utc_iso_from_ms(ev.get("atMs")),
                "atMs": ev.get("atMs"),
                "source": ev.get("source"),
            }
        )
        if len(feed) >= MAX_ACTIVITY_FEED:
            break

    meta = {
        "source": "audit+store+gateway+ingest",
        "checkedAt": datetime.now(MSK).strftime("%Y-%m-%dT%H:%M:%S+03:00"),
        "agentsWithActivity": len(by_fleet),
        "feedCount": len(feed),
        "gatewayBusy": bool(is_busy),
        "activeAgentId": active,
        "cacheTtlSec": ACTIVITY_CACHE_TTL_SEC,
    }

    with _lock:
        _cache["at"] = now
        _cache["by_fleet"] = by_fleet
        _cache["feed"] = feed
        _cache["meta"] = meta

    return by_fleet, feed, meta


def enrich_agents_with_activity(
    agents: list[dict],
    *,
    force: bool = False,
) -> tuple[list[dict], dict[str, Any]]:
    """Overlay lastActivity / lastResult / currentTask / isBusy onto agent list.

    Preserves existing status from apply_live_status (working/thinking/idle).
    Does not wipe task when no activity — keeps duty text.
    """
    by_fleet, feed, meta = collect_activity_by_fleet(force=force)
    ingest_by: dict[str, dict] = {}
    try:
        from ingest_activity import ingest_overlay_for_fleet

        ingest_by = ingest_overlay_for_fleet()
        # Merge ingest over audit so fresh user tasks win per fleetId
        for fid, slot in ingest_by.items():
            cur = by_fleet.get(fid) or {"fleetId": fid}
            # Prefer newer atMs
            if int(slot.get("lastSeenAtMs") or 0) >= int(cur.get("lastSeenAtMs") or 0):
                cur = dict(cur)
                cur.update({k: v for k, v in slot.items() if v is not None})
                by_fleet[fid] = cur
    except Exception:
        pass

    out: list[dict] = []
    for raw in agents:
        agent = dict(raw)
        fid = agent.get("fleetId")
        act = by_fleet.get(fid) if fid else None
        if act:
            if act.get("lastActivity"):
                agent["lastActivity"] = act["lastActivity"]
            if act.get("lastResult"):
                agent["lastResult"] = act["lastResult"]
            if act.get("lastSeenAt"):
                agent["lastSeenAt"] = act["lastSeenAt"]
            if act.get("lastSeenAtMs") is not None:
                agent["lastSeenAtMs"] = act["lastSeenAtMs"]
            if act.get("activityEventId"):
                agent["activityEventId"] = act["activityEventId"]
            if act.get("activityKind"):
                agent["activityKind"] = act["activityKind"]
            # Ingest task/plan: show as working so UI bubble + speak fire
            if act.get("forceWorking") and act.get("isRecent"):
                agent["status"] = "working"
                if act.get("currentTask"):
                    agent["currentTask"] = act["currentTask"]
                    agent["task"] = act["currentTask"]
            agent["isBusy"] = bool(
                agent.get("status") in {"working", "thinking"} or act.get("isBusy")
            )
            # When actively working, surface real activity as task
            if agent.get("status") in {"working", "thinking"}:
                if act.get("currentTask"):
                    agent["currentTask"] = act["currentTask"]
                    agent["task"] = act["currentTask"]
                elif act.get("lastActivity"):
                    agent["currentTask"] = act["lastActivity"]
                    agent["task"] = act["lastActivity"]
            elif act.get("lastActivity"):
                agent["currentTask"] = None
                # Keep duty task; expose last work separately via lastResult
        else:
            agent["isBusy"] = agent.get("status") in {"working", "thinking"}
        out.append(agent)

    activity_meta = dict(meta)
    activity_meta["feed"] = feed[:12]  # short preview on /api/agents
    return out, activity_meta


def get_activity_payload(*, force: bool = False) -> dict[str, Any]:
    by_fleet, feed, meta = collect_activity_by_fleet(force=force)
    return {
        "live": True,
        "meta": meta,
        "agents": list(by_fleet.values()),
        "feed": feed,
        "updatedAt": meta.get("checkedAt"),
    }


def status_items_from_feed(
    feed: list[dict],
    *,
    agents_by_fleet: dict[str, dict] | None = None,
    limit: int = 20,
) -> list[dict]:
    """Map activity feed → status.json done-like items (for merge)."""
    agents_by_fleet = agents_by_fleet or {}
    items: list[dict] = []
    for ev in feed[:limit]:
        aid = ev.get("agentId")
        agent = agents_by_fleet.get(aid) if aid else None
        name = None
        if agent:
            name = agent.get("name")
            role = agent.get("role")
            if name and role:
                name = f"{name} · {role}"
            elif role:
                name = role
        text = ev.get("text") or ""
        if name:
            text = f"{name}: {text}"
        items.append(
            {
                "id": f"live-{ev.get('eventId')}",
                "text": text,
                "at": ev.get("at") or utc_iso_from_ms(ev.get("atMs")),
                "agent": name,
                "live": True,
            }
        )
    return items


if __name__ == "__main__":
    payload = get_activity_payload(force=True)
    print(json.dumps({"meta": payload["meta"], "feed": payload["feed"][:8], "n": len(payload["agents"])}, ensure_ascii=False, indent=2))
