#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
fail=0
ok(){ echo "PASS $1"; }
bad(){ echo "FAIL $1"; fail=1; }

[[ -f index.html ]] && rg -q 'Korhal Command' index.html && rg -q 'AMBIENT_VOL' index.html && rg -q 'ZERG_RUSH' index.html && ok index.html || bad index.html
[[ -f server.py ]] && ok server.py || bad server.py
[[ -f live_activity.py ]] && ok live_activity.py || bad live_activity.py
[[ -f ingest_activity.py ]] && ok ingest_activity.py || bad ingest_activity.py
[[ -f mat_banks.json ]] && python3 - <<'PY' && ok mat_banks.json || bad mat_banks.json
import json
d=json.load(open("mat_banks.json"))
assert len(d["talk"])>=1000 and len(d["reply"])>=500 and len(d["store"])>=500
print(" banks", len(d["talk"]), len(d["reply"]), len(d["store"]))
PY
[[ -f icons/zergling.svg ]] && ok zergling.svg || bad zergling.svg
n=$(ls audio/*.ogg 2>/dev/null | wc -l)
[[ "$n" -ge 24 ]] && ok "audio($n)" || bad "audio($n)"
python3 -c "import live_activity, ingest_activity; print('imports ok')" && ok imports || bad imports
# version badge
rg -q 'v2026\.10\.07-0233' index.html && ok version-badge || bad version-badge

if [[ $fail -eq 0 ]]; then echo ALL PASSED; exit 0; else echo SOME FAILED; exit 1; fi
