// Clones real pm-AMM devnet GroupMarket accounts into tests/fixtures/ with `solana account
// --output json`, picking: one open 3-leg group, one resolved 3-leg group with a winner, and one
// cancelled group (resolved with winning_leg 255). Writes tests/fixtures/manifest.json.
import "dotenv/config";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";

const RPC = (process.env.RPC_URLS ?? "https://api.devnet.solana.com").split(",")[0]!.trim();
const PM_AMM = new PublicKey(process.env.PM_AMM_PROGRAM_ID ?? "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const OUT = path.resolve(import.meta.dirname, "..", "tests", "fixtures");
const GROUP_LEN = 1188;
const DISC = Buffer.from([64, 120, 105, 242, 92, 182, 3, 113]);

const conn = new Connection(RPC, "confirmed");
const accts = await conn.getProgramAccounts(PM_AMM, { filters: [{ dataSize: GROUP_LEN }] });
const groups = accts
  .filter((a) => a.account.data.subarray(0, 8).equals(DISC))
  .map((a) => {
    const d = a.account.data;
    return {
      pubkey: a.pubkey.toBase58(),
      authority: new PublicKey(d.subarray(8, 40)).toBase58(),
      endTs: Number(d.readBigInt64LE(56)),
      legCount: d[64]!,
      resolved: d[1089] === 1,
      winningLeg: d[1090]!,
    };
  });
console.log(`groups: ${groups.length}`);
const now = Date.now() / 1000;
const pick = {
  open3: groups.find((g) => g.legCount === 3 && !g.resolved && g.endTs > now),
  resolved3: groups.find((g) => g.legCount === 3 && g.resolved && g.winningLeg < 3),
  cancelled: groups.find((g) => g.resolved && g.winningLeg === 255),
};
fs.mkdirSync(OUT, { recursive: true });
const manifest: Record<string, unknown> = { cluster: "devnet", rpc: RPC, clonedAt: new Date().toISOString(), pmAmm: PM_AMM.toBase58() };
for (const [name, g] of Object.entries(pick)) {
  if (!g) {
    console.log(`${name}: none found`);
    manifest[name] = null;
    continue;
  }
  const file = path.join(OUT, `group-${name}.json`);
  execFileSync("solana", ["account", g.pubkey, "--output", "json", "--output-file", file, "--url", RPC], { stdio: "ignore" });
  manifest[name] = { ...g, file: path.basename(file) };
  console.log(`${name}: ${g.pubkey} legs=${g.legCount} resolved=${g.resolved} winning=${g.winningLeg} end=${new Date(g.endTs * 1000).toISOString()}`);
}
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
