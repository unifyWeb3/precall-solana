#!/usr/bin/env bash
# Start the worker in tmux session `precall-worker` unless it is already running, then stay alive while
# it runs (so the wsl.exe that launched us keeps the WSL distro up). Called at Windows logon by the
# scheduled task that scripts/worker-autostart.ps1 registers; safe to run by hand.
set -u
export PATH="$HOME/.local/node-v24.22.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin"
cd "$(dirname "$0")/.."
if ! tmux has-session -t precall-worker 2>/dev/null; then
  tmux new-session -d -s precall-worker "cd '$PWD' && pnpm worker:loop"
  echo "$(date -u '+%F %H:%M') worker-start: started tmux precall-worker" >> ../research/worker-autostart.log
fi
while tmux has-session -t precall-worker 2>/dev/null; do sleep 60; done
