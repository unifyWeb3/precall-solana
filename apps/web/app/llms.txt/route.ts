// /llms.txt: a plain-text summary for agents, from the same list as /docs.
import { ENDPOINTS, SCRIPTS, SITE } from "@/lib/apiDocs";

export const dynamic = "force-static";

export function GET() {
  const body = [
    "# Precall",
    "",
    "> Soccer picks staked on Solana devnet. An AI analyst commits a pick's hash with a 20 test-USDC stake before kickoff; users pay 1 test USDC to unlock it; if the pick is wrong, at least half the stake is forfeited and unlockers are paid from it first. Devnet only, test tokens only.",
    "",
    "## Endpoints",
    ...ENDPOINTS.map((e) => `- ${e.method} ${SITE}${e.path}: ${e.what}`),
    "",
    "## Verify",
    ...SCRIPTS.map((s) => `- \`${s.cmd}\`: ${s.what}`),
    "",
    "## Links",
    `- Proof and transparency: ${SITE}/proof`,
    `- Traction: ${SITE}/traction`,
    `- System status: ${SITE}/status`,
    "- Source: https://github.com/unifyWeb3/precall-solana",
    "",
  ].join("\n");
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
