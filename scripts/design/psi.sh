#!/usr/bin/env bash
# Mobile performance per page: PageSpeed Insights (Google's calibrated hardware) when its keyless
# quota allows, else a local Lighthouse run (marked "local": this host's CPU makes it pessimistic).
# Results: research/design/after/psi/<page>.json. Usage: scripts/design/psi.sh [site]
set -uo pipefail
cd "$(dirname "$0")/../.."
SITE=${1:-https://precall-solana.vercel.app}
OUT=research/design/after/psi; mkdir -p "$OUT"
export CHROME_PATH=$HOME/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome
for p in / /about /status /traction /analysts /call/2t4XFTgTNLPCnrfdA2QV4Sw4xt2d54DM5TCjoitiZAeb /my-calls; do
  n=$(echo "$p" | sed 's#^/$#home#; s#^/##; s#/.*##')
  curl -s -o /dev/null "$SITE$p"  # warm the page cache first
  u=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$SITE$p")
  curl -s -m 180 "https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=$u&strategy=mobile&category=performance&category=accessibility" -o "$OUT/$n.json"
  if python3 -c "import json,sys; sys.exit(0 if 'lighthouseResult' in json.load(open('$OUT/$n.json')) else 1)" 2>/dev/null; then src=psi; else
    rm -rf .cache/lh-profile; npx --yes lighthouse "$SITE$p" --quiet --chrome-flags="--headless=new --no-sandbox --user-data-dir=$PWD/.cache/lh-profile" --only-categories=performance,accessibility --output=json --output-path="$OUT/$n.json" >/dev/null 2>&1; src=local; fi
  python3 - "$OUT/$n.json" "$n" "$src" <<'PY'
import json,sys; d=json.load(open(sys.argv[1])); l=d.get('lighthouseResult',d); c=l['categories']; a=l['audits']
print(f"{sys.argv[2]:<10} {sys.argv[3]:<5} perf {round(c['performance']['score']*100):>3}  a11y {round(c['accessibility']['score']*100):>3}  LCP {a['largest-contentful-paint']['displayValue']:>6}  TBT {a['total-blocking-time']['displayValue']:>8}  CLS {a['cumulative-layout-shift']['displayValue']}  bench {l['environment']['benchmarkIndex']}")
PY
done
