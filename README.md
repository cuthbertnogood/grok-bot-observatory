# Grok Bot Observatory

Public floor map for agents running on a [Grok Bot](https://x.ai/bot) / OpenClaw host.

This is **not** the Control UI and **not** a gateway admin panel. Safe to expose in a browser. Keep OpenClaw itself (`127.0.0.1:18789`) on localhost only.

**Live demo:** https://cuthbertnogood.github.io/grok-bot-observatory/

## What's inside

| File | Role |
| --- | --- |
| [`index.html`](index.html) | Korhal Command page (agents walk as StarCraft-themed units) |
| [`agents.json`](agents.json) | Shift roster: rooms, roles, tasks, icon paths (`icon` → `icons/*.svg`) |
| [`icons/`](icons/) | Original SVG sprites (front, side, back) — CC0, see `icons/LICENSE.txt` |
| [`audio/`](audio/) | Ambient audio (CC0 / self-gen, see `audio/LICENSE.txt`) |
| [`server.py`](server.py) | Local observatory server |
| [`BOT_PROMPT.md`](BOT_PROMPT.md) | Prompt you can hand to Grok Bot / OpenClaw to deploy this |

## Quick start on the host

```bash
cd ~
git clone https://github.com/cuthbertnogood/grok-bot-observatory.git
cd grok-bot-observatory
python3 -m http.server 8088 --bind 127.0.0.1
```

Open: `http://127.0.0.1:8088`

Expose only this port (Tailscale Serve or Caddy + basic auth). Do **not** proxy port `18789`.

Optional live health (localhost only) — insert before `</body>` in `index.html`:

```html
<script>
  window.OBSERVATORY = { healthUrl: "http://127.0.0.1:18789/health" };
</script>
```

## Edit the roster

Update `agents.json`. Rooms: `warroom`, `kitchen`, `desk-a`, `desk-b`, `desk-c`, `lounge`, `racks`, `studio`.

## License

MIT.

Sprites: CC0 / original, see `icons/LICENSE.txt`. No Blizzard assets. Audio: see `audio/LICENSE.txt`.

### Repository history (third-party assets)

Commits before `5f9c85b` (Dec 2026) included third-party game portrait PNGs under `icons/` and map backgrounds under `backgrounds/`. Those files were **removed** in `5f9c85b`; the live GitHub Pages site no longer serves them. Cloning an old revision can still expose removed binaries in git history — use current `main` for demos and links.

---

## На русском

Публичная витрина работы агентов на хосте Grok Bot / OpenClaw.

Это **не** Control UI и **не** админка gateway. Сюда можно пускать браузер. Сам OpenClaw (`127.0.0.1:18789`) наружу не открывать.

Демо: https://cuthbertnogood.github.io/grok-bot-observatory/

### Файлы

- `index.html` — страница
- `agents.json` — состав смены, комнаты, задачи
- карта — CSS grid-fallback (PNG-фонов нет)
- `BOT_PROMPT.md` — текст для Grok Bot / OpenClaw

### Развёртывание

```bash
cd ~
git clone https://github.com/cuthbertnogood/grok-bot-observatory.git
cd grok-bot-observatory
python3 -m http.server 8088 --bind 127.0.0.1
```

Открыть: `http://127.0.0.1:8088`

Наружу отдавай только этот порт через Tailscale Serve или Caddy с basic auth. Не проксируй `18789`.


### Состав смены и спрайты

Править `agents.json`. Комнаты: `warroom`, `kitchen`, `desk-a`, `desk-b`, `desk-c`, `lounge`, `racks`, `studio`.

Спрайты — оригинальные SVG в `icons/` (front/side/back), CC0, см. `icons/LICENSE.txt`. Blizzard-ассетов нет. Фон карты — CSS grid-fallback (без PNG карт). Амбиент — в `audio/`. Сервер: `server.py`, запуск: `./start-observatory.sh`.

### Публикация задачи на карту (ingest)

Когда пользователь ставит задачу агенту — обсерватория должна **сразу** показать gist и озвучить его (не ждать stale audit).

```bash
curl -sS -X POST http://127.0.0.1:8088/api/ingest \
  -H 'Content-Type: application/json' \
  -d '{"agent":"WEB Server","text":"краткий gist задачи"}'
```

Алиасы: `/api/task`. Поля: `agent`|`agentId`|`agentName` (id / name / role / fleetId), `text`|`summary`, `kind`?: `task`|`plan`|`done`.

CLI: `python3 /home/box/grok-bot-observatory/ingest_activity.py -a "WEB Server" -t "gist"`

### Тесты после запуска

```bash
./test.sh
# или вместе со стартом сервера:
./start-observatory.sh
```

Проверяют: синтаксис JS, agents.json, иконки (включая side/back), очередь речи, HTTP API.

### Озвучка

Talk/reply/store баблы выбираются локально (`local_voice.py` / `pickFresh` в `index.html`). TTS: Nova RVC через `POST /api/tts`, кэш в `tts-cache/` (в репозиторий не входит).

## Ingest, tests, and voice

Post a task gist to the map (and speak it) without waiting for a stale audit:

```bash
curl -sS -X POST http://127.0.0.1:8088/api/ingest \
  -H 'Content-Type: application/json' \
  -d '{"agent":"WEB Server","text":"short task gist"}'
```

Sprites: CC0 / original SVG in `icons/` (front, side, back) — see `icons/LICENSE.txt`. No Blizzard assets. Map uses CSS grid-fallback (no map PNG). Ambient audio in `audio/`. Run `./start-observatory.sh` or `./test.sh` after changes. TTS cache (`tts-cache/`) is not committed.
