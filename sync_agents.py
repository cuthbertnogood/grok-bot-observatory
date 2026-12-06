#!/usr/bin/env python3
"""Sync observatory agents.json with real fleet profiles under agent-data/agents."""
from __future__ import annotations

import json
import os
import re
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
AGENTS_PATH = ROOT / "agents.json"
FLEET_ROOT = Path("/home/box/agent-data/agents")
GATEWAY_JSON = Path("/home/box/agent-data/gateway.json")
ICONS_DIR = ROOT / "icons"

# Live busy/idle from sand-host gateway /health (read-only; never wakes agents).
HEALTH_CACHE_TTL_SEC = 2.0
HEALTH_HTTP_TIMEOUT_SEC = 0.8

PLACEHOLDER_NAMES = {
    "",
    "new bot",
    "new agent",
    "bot",
    "agent",
    "untitled",
    "unnamed",
    "test",
    "test bot",
}

# Unused StarCraft heroes with race + fallback icon (must exist under icons/).
HERO_POOL: list[dict[str, str]] = [
    {"name": "Abathur", "race": "zerg", "icon": "icons/infestor.svg"},
    {"name": "Fenix", "race": "protoss", "icon": "icons/artanis.svg"},
    {"name": "Stetmann", "race": "terran", "icon": "icons/science-vessel.svg"},
    {"name": "Rohana", "race": "protoss", "icon": "icons/selendis.svg"},
    {"name": "Alarak", "race": "protoss", "icon": "icons/dark-templar.svg"},
    {"name": "Vorazun", "race": "protoss", "icon": "icons/zeratul.svg"},
    {"name": "Dehaka", "race": "zerg", "icon": "icons/hydralisk.svg"},
    {"name": "Stukov", "race": "zerg", "icon": "icons/overlord.svg"},
    {"name": "Kerrigan", "race": "zerg", "icon": "icons/queen.svg"},
    {"name": "Tassadar", "race": "protoss", "icon": "icons/high-templar.svg"},
    {"name": "Zagara", "race": "zerg", "icon": "icons/queen.svg"},
    {"name": "Primal Queen", "race": "zerg", "icon": "icons/hydralisk.svg"},
    {"name": "Phoenix", "race": "protoss", "icon": "icons/karax.svg"},
    {"name": "Orlan", "race": "terran", "icon": "icons/ghost.svg"},
    {"name": "Mira Han", "race": "terran", "icon": "icons/nova.svg"},
    {"name": "Gabriel Tosh", "race": "terran", "icon": "icons/tychus.svg"},
    {"name": "Egon Stetmann", "race": "terran", "icon": "icons/raven.svg"},
    {"name": "Urun", "race": "protoss", "icon": "icons/artanis.svg"},
    {"name": "Mohandar", "race": "protoss", "icon": "icons/zeratul.svg"},
    {"name": "Niadra", "race": "zerg", "icon": "icons/infestor.svg"},
]

COLOR_POOL = [
    "#60a5fa", "#93c5fd", "#38bdf8", "#2563eb", "#7dd3fc", "#f59e0b",
    "#fb7185", "#a78bfa", "#a855f7", "#c084fc", "#84cc16", "#65a30d",
    "#fbbf24", "#eab308", "#22d3ee", "#06b6d4", "#94a3b8", "#cbd5e1",
    "#f9a8d4", "#fde68a", "#fdba74", "#86efac", "#ef4444", "#facc15",
    "#34d399", "#2dd4bf", "#818cf8", "#c084fc", "#f472b6", "#fb923c",
]

# Preferred mapping for known new bots (role name lowercased).
PREFERRED: dict[str, dict[str, str]] = {
    "application": {
        "name": "Rory Swann",
        "race": "terran",
        "room": "desk-c",
        "icon": "icons/siege-tank.svg",
        "task": "прикладной контур / мастерская",
    },
    "ai solo engineering": {
        "name": "Abathur",
        "race": "zerg",
        "room": "racks",
        "icon": "icons/infestor.svg",
        "task": "эволюция соло-инженерного контура",
    },
    "ai solo": {
        "name": "Fenix",
        "race": "protoss",
        "room": "desk-a",
        "icon": "icons/artanis.svg",
        "task": "соло-миссии флота",
    },
    "architect": {
        "name": "Stetmann",
        "race": "terran",
        "room": "studio",
        "icon": "icons/science-vessel.svg",
        "task": "схемы процессов и архитектура",
    },
}

