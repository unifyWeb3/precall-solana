#!/usr/bin/env bash
# Build the web app with production env from .env / keys/, check the output for secrets, deploy to
# Vercel production, then fetch the live pages unauthenticated. Secrets are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f .env.local apps/web/.env.local
# The web app has its own RPC key (WEB_RPC_URL), separate from the worker's RPC_URLS. No silent
# fallback: without it the deploy stops, unless ALLOW_SHARED_RPC=1 is set on purpose.
export WEB_RPC_URL=$(grep "^WEB_RPC_URL=" .env | cut -d= -f2- || true)
if [ -z "$WEB_RPC_URL" ]; then
  if [ "${ALLOW_SHARED_RPC:-}" = 1 ]; then
    echo "WARNING: WEB_RPC_URL missing; ALLOW_SHARED_RPC=1, so the web build uses the worker's first RPC_URLS entry"
    export WEB_RPC_URL=$(grep "^RPC_URLS=" .env | cut -d= -f2- | cut -d, -f1)
  else
    echo "WEB_RPC_URL is not set in .env (the web app's own RPC key). Add it, or rerun with ALLOW_SHARED_RPC=1."; exit 1
  fi
fi
case "$WEB_RPC_URL" in https://*) ;; *) echo "WEB_RPC_URL must be a full https:// RPC URL (e.g. https://devnet.helius-rpc.com/?api-key=...), not a bare key"; exit 1;; esac
# The live functions read their env from the Vercel project at runtime, not from this build.
vercel env ls production 2>/dev/null | grep -qw WEB_RPC_URL || { echo "WEB_RPC_URL is not set in the Vercel project (production); the site would fail at runtime. Set it first."; exit 1; }
export WEB_VIEW_KEY=$(grep "^WEB_VIEW_KEY=" .env | cut -d= -f2-)
export WEB_FAUCET_SECRET="$(cat keys/web-faucet.json)"
export PM_AMM_FAUCET_URL=$(grep "^PM_AMM_FAUCET_URL=" .env | cut -d= -f2-)
SITE_URL_ENV=$(grep "^NEXT_PUBLIC_SITE_URL=" .env | cut -d= -f2- || true)
[ -z "$SITE_URL_ENV" ] || export NEXT_PUBLIC_SITE_URL="$SITE_URL_ENV"
# The commit this deploy is built from, shown at /api/health ("-dirty" if tracked files differ from it).
export NEXT_PUBLIC_BUILD_COMMIT="$(git rev-parse --short HEAD)$(git diff --quiet HEAD -- . ':!evidence' ':!docs/OWN_WALLETS.md' || echo -dirty)"
echo "build commit: $NEXT_PUBLIC_BUILD_COMMIT"
# Practice wallet (browser keypair, devnet only) is off unless .env has PRACTICE_WALLET=1.
[ "$(grep "^PRACTICE_WALLET=" .env | cut -d= -f2- || true)" = 1 ] && export NEXT_PUBLIC_PRACTICE_WALLET=1 || export NEXT_PUBLIC_PRACTICE_WALLET=0
echo "practice wallet flag: $NEXT_PUBLIC_PRACTICE_WALLET"
node scripts/export-evidence.mjs
node scripts/export-wallets.mjs
[ -z "$(git status --porcelain evidence docs/OWN_WALLETS.md)" ] || echo "NOTE: evidence/council or docs/OWN_WALLETS.md changed in this deploy; commit it so the repo matches the site"
vercel build --prod > logs/vercel-build.log 2>&1 || { sed -E 's/api-key=[A-Za-z0-9-]+/api-key=REDACTED/g' logs/vercel-build.log | tail -30; exit 1; }
grep -q "check-client-secrets OK" logs/vercel-build.log || { echo "client secret check missing"; exit 1; }
[ -z "$(find .vercel/output -name '.env*')" ] || { echo ".env file in build output"; exit 1; }
[ "$(grep -rlF "$WEB_VIEW_KEY" .vercel/output | wc -l)" = 0 ] || { echo "view key found in build output"; exit 1; }
vercel deploy --prebuilt --prod --yes > logs/vercel-deploy.log 2>&1 || { tail -20 logs/vercel-deploy.log; exit 1; }
echo "deployed: $(grep -oE 'https://[a-z0-9.-]+vercel.app' logs/vercel-deploy.log | tail -1)"
for p in / /analysts /my-calls /traction /about /status /api/calls /api/v1/calls "$@"; do
  printf "%-60s %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "https://precall-solana.vercel.app$p")"
done
