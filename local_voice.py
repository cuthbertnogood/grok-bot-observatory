#!/usr/bin/env python3
"""Local voice-line picker for Observatory (no OpenRouter / no Jev)."""
from __future__ import annotations

import re
from typing import Any

_MAT_RE = re.compile(
    r"(ху[йеёя]|бля|пизд|еба|ёба|ебл|ебан|сука|муда|говно|хер|нахуй|нахуя|заеб|охуе|пох[уу]|пиздец|ебнут|дрист|жоп)",
    re.I,
)
_MAX = 28


def _tag(text: str, agent: dict[str, Any]) -> str:
    task = str(agent.get("task") or "")
    last_result = str(agent.get("lastResult") or agent.get("last_result") or "")
    if text and (text == task or text == last_result or (task and text in task) or (last_result and text in last_result)):
        return "log"
    if _MAT_RE.search(text or ""):
        return "mat"
    if any(k in (text or "").lower() for k in ("готов", "сдан", "доклад", "план", "архив", "синхрон", "добыл", "несёт", "сдал")):
        return "log"
    return "status"


def _pick(candidates: list[str], last: str, prefer_log: bool) -> str:
    logs = [c for c in candidates if c and c != last and not _MAT_RE.search(c)]
    mats = [c for c in candidates if c and c != last and _MAT_RE.search(c)]
    pool = (logs if prefer_log else mats) or logs or mats or candidates
    for c in pool:
        if c and c != last:
            return c
    return candidates[0] if candidates else ""


def pick_phrase(body: dict[str, Any]) -> dict[str, Any]:
    last = str(body.get("last") or "")
    prefer = str(body.get("prefer") or "").strip().lower()
    agent = body.get("agent") if isinstance(body.get("agent"), dict) else {}
    exclude = {str(x).strip() for x in (body.get("exclude") or []) if str(x).strip()}
    raw = body.get("candidates") or []
    candidates: list[str] = []
    seen: set[str] = set()
    for item in raw:
        s = str(item or "").strip()
        if not s or s in seen or s == last or s in exclude:
            continue
        seen.add(s)
        candidates.append(s)
        if len(candidates) >= _MAX:
            break
    if not candidates and prefer != "mat":
        for item in raw:
            s = str(item or "").strip()
            if not s or s in seen or s == last:
                continue
            seen.add(s)
            candidates.append(s)
            if len(candidates) >= _MAX:
                break
    if not candidates:
        return {"phrase": last or "", "source": "empty", "model": None}
    prefer_log = prefer == "log" or (prefer != "mat" and any(_tag(c, agent) == "log" for c in candidates))
    phrase = _pick(candidates, last, prefer_log=prefer_log)
    return {"phrase": phrase, "source": "local", "model": None}