ROOM_KEYS = [
    "warroom", "kitchen", "desk-a", "desk-b", "desk-c", "lounge", "racks", "studio",
]

RACE_ROTATION = ["terran", "zerg", "protoss"]

_sync_lock = threading.Lock()
_last_fleet_mtime: float = 0.0
_health_lock = threading.Lock()
_health_cache: dict[str, Any] = {"at": 0.0, "data": None, "error": None}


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


def norm_name(s: str | None) -> str:
    return re.sub(r"\s+", " ", (s or "").strip()).lower()


def is_placeholder(name: str) -> bool:
    return norm_name(name) in PLACEHOLDER_NAMES


def slugify(name: str) -> str:
    text = unicodedata.normalize("NFKD", name or "")
    text = text.encode("ascii", "ignore").decode("ascii")
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    text = text.strip("-") or "agent"
    return text[:48]


def unique_slug(base: str, used: set[str]) -> str:
    slug = base
    n = 2
    while slug in used:
        slug = f"{base}-{n}"
        n += 1
    used.add(slug)
    return slug


def fleet_mtime() -> float:
    if not FLEET_ROOT.is_dir():
        return 0.0
    latest = 0.0
    try:
        for child in FLEET_ROOT.iterdir():
            if not child.is_dir():
                continue
            profile = child / "profile.json"
            if profile.is_file():
                try:
                    latest = max(latest, profile.stat().st_mtime)
                except OSError:
                    pass
            try:
                latest = max(latest, child.stat().st_mtime)
            except OSError:
                pass
    except OSError:
        return latest
    return latest


