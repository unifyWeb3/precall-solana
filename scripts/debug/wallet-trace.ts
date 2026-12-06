// Did a wallet use our faucet / unlock a call? npx tsx --env-file=.env scripts/debug/wallet-trace.ts <wallet> <call>
import { Connection, PublicKey } from "@solana/web3.js";
import { unlockPda } from "../../packages/sdk/src/pda.ts";
const [w, call] = process.argv.slice(2) as [string, string];
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const drips = (await conn.getSignaturesForAddress(new PublicKey("F5iefEZfmC3ppBTPFDokzBDSSnqr2ukR3YWCwdCXV17b"), { limit: 1000 })).filter((s) => s.memo?.includes(`w=${w}`));
console.log("faucet drips to wallet:", drips.map((s) => `${new Date(s.blockTime! * 1000).toISOString()} ${s.signature.slice(0, 12)}`));
console.log("unlocked call:", Boolean(await conn.getAccountInfo(unlockPda(new PublicKey(call), new PublicKey(w)))));
const sigs = await conn.getSignaturesForAddress(new PublicKey(w), { limit: 50 });
console.log("wallet txs:", sigs.length, "first", sigs.at(-1) && new Date(sigs.at(-1)!.blockTime! * 1000).toISOString(), "last", sigs[0] && new Date(sigs[0].blockTime! * 1000).toISOString());
process.exit(0);
