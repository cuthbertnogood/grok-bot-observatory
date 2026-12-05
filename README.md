# Grok Bot Observatory

Public floor map for agents running on a [Grok Bot](https://x.ai/bot) / OpenClaw host.

This is **not** the Control UI and **not** a gateway admin panel. Safe to expose in a browser. Keep OpenClaw itself (`127.0.0.1:18789`) on localhost only.

**Live demo:** https://cuthbertnogood.github.io/grok-bot-observatory/

## What's inside

| File | Role |
| --- | --- |
| [`index.html`](index.html) | Static observatory page |
| [`agents.json`](agents.json) | Shift roster: rooms, roles, tasks |
| `office.jpg` | Optional office map (grid fallback if missing) |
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

---

## На русском

Публичная витрина работы агентов на хосте Grok Bot / OpenClaw.

Это **не** Control UI и **не** админка gateway. Сюда можно пускать браузер. Сам OpenClaw (`127.0.0.1:18789`) наружу не открывать.

Демо: https://cuthbertnogood.github.io/grok-bot-observatory/

### Файлы

- `index.html` — страница
- `agents.json` — состав смены, комнаты, задачи
- `office.jpg` — опциональная карта офиса (если нет, рисуется сетка)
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
