// Verify a call's commit-reveal from chain history (works for closed calls).
// Usage: npx tsx [--env-file=.env] scripts/verify-call.ts <callAddress> [rpcUrl]
//   RPC: the argument, else the first of RPC_URLS, else the public devnet RPC (slow: rate-limited).
import { Connection } from "@solana/web3.js";
import { verifyCall } from "../apps/web/lib/verify.ts";

const [call, rpcArg] = process.argv.slice(2);
const rpc = rpcArg ?? process.env.RPC_URLS?.split(",")[0] ?? "https://api.devnet.solana.com";
if (!call) throw new Error("usage: verify-call.ts <callAddress> [rpcUrl]");
const v = await verifyCall(new Connection(rpc, "confirmed"), call);
const tx = (s: string) => `https://solscan.io/tx/${s}?cluster=devnet`;
console.log(`call ${call}`);
console.log(`publish  ${v.publish ? `${tx(v.publish.signature)}\n         committed sha256 ${v.publish.commitment}` : "not found"}`);
console.log(`reveal   ${v.reveal ? `${tx(v.reveal.signature)}\n         outcome ${v.reveal.outcome} (0 Home, 1 Draw, 2 Away), salt ${v.reveal.salt}\n         reasoning sha256 ${v.reveal.reasoningSha256}` : "not found"}`);
if (v.recomputed) console.log(`recomputed sha256(call || outcome || salt || reasoning_sha256) = ${v.recomputed}`);
console.log(`RESULT: ${v.status.toUpperCase()}`);
process.exit(v.status === "match" ? 0 : v.status === "mismatch" ? 2 : 1);
