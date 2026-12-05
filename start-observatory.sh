#!/usr/bin/env bash
set -euo pipefail
cd /home/box/grok-bot-observatory

/usr/bin/python3 /home/box/grok-bot-observatory/rotate_logs.py || true

# Nova TTS daemon (RVC kept warm on :8099)
if ! ss -tln | rg -q '127\.0\.0\.1:8099'; then
  mkdir -p /workspace/starcraft-tts/tmp /home/box/grok-bot-observatory/tts-cache
  /workspace/starcraft-tts/.venv311/bin/python -u \
    /workspace/starcraft-tts/scripts/nova_tts_daemon.py \
    >>/workspace/starcraft-tts/tmp/nova_daemon.log 2>&1 &
  echo $! > /workspace/starcraft-tts/tmp/nova_daemon.pid
  disown || true
fi

# Ensure server is up
if ! ss -tln | rg -q '127\.0\.0\.1:8088'; then
  /usr/bin/python3 /home/box/grok-bot-observatory/server.py \
    >>/home/box/grok-bot-observatory/server-8088.out 2>&1 &
  echo $! > /home/box/grok-bot-observatory/server-8088.pid
  disown || true
  sleep 0.6
fi

# Post-build / post-start smoke tests
/usr/bin/python3 /home/box/grok-bot-observatory/tests/post_build_test.py
