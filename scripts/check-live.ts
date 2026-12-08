// Read-only check of the live deployment, for anyone: no keys, no .env needed, sends no transactions.
// Prints PASS/FAIL per check with a link; exits 1 if any check fails.
//
//   npx tsx scripts/check-live.ts [site] [--save]      (pnpm check:live)
//
// RPC: RPC_URL if set, else the public devnet endpoint. --save writes evidence/check-live-<time>.json.
// The deeper, number-by-number checks are `pnpm claims:verify` (docs/CLAIMS.md).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Connection, PublicKey } from "@solana/web3.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const SAVE = args.includes("--save");
const SITE = (args.find((a) => a.startsWith("http")) ?? "https://precall-solana.vercel.app").replace(/\/$/, "");
const conn = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");

const PROGRAM = new PublicKey("AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS");
const UPGRADE_AUTHORITY = "AM3HyswRdhBUi2tZzBdEkqK3NL41HNSDFG9Sa3BMFJmC";
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const VAULT = new PublicKey("4deaGS7MDmZTZegGNbvFyegsacotsTHiia6gzxNj9kQ7");
const LAZIO = "VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY";
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM)[0];
const addr = (a: PublicKey | string) => `https://solscan.io/account/${a.toString()}?cluster=devnet`;

const results: { check: string; pass: boolean; detail: string }[] = [];
function check(pass: boolean, name: string, detail = "") {
  results.push({ check: name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
}
async function attempt(name: string, f: () => Promise<void>) {
  try {
    await f();
  } catch (e) {
    check(false, name, `error: ${(e as Error).message.slice(0, 160)}`);
  }
}
const json = async (url: string, init?: RequestInit) => {
  const r = await fetch(url, init);
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};

// 1. Programs on chain.
await attempt("Precall program is deployed and executable on devnet", async () => {
  const p = await conn.getAccountInfo(PROGRAM);
  check(!!p?.executable, "Precall program is deployed and executable on devnet", addr(PROGRAM));
  const programData = new PublicKey(p!.data.subarray(4, 36));
  const pd = await conn.getAccountInfo(programData, { dataSlice: { offset: 0, length: 45 } });
  const auth = pd && pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)).toBase58() : null;
  check(auth === UPGRADE_AUTHORITY, "Upgrade authority is the one we disclose (an upgradeable program is trust in us)", `${auth ?? "none"} ${addr(programData)}`);
});
await attempt("pm-AMM program is deployed on devnet", async () => {
  check(!!(await conn.getAccountInfo(PM_AMM))?.executable, "pm-AMM program is deployed on devnet", addr(PM_AMM));
});
// 2. The forfeited-stake vault belongs to the Config PDA (no instruction signs for it).
await attempt("Forfeited-stake vault is owned by the Config PDA", async () => {
  const v = await conn.getAccountInfo(VAULT);
  const owner = v ? new PublicKey(v.data.subarray(32, 64)) : null;
  const bal = await conn.getTokenAccountBalance(VAULT);
  check(!!owner?.equals(CONFIG), "Forfeited-stake vault is owned by the Config PDA", `${bal.value.uiAmountString} test USDC ${addr(VAULT)}`);
});
// 3. The live site.
await attempt("Site health: worker heartbeat fresh, call index and vault readable", async () => {
  const h = await json(`${SITE}/api/health`);
  check(h.status === 200 && h.body?.ok === true, "Site health: worker heartbeat fresh, call index and vault readable", `${SITE}/api/health worker ${h.body?.worker?.lastHeartbeatAgeSecs ?? "?"} s ago, build ${h.body?.build?.commit ?? "?"}`);
  // Is the deployed site code the code in this checkout? PASS when no file under apps/web or
  // packages differs between the deployed commit and HEAD. SKIP (not counted) when git can't see the
  // deployed commit (no git, or a shallow clone).
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  const deployed = String(h.body?.build?.commit ?? "");
  const clean = deployed.replace(/-dirty$/, "");
  let head = "";
  let known = false;
  try {
    head = git("rev-parse", "--short", "HEAD");
    git("cat-file", "-e", `${clean}^{commit}`);
    known = /^[0-9a-f]{7,}$/.test(clean);
  } catch {
    /* no git or commit not present */
  }
  if (!known) console.log(`SKIP  Deployed site code matches this checkout (deployed ${deployed || "?"}; not in this clone's history)`);
  else {
    const changed = git("diff", "--name-only", clean, "HEAD", "--", "apps/web", "packages").split("\n").filter(Boolean);
    check(!deployed.endsWith("-dirty") && changed.length === 0, "Deployed site code matches this checkout", `deployed ${deployed}, local ${head}${changed.length ? `; ${changed.length} site files changed since: ${changed.slice(0, 3).join(", ")}` : ""}`);
  }
});
await attempt("Public API lists calls, with a practice round open to try now", async () => {
  const c = await json(`${SITE}/api/v1/calls`);
  const calls: any[] = c.body?.calls ?? [];
  const practiceOpen = calls.filter((x) => x.kind === "practice" && x.unlock_open);
  check(c.status === 200 && calls.length > 0 && practiceOpen.length > 0, "Public API lists calls, with a practice round open to try now", `${calls.length} calls, ${practiceOpen.length} practice open: ${practiceOpen[0]?.url ?? "-"}`);
  check(calls.every((x) => !("pick" in x) && !("outcome" in x)), "Public API never includes an unrevealed pick", `${SITE}/api/v1/calls`);
});
await attempt("Verify: Lazio v Atalanta's reveal matches its pre-kickoff commitment", async () => {
  const v = await json(`${SITE}/api/verify?call=${LAZIO}`);
  check(v.body?.status === "match", "Verify: Lazio v Atalanta's reveal matches its pre-kickoff commitment", `status ${v.body?.status ?? v.status}, ${v.body?.rpcCalls ?? "?"} RPC calls, publish ${v.body?.publish?.signature?.slice(0, 12) ?? "?"}…`);
});
await attempt("Verify refuses addresses that aren't Precall calls", async () => {
  const v = await json(`${SITE}/api/verify?call=${PM_AMM.toBase58()}`);
  check(v.status === 404, "Verify refuses addresses that aren't Precall calls", `HTTP ${v.status}`);
});
await attempt("RPC proxy answers allowed methods and refuses others", async () => {
  const post = (method: string) => json(`${SITE}/api/rpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) });
  const ok = await post("getGenesisHash");
  const no = await post("requestAirdrop");
  check(ok.body?.result === "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" && no.status >= 400, "RPC proxy answers allowed methods and refuses others", `getGenesisHash -> devnet; requestAirdrop -> HTTP ${no.status}`);
});

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} PASS${failed ? `, ${failed} FAIL` : ""}`);
if (SAVE) {
  const at = new Date().toISOString();
  const file = path.join(ROOT, "evidence", `check-live-${at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify({ at, site: SITE, program: PROGRAM.toBase58(), results }, null, 2) + "\n");
  console.log(`saved ${path.relative(ROOT, file)}`);
}
process.exit(failed ? 1 : 0);
