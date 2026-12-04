#!/usr/bin/env bash
# Deploy the Precall worker to a VPS (devnet only). Run from anywhere:
#   deploy/deploy.sh user@host              # code + install + restart
#   deploy/deploy.sh user@host --copy-keys  # also copy the worker's devnet keys (first deploy)
# Remote layout: /opt/precall/precall-solana (code), /opt/precall/research (STATUS, OPS_LOG,
# HEARTBEAT), service user "precall". The server's .env is NOT copied: put it at
# /opt/precall/precall-solana/.env yourself (chmod 600). node 22+ and pnpm must be installed.
set -euo pipefail
HOST="${1:?usage: deploy/deploy.sh user@host [--copy-keys]}"
COPY_KEYS="${2:-}"
REMOTE=/opt/precall
cd "$(dirname "$0")/.."   # precall-solana

# Devnet only: refuse if the local .env names another cluster.
cluster="$(grep -E '^CLUSTER=' .env 2>/dev/null | cut -d= -f2- | tr -d '"' || true)"
if [ -n "$cluster" ] && [ "$cluster" != "devnet" ]; then echo "CLUSTER=$cluster in .env: this deploy is devnet-only" >&2; exit 1; fi

# One worker at a time: the lease is a lockfile on each machine, so it cannot see the laptop.
if tmux has-session -t precall-worker 2>/dev/null; then
  echo "The laptop worker is running (tmux session precall-worker). Stop it first: tmux kill-session -t precall-worker" >&2
  exit 1
fi

ssh "$HOST" "sudo id -u precall >/dev/null 2>&1 || sudo useradd --system --create-home --shell /usr/sbin/nologin precall
sudo mkdir -p $REMOTE/precall-solana $REMOTE/research && sudo chown -R \$(id -un) $REMOTE"

# Code: everything except dependencies, keys, secrets, build output, local runtime state and caches
# (apps/worker/cache holds plaintext reveal secrets: the VPS restores them from the on-chain backups).
rsync -az --delete \
  --exclude node_modules --exclude keys --exclude .env --exclude '.env.*' --exclude target --exclude .anchor \
  --exclude logs --exclude run --exclude apps/worker/cache --exclude .next --exclude research --exclude .git \
  ./ "$HOST:$REMOTE/precall-solana/"
ssh "$HOST" "ln -sfn ../research $REMOTE/precall-solana/research"
# Seed STATUS/OPS_LOG once; after that the VPS keeps its own.
rsync -az --ignore-existing ../research/STATUS.md ../research/OPS_LOG.md "$HOST:$REMOTE/research/"

if [ "$COPY_KEYS" = "--copy-keys" ]; then
  # Least privilege: only the keys the worker signs with. Never upgrade-authority, admin, the
  # program keypair, deploy buffers or test/demo wallets. All are devnet keys (no mainnet keys exist).
  WORKER_KEYS="treasury resolver relayer desk-sharp desk-volume"
  ssh "$HOST" "mkdir -p $REMOTE/precall-solana/keys && chmod 700 $REMOTE/precall-solana/keys"
  for k in $WORKER_KEYS; do rsync -a --chmod=F600 "keys/$k.json" "$HOST:$REMOTE/precall-solana/keys/$k.json"; done
  echo "copied keys: $WORKER_KEYS"
fi

ssh "$HOST" "set -e
cd $REMOTE/precall-solana
test -f .env || { echo 'missing $REMOTE/precall-solana/.env (copy it, chmod 600)' >&2; exit 1; }
grep -qE '^CLUSTER=(devnet)?\$' .env || ! grep -qE '^CLUSTER=' .env || { echo 'server .env CLUSTER is not devnet' >&2; exit 1; }
for k in treasury resolver relayer desk-sharp desk-volume; do test -f keys/\$k.json || { echo \"missing keys/\$k.json (rerun with --copy-keys)\" >&2; exit 1; }; done
pnpm install --frozen-lockfile
sudo chown -R precall:precall $REMOTE
sudo cp deploy/precall-worker.service deploy/precall-heartbeat.service deploy/precall-heartbeat.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now precall-heartbeat.timer
sudo systemctl enable precall-worker
sudo systemctl restart precall-worker
sleep 5
systemctl --no-pager --lines=5 status precall-worker"
echo "deployed. logs: ssh $HOST 'tail -f $REMOTE/precall-solana/logs/worker.log'"
