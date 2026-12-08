#!/usr/bin/env bash
# After every web deploy (user rule, 2026-12-07; fixed wallet since 2026-12-08): our persistent check wallet runs unlock -> back on an open
# practice round on the live site, and earlier fresh-run wallets claim on settled practice rounds.
# The new wallet is recorded as ours (research/OWN_WALLETS.md, exported to docs/OWN_WALLETS.md) so traction never counts it.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${1:-https://precall-solana.vercel.app}"
red() { sed -E 's/api-key=[A-Za-z0-9-]+/api-key=REDACTED/g' | grep -v bigint; }
CALL=$(curl -sf "$SITE/api/v1/calls?kind=practice" | python3 -c "import json,sys; c=[x for x in json.load(sys.stdin)['calls'] if x['unlock_open']]; c.sort(key=lambda x: (not x['match'].startswith('Practice round'), x['kickoff'])); print(c[0]['id'] if c else '')")
[ -n "$CALL" ] || { echo "no practice round open for unlocks"; exit 1; }
# One persistent check wallet (keys/check-wallet.json, in docs/OWN_WALLETS.md before every build), never a new one.
NAME="check-wallet"
[ -f keys/$NAME.json ] || { echo "keys/$NAME.json missing"; exit 1; }
echo "== $(date -u +%FT%TZ) $NAME on $CALL ($SITE)"
cd apps/web
REUSE=1 FUND_SOL=0.004 timeout 300 npx tsx --env-file=../../.env ../../scripts/debug/fresh-wallet-run.ts "$CALL" "$NAME" "$SITE" 2>&1 | red | tee /dev/stderr | grep -q "^done in" || { echo "FRESH RUN FAILED"; exit 1; }
ADDR=$(node -e "const {Keypair}=require('@solana/web3.js');console.log(Keypair.fromSecretKey(Uint8Array.from(require('../../keys/$NAME.json'))).publicKey.toBase58())")
python3 - "$ADDR" "$NAME" <<'PY'
import sys
p='../../../research/OWN_WALLETS.md'; a,n=sys.argv[1],sys.argv[2]
s=open(p).read()
if a not in s:
    h='## Own (excluded)'; i=s.index(h); j=s.index('|---|---|---|',i)+len('|---|---|---|')
    s=s[:j]+f'\n| {a} | {n} (keys/) | post-deploy fresh-wallet check |'+s[j:]
    open(p,'w').write(s)
PY
node ../../scripts/export-wallets.mjs  # keep docs/OWN_WALLETS.md (committed) in step
timeout 300 npx tsx --env-file=../../.env ../../scripts/debug/claim-pending.ts "$SITE" 2>&1 | red
echo "| $(date -u '+%Y-%m-%d %H:%M') | post-deploy check: $NAME ($ADDR, ours) unlock + back on practice $CALL; pending fresh-run claims made | live site works after deploy | scripts/post-deploy-check.sh |" >> ../../../research/OPS_LOG.md
