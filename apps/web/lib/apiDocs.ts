// One source for /docs and /llms.txt: public endpoints and the scripts that check our claims.
import { SITE_URL } from "./site";
export const SITE = SITE_URL;
export const ENDPOINTS: { method: string; path: string; what: string; curl: string }[] = [
  { method: "GET", path: "/api/v1/calls", what: "Every pick, preview only (never the pick itself). Add ?kind=real or ?kind=practice to filter.", curl: `curl -s ${SITE}/api/v1/calls?kind=real` },
  { method: "GET", path: "/api/v1/calls/:id", what: "One pick by call address: analyst, kickoff, stake, unlock price, unlocks, market line at publish, status and result.", curl: `curl -s ${SITE}/api/v1/calls/VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY` },
  { method: "GET", path: "/api/verify?call=:id", what: "Recomputes sha256(call ‖ outcome ‖ salt ‖ reasoning hash) from the publish and reveal transactions and says match or mismatch. Works for closed calls.", curl: `curl -s "${SITE}/api/verify?call=VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY"` },
  { method: "POST", path: "/api/pick", what: "The pick and reasoning for a wallet that unlocked it: needs a fresh signature of a plain-text message by that wallet. Used by the site.", curl: `# body: { call, wallet, issuedAt, signature }  (signature = ed25519 over the message shown in the app)` },
  { method: "POST", path: "/api/rpc", what: "Devnet JSON-RPC proxy for the site's wallet flow. Only read methods plus transactions that call Precall, pm-AMM or Solana's standard programs; rate-limited.", curl: `curl -s ${SITE}/api/rpc -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getSlot"}'` },
];
export const SCRIPTS: { cmd: string; what: string }[] = [
  { cmd: "npx tsx scripts/verify-call.ts <call>", what: "Same commit-reveal check as /api/verify, from your own RPC (public devnet by default)." },
  { cmd: "pnpm claims:verify", what: "Re-derives every number in docs/CLAIMS.md from chain and the repository; fails on any fixed-claim drift." },
  { cmd: "pnpm traction:report", what: "Every wallet that touched our markets, with its status and signatures: the Traction page's numbers." },
];
