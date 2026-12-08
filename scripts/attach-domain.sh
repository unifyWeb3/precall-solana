#!/usr/bin/env bash
# Attach a custom domain to the Vercel project once it is bought (prepared 2026-12-08; not run).
#   scripts/attach-domain.sh <domain>      e.g. scripts/attach-domain.sh precall.dev
# 1. refuses unless the domain is already in this Vercel account (buying stays a manual decision);
# 2. adds it to the precall-solana project;
# 3. sets NEXT_PUBLIC_SITE_URL in .env (scripts/deploy-web.sh passes it to the build; used by /docs,
#    /llms.txt and page metadata);
# 4. prints the DNS records Vercel wants. Then: scripts/deploy-web.sh and scripts/post-deploy-check.sh https://<domain>.
# Note: a new domain starts Phantom's "new domain" review from zero; precall-solana.vercel.app keeps working.
set -euo pipefail
cd "$(dirname "$0")/.."
D="${1:?usage: attach-domain.sh <domain>}"
[[ "$D" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo "not a domain: $D"; exit 1; }
vercel domains inspect "$D" >/dev/null 2>&1 || { echo "$D is not in this Vercel account; buy or add it first"; exit 1; }
vercel domains add "$D" precall-solana
grep -v '^NEXT_PUBLIC_SITE_URL=' .env > .env.tmp && echo "NEXT_PUBLIC_SITE_URL=https://$D" >> .env.tmp && mv .env.tmp .env && chmod 600 .env
vercel domains inspect "$D"
echo "Next: point DNS as shown, then scripts/deploy-web.sh && scripts/post-deploy-check.sh https://$D"