def scan_fleet() -> list[dict[str, Any]]:
    """Return list of {fleetId, name, title, description} for real bots."""
    out: list[dict[str, Any]] = []
    if not FLEET_ROOT.is_dir():
        return out
    for child in sorted(FLEET_ROOT.iterdir()):
        if not child.is_dir():
            continue
        # skip non-uuid / meta folders
        name = child.name
        if name in {"active-agent.json", "audit-outbox.json"} or "." in name and not re.match(
            r"^[0-9a-f-]{36}$", name, re.I
        ):
            # uuid folders only
            if not re.match(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", name, re.I):
                continue
        profile_path = child / "profile.json"
        if not profile_path.is_file():
            continue
        try:
            with profile_path.open("r", encoding="utf-8") as f:
                profile = json.load(f)
        except (json.JSONDecodeError, OSError):
            continue
        bot_name = (profile.get("name") or "").strip()
        out.append(
            {
                "fleetId": name,
                "name": bot_name,
                "title": (profile.get("title") or "").strip(),
                "description": (profile.get("description") or "").strip(),
            }
        )
    return out


def least_crowded_room(agents: list[dict]) -> str:
    counts = Counter(a.get("room") for a in agents if a.get("room") in ROOM_KEYS)
    for k in ROOM_KEYS:
        counts.setdefault(k, 0)
    return min(ROOM_KEYS, key=lambda k: (counts[k], ROOM_KEYS.index(k)))


def next_race(agents: list[dict]) -> str:
    counts = Counter((a.get("race") or "terran").lower() for a in agents)
    return min(RACE_ROTATION, key=lambda r: (counts.get(r, 0), RACE_ROTATION.index(r)))


def next_color(agents: list[dict]) -> str:
    used = {a.get("color") for a in agents}
    for c in COLOR_POOL:
        if c not in used:
            return c
    return COLOR_POOL[len(agents) % len(COLOR_POOL)]


def pick_hero(used_names: set[str], preferred: dict[str, str] | None = None) -> dict[str, str]:
    if preferred and preferred.get("name") and preferred["name"] not in used_names:
        return {
            "name": preferred["name"],
            "race": preferred.get("race") or "terran",
            "icon": preferred.get("icon") or "icons/adjutant.svg",
        }
    for hero in HERO_POOL:
        if hero["name"] not in used_names:
            return dict(hero)
    # fallback: numbered generic
    n = 1
    while f"Unit-{n}" in used_names:
        n += 1
    return {"name": f"Unit-{n}", "race": "terran", "icon": "icons/adjutant.svg"}


def duty_from_profile(profile: dict[str, Any], fallback: str = "на связи с флотом") -> str:
    for key in ("title", "description"):
        val = (profile.get(key) or "").strip()
        if val:
            # first sentence / first ~60 chars, Russian-friendly
            cut = re.split(r"[.!\n]", val, maxsplit=1)[0].strip()
            if len(cut) > 72:
                cut = cut[:69].rstrip() + "…"
            if cut:
                return cut
    return fallback



def read_gateway_config() -> dict[str, Any]:
    """Read sand-host gateway.json (port/pid). Missing file → {}."""
    try:
        with GATEWAY_JSON.open("r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def gateway_base_url(cfg: dict[str, Any] | None = None) -> str | None:
    cfg = cfg if cfg is not None else read_gateway_config()
    try:
        port = int(cfg.get("port") or 0)
    except (TypeError, ValueError):
        port = 0
    if port <= 0:
        return None
    host = str(cfg.get("host") or "127.0.0.1").strip() or "127.0.0.1"
    # Prefer loopback for local observatory even if gateway binds 0.0.0.0
    if host in {"0.0.0.0", "::", "[::]"}:
        host = "127.0.0.1"
    return f"http://{host}:{port}"


def fetch_gateway_health(*, force: bool = False, timeout: float = HEALTH_HTTP_TIMEOUT_SEC) -> dict[str, Any] | None:
    """GET gateway /health. Cached briefly. Never authenticates or wakes agents."""
    now = time.time()
    with _health_lock:
        cached = _health_cache.get("data")
        at = float(_health_cache.get("at") or 0.0)
        if not force and cached is not None and (now - at) < HEALTH_CACHE_TTL_SEC:
            return dict(cached) if isinstance(cached, dict) else None
        if not force and cached is None and _health_cache.get("error") and (now - at) < HEALTH_CACHE_TTL_SEC:
            return None

    base = gateway_base_url()
    if not base:
        with _health_lock:
            _health_cache["at"] = now
            _health_cache["data"] = None
            _health_cache["error"] = "no-gateway-port"
        return None

    url = base.rstrip("/") + "/health"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "grok-bot-observatory/live-status"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            data = None
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, json.JSONDecodeError, OSError, ValueError) as exc:
        with _health_lock:
            _health_cache["at"] = now
            _health_cache["data"] = None
            _health_cache["error"] = f"{type(exc).__name__}: {exc}"
        return None

    with _health_lock:
        _health_cache["at"] = now
        _health_cache["data"] = data
        _health_cache["error"] = None
    return dict(data) if data else None


def apply_live_status(
    agents: list[dict],
    *,
    health: dict[str, Any] | None = None,
    host: dict[str, Any] | None = None,
) -> tuple[list[dict], dict[str, Any]]:
    """Overlay real idle/working/thinking from gateway /health onto agent list.

    Mapping (fleetId == activeAgentId):
      isBusy && busyOnlyAwaitingApproval → thinking
      isBusy → working
      else → idle

    Does not invent harvest or wake agents. Returns (agents, live_meta).
    """
    if health is None:
        health = fetch_gateway_health()

    cfg = read_gateway_config()
    base = gateway_base_url(cfg)
    port = cfg.get("port")
    live_meta: dict[str, Any] = {
        "source": "gateway:/health" if health is not None else "unavailable",
        "gateway": f"127.0.0.1:{port}" if port else None,
        "checkedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()) + "+03:00",
        "isBusy": bool(health.get("isBusy")) if health else False,
        "busyOnlyAwaitingApproval": bool(health.get("busyOnlyAwaitingApproval")) if health else False,
        "activeAgentId": (health.get("activeAgentId") if health else None),
        "lastBusyAtMs": health.get("lastBusyAtMs") if health else None,
        "workingCount": 0,
        "thinkingCount": 0,
        "idleCount": 0,
    }

    active = live_meta["activeAgentId"]
    is_busy = live_meta["isBusy"]
    awaiting = live_meta["busyOnlyAwaitingApproval"]

    out: list[dict] = []
    for raw in agents:
        agent = dict(raw)
        fid = agent.get("fleetId")
        if is_busy and fid and active and fid == active:
            agent["status"] = "thinking" if awaiting else "working"
        else:
            agent["status"] = "idle"
        st = agent["status"]
        if st == "working":
            live_meta["workingCount"] += 1
        elif st == "thinking":
            live_meta["thinkingCount"] += 1
        else:
            live_meta["idleCount"] += 1
        out.append(agent)

    if host is not None:
        if port:
            host["gateway"] = f"127.0.0.1:{port}"
            host["health"] = "/health"
        host["liveStatus"] = live_meta

    return out, live_meta


def load_agents_doc() -> dict:
    if not AGENTS_PATH.exists():
        return {"host": {"name": "Korhal Command"}, "agents": []}
    try:
        with AGENTS_PATH.open("r", encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError):
        return {"host": {"name": "Korhal Command"}, "agents": []}
    if not isinstance(data, dict):
        return {"host": {"name": "Korhal Command"}, "agents": []}
    if not isinstance(data.get("agents"), list):
        data["agents"] = []
    return data


def sync_agents(*, force: bool = False, quiet: bool = False) -> dict[str, Any]:
    """Reconcile agents.json with fleet profiles. Returns summary dict."""
    global _last_fleet_mtime
    with _sync_lock:
        mtime = fleet_mtime()
        if not force and _last_fleet_mtime and mtime <= _last_fleet_mtime:
            doc = load_agents_doc()
            host = doc.get("host") if isinstance(doc.get("host"), dict) else {}
            agents, live_meta = apply_live_status(list(doc.get("agents") or []), host=host)
            # Refresh statuses on disk when live overlay differs (quiet fleet → idle).
            disk_status = {(a.get("id"), a.get("status")) for a in (doc.get("agents") or []) if isinstance(a, dict)}
            new_status = {(a.get("id"), a.get("status")) for a in agents}
            changed = disk_status != new_status
            if changed:
                atomic_write(AGENTS_PATH, {"host": host, "agents": agents})
            return {
                "added": [],
                "kept": len(agents),
                "skipped": [],
                "removed": [],
                "updated": [],
                "changed": changed,
                "agents": agents,
                "host": host,
                "live": live_meta,
            }

        fleet = scan_fleet()
        fleet_by_id = {f["fleetId"]: f for f in fleet}
        fleet_by_role = {}
        for f in fleet:
            key = norm_name(f["name"])
            if key and not is_placeholder(f["name"]):
                fleet_by_role.setdefault(key, f)

        doc = load_agents_doc()
        agents: list[dict] = list(doc.get("agents") or [])
        host = doc.get("host") or {}

        used_ids: set[str] = set()
        used_names: set[str] = {a.get("name") for a in agents if a.get("name")}
        matched_fleet_ids: set[str] = set()
        matched_roles: set[str] = set()

        added: list[dict] = []
        updated: list[str] = []
        skipped: list[str] = []
        removed: list[str] = []

        # Pass 1: match existing agents to fleet
        for agent in agents:
            if agent.get("id"):
                used_ids.add(agent["id"])
            fid = agent.get("fleetId")
            role_key = norm_name(agent.get("role"))
            matched = None
            if fid and fid in fleet_by_id:
                matched = fleet_by_id[fid]
            elif role_key and role_key in fleet_by_role:
                matched = fleet_by_role[role_key]

            if matched:
                matched_fleet_ids.add(matched["fleetId"])
                matched_roles.add(norm_name(matched["name"]))
                # attach fleetId if missing
                if not agent.get("fleetId"):
                    agent["fleetId"] = matched["fleetId"]
                    updated.append(agent.get("id") or agent.get("role") or "?")
                # update role if renamed (keep SC name)
                new_role = matched["name"]
                if new_role and agent.get("role") != new_role:
                    agent["role"] = new_role
                    updated.append(agent.get("id") or new_role)
                # refresh task lightly from title/description only if task empty
                if not (agent.get("task") or "").strip():
                    agent["task"] = duty_from_profile(matched)
                    updated.append(agent.get("id") or "?")

        # Pass 2: add unmatched fleet bots
        for bot in fleet:
            if bot["fleetId"] in matched_fleet_ids:
                continue
            if is_placeholder(bot["name"]):
                skipped.append(f"{bot['fleetId'][:8]}:{bot['name'] or '(empty)'}")
                continue
            role_key = norm_name(bot["name"])
            if role_key in matched_roles:
                continue
            # also skip if an existing agent already has this role (hand-crafted)
            if any(norm_name(a.get("role")) == role_key for a in agents):
                matched_roles.add(role_key)
                continue

            pref = PREFERRED.get(role_key)
            hero = pick_hero(used_names, pref)
            used_names.add(hero["name"])
            base_slug = slugify(bot["name"])
            agent_id = unique_slug(base_slug, used_ids)

            room = (pref or {}).get("room") or least_crowded_room(agents)
            race = (pref or {}).get("race") or hero["race"] or next_race(agents)
            icon = (pref or {}).get("icon") or hero["icon"]
            if not (ROOT / icon).is_file():
                icon = "icons/adjutant.svg"
            task = (pref or {}).get("task") or duty_from_profile(bot)

            entry = {
                "id": agent_id,
                "name": hero["name"],
                "role": bot["name"],
                "race": race,
                "model": "grok",
                "status": "idle",
                "task": task,
                "room": room,
                "color": next_color(agents),
                "icon": icon,
                "fleetId": bot["fleetId"],
            }
            agents.append(entry)
            added.append({"id": agent_id, "name": hero["name"], "role": bot["name"], "fleetId": bot["fleetId"]})
            matched_fleet_ids.add(bot["fleetId"])
            matched_roles.add(role_key)

        # Pass 3: remove agents that have fleetId but fleet gone
        kept_agents: list[dict] = []
        for agent in agents:
            fid = agent.get("fleetId")
            if fid and fid not in fleet_by_id:
                removed.append(agent.get("id") or fid)
                continue
            kept_agents.append(agent)
        agents = kept_agents

        # Live busy/idle from gateway (also fixes baked-in demo "working" in JSON).
        agents, live_meta = apply_live_status(agents, host=host if isinstance(host, dict) else None)

        changed = bool(added or removed or updated)
        # Persist status overlay when it differs from disk or roster changed.
        disk = load_agents_doc()
        disk_status = {(a.get("id"), a.get("status")) for a in (disk.get("agents") or []) if isinstance(a, dict)}
        new_status = {(a.get("id"), a.get("status")) for a in agents}
        status_changed = disk_status != new_status
        if changed or force or status_changed:
            out_doc = {"host": host, "agents": agents}
            atomic_write(AGENTS_PATH, out_doc)
            changed = changed or status_changed

        _last_fleet_mtime = mtime or fleet_mtime()

        summary = {
            "added": added,
            "kept": len(agents),
            "skipped": skipped,
            "removed": removed,
            "updated": sorted(set(updated)),
            "changed": changed,
            "agents": agents,
            "host": host,
            "live": live_meta,
        }
        if not quiet:
            print(
                f"sync_agents: added={len(added)} kept={len(agents)} "
                f"skipped={len(skipped)} removed={len(removed)} updated={len(set(updated))}",
                flush=True,
            )
            for a in added:
                print(f"  + {a['id']} · {a['name']} · role={a['role']}", flush=True)
            for s in skipped:
                print(f"  · skipped {s}", flush=True)
            for r in removed:
                print(f"  - removed {r}", flush=True)
        return summary


def sync_if_stale() -> dict[str, Any]:
    """Lightweight: sync only when fleet mtime advanced."""
    return sync_agents(force=False, quiet=True)


if __name__ == "__main__":
    sync_agents(force=True, quiet=False)
