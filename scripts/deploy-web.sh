#!/usr/bin/env bash
# Build the web app with production env from .env / keys/, check the output for secrets, deploy to
# Vercel production, then fetch the live pages unauthenticated. Secrets are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f .env.local apps/web/.env.local
export RPC_URL=$(grep "^RPC_URLS=" .env | cut -d= -f2- | cut -d, -f1)
export WEB_VIEW_KEY=$(grep "^WEB_VIEW_KEY=" .env | cut -d= -f2-)
export WEB_FAUCET_SECRET="$(cat keys/web-faucet.json)"
export PM_AMM_FAUCET_URL=$(grep "^PM_AMM_FAUCET_URL=" .env | cut -d= -f2-)
node scripts/export-evidence.mjs
[ -z "$(git status --porcelain evidence)" ] || echo "NOTE: evidence/council changed in this deploy; commit it so the repo matches the site"
vercel build --prod > logs/vercel-build.log 2>&1 || { sed -E 's/api-key=[A-Za-z0-9-]+/api-key=REDACTED/g' logs/vercel-build.log | tail -30; exit 1; }
grep -q "check-client-secrets OK" logs/vercel-build.log || { echo "client secret check missing"; exit 1; }
[ -z "$(find .vercel/output -name '.env*')" ] || { echo ".env file in build output"; exit 1; }
[ "$(grep -rlF "$WEB_VIEW_KEY" .vercel/output | wc -l)" = 0 ] || { echo "view key found in build output"; exit 1; }
vercel deploy --prebuilt --prod --yes > logs/vercel-deploy.log 2>&1 || { tail -20 logs/vercel-deploy.log; exit 1; }
echo "deployed: $(grep -oE 'https://[a-z0-9.-]+vercel.app' logs/vercel-deploy.log | tail -1)"
for p in / /analysts /my-calls /traction /about /status /api/calls /api/v1/calls "$@"; do
  printf "%-60s %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "https://precall-solana.vercel.app$p")"
done
