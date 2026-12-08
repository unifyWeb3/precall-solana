#!/usr/bin/env bash
# Run once after the laptop boots (WSL shell): starts the worker and keep-awake tmux sessions if they
# are missing, then prints worker health and the next deadlines in 6 lines. Reads no secrets.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="${SITE:-https://precall-solana.vercel.app}"

# 1. Worker: scripts/worker-start.sh is idempotent (tmux session "precall-worker").
if tmux has-session -t precall-worker 2>/dev/null; then w="already running"; else bash "$ROOT/scripts/worker-start.sh" >/dev/null 2>&1; sleep 2; tmux has-session -t precall-worker 2>/dev/null && w="started" || w="FAILED to start (run: bash scripts/worker-start.sh)"; fi
# 2. Keep Windows awake while this session lives (ES_CONTINUOUS | ES_SYSTEM_REQUIRED, renewed every minute).
if tmux has-session -t keepawake 2>/dev/null; then k="already running"; else
  tmux new-session -d -s keepawake "powershell.exe -NoProfile -Command \"Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\\\"kernel32.dll\\\")] public static extern uint SetThreadExecutionState(uint f);'; while (\\\$true) { [W.P]::SetThreadExecutionState(2147483649) | Out-Null; Start-Sleep 60 }\""
  sleep 2; tmux has-session -t keepawake 2>/dev/null && k="started" || k="FAILED to start"
fi
echo "1 worker tmux: $w"
echo "2 keep-awake tmux: $k"
H="$(curl -s --max-time 20 "$SITE/api/health")"
python3 - "$H" <<'PY'
import sys, json
try: d = json.loads(sys.argv[1]); w = d["worker"]
except Exception: print("3 heartbeat: /api/health unreachable"); print("4 last tick: unknown"); sys.exit(0)
age = w.get("lastHeartbeatAgeSecs")
print(f"3 heartbeat: {age if age is not None else '?'} s ago ({'fresh' if w.get('fresh') else 'STALE: the worker ticks every 10 min; wait 10 min and rerun'})")
print(f"4 last tick: #{w.get('tick')} https://explorer.solana.com/tx/{w.get('signature')}?cluster=devnet  site build {d.get('build',{}).get('commit')}")
PY
curl -s --max-time 20 "$SITE/api/v1/calls" | python3 -c '
import sys, json
from datetime import datetime, timezone
try: calls = json.load(sys.stdin)["calls"]
except Exception: calls = None
if calls is None: print("5 next deadline: /api/v1/calls unreachable"); print("6 next deadline: -"); sys.exit(0)
now = datetime.now(timezone.utc)
todo = sorted((c for c in calls if c.get("status") not in ("settled", "closed")), key=lambda c: c["kickoff"])
for i in range(2):
    if i < len(todo):
        c = todo[i]; k = datetime.fromisoformat(c["kickoff"].replace("Z", "+00:00"))
        when = "trading closes kickoff+15 min" if k > now else "worker resolves and settles after the market ends"
        m, st = c["match"][:44], c["status"]
        print(f"{5+i} next: {m} kickoff {k:%m-%d %H:%M}Z, {st}, {when}")
    else: print(f"{5+i} next: none")
'
