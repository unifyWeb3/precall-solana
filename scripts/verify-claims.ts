// Claims registry. Every number or identifier the README, the site and the submission rely on is
// derived here from chain or from this repository, never typed by hand.
//   npx tsx --env-file=.env scripts/verify-claims.ts           # check docs/CLAIMS.md against chain + repo
//   npx tsx --env-file=.env scripts/verify-claims.ts --write   # regenerate docs/CLAIMS.md and docs/ADDRESSES.md
// "fixed" claims must match exactly or the check fails (exit 1). "live" claims (balances, traction,
// council counts) are expected to move: the check prints old -> new and does not fail.
// RPC: first of RPC_URLS, else the public devnet endpoint (slower: rate-limited).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { configPda } from "../packages/sdk/src/pda.ts";
import { lossSplit } from "../packages/sdk/src/payout.ts";
import { DESKS, PM_AMM_PROGRAM_ID, PRACTICE_DESK, PRECALL_PROGRAM_ID, RESOLVER, TREASURY, USDC_MINT, WEB_FAUCET, HEARTBEAT_KEY } from "../apps/web/lib/config.ts";
import { LAZIO, LAZIO_INCIDENT, UPGRADE_AUTHORITY, VAULT } from "../apps/web/lib/proof.ts";
import { verifyCall } from "../apps/web/lib/verify.ts";
import { retryingFetch } from "./rpc-retry.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const ROOT = path.resolve(import.meta.dirname, "..");
const WRITE = process.argv.includes("--write");
const rpc = process.env.RPC_URLS?.split(",")[0] ?? "https://api.devnet.solana.com";
const conn = new Connection(rpc, { commitment: "confirmed", fetch: retryingFetch });
const program: Any = new Program(idl as never, new AnchorProvider(conn, new Wallet(Keypair.generate()), {}));
const tx = (s: string) => `https://solscan.io/tx/${s}?cluster=devnet`;
const acct = (a: string) => `https://solscan.io/account/${a}?cluster=devnet`;
const usdc = (raw: bigint | number) => (Number(raw) / 1e6).toString();

interface Claim {
  id: string;
  kind: "fixed" | "live";
  claim: string;
  value: string;
  source: string;
}
const claims: Claim[] = [];
const add = (id: string, kind: Claim["kind"], claim: string, value: unknown, source: string) => claims.push({ id, kind, claim, value: String(value), source });

async function retry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= 4) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}
async function getTx(sig: string) {
  for (let i = 0; ; i++) {
    try {
      const t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (!t) throw new Error(`transaction not found: ${sig}`);
      return t;
    } catch (e) {
      if (i >= 4 || !/429|Too many/i.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}
/** USDC balance change of a token account inside a transaction (raw units). */
async function tokenDelta(sig: string, account: string): Promise<bigint> {
  const t = await getTx(sig);
  const keys = t.transaction.message.staticAccountKeys.map((k) => k.toBase58());
  const i = keys.indexOf(account);
  const pre = t.meta?.preTokenBalances?.find((b) => b.accountIndex === i)?.uiTokenAmount.amount ?? "0";
  const post = t.meta?.postTokenBalances?.find((b) => b.accountIndex === i)?.uiTokenAmount.amount ?? "0";
  return BigInt(post) - BigInt(pre);
}

// ---------- program ----------
const progInfo: Any = (await conn.getParsedAccountInfo(PRECALL_PROGRAM_ID)).value;
const programData: string = progInfo?.data?.parsed?.info?.programData;
const pdInfo: Any = (await conn.getParsedAccountInfo(new PublicKey(programData))).value;
const authority: string | null = pdInfo?.data?.parsed?.info?.authority ?? null;
add("program.id", "fixed", "Precall program id (devnet), executable", `${PRECALL_PROGRAM_ID.toBase58()} executable=${progInfo?.executable}`, "getAccountInfo");
add("program.upgradeAuthority", "fixed", "The program is upgradeable; upgrade authority is our key", authority ?? "none (immutable)", `ProgramData ${programData}`);
if (authority !== UPGRADE_AUTHORITY) console.error(`NOTE: apps/web/lib/proof.ts UPGRADE_AUTHORITY (${UPGRADE_AUTHORITY}) differs from chain (${authority})`);
const so = path.join(ROOT, "target/deploy/precall.so");
if (fs.existsSync(so)) {
  const local = fs.readFileSync(so);
  const raw = Buffer.from((await conn.getAccountInfo(new PublicKey(programData)))!.data).subarray(45);
  const same = raw.subarray(0, local.length).equals(local) && raw.subarray(local.length).every((b) => b === 0);
  add("program.binary", "fixed", "Deployed bytes equal target/deploy/precall.so (zero padding aside)", `${same} (${local.length} bytes)`, "ProgramData bytes vs local build");
} else console.log("SKIP program.binary: no local build at target/deploy/precall.so (build it with `anchor build` to compare the deployed bytes)");

// ---------- config and vault ----------
const cfg: Any = await program.account.config.fetch(configPda());
const penaltyBps = Number(cfg.penaltyBps), payoutCapBps = Number(cfg.payoutCapBps);
add("config.penaltyBps", "fixed", "A wrong analyst forfeits at least this share of the stake (bps)", penaltyBps, "Config account");
add("config.payoutCapBps", "fixed", "Each unlocker's share is capped at this share of the unlock price (bps)", payoutCapBps, "Config account");
add("config.minPostLockTrading", "fixed", "Minimum trading after lock, seconds", cfg.minPostLockTradingSecs.toString(), "Config account");
add("config.settlementDelay", "fixed", "Delay between resolution and settlement, seconds", cfg.settlementDelaySecs.toString(), "Config account");
add("config.revealWindow", "fixed", "Reveal window after lock, seconds", cfg.revealWindowSecs.toString(), "Config account");
const vaultAddr = cfg.insuranceVault.toBase58();
const vault: Any = ((await conn.getParsedAccountInfo(cfg.insuranceVault)).value?.data as Any)?.parsed?.info;
add("vault.address", "fixed", "Forfeited-stake vault (token account)", vaultAddr, "Config.insuranceVault");
if (vaultAddr !== VAULT) console.error(`NOTE: apps/web/lib/proof.ts VAULT differs from chain`);
add("vault.owner", "fixed", "The vault's token owner is the Config PDA", `${vault?.owner} (config PDA ${configPda().toBase58()})`, "token account owner");
add("vault.balance", "live", "Forfeited-stake vault balance, test USDC", vault?.tokenAmount?.uiAmountString, "token account balance");

// ---------- source: who can sign for program-owned token accounts ----------
const srcDir = path.join(ROOT, "programs/precall/src");
const files = fs.readdirSync(srcDir, { recursive: true }).map(String).filter((f) => f.endsWith(".rs"));
const signerSeeds: string[] = [];
let signedCpis = 0;
for (const f of files) {
  const s = fs.readFileSync(path.join(srcDir, f), "utf8");
  signedCpis += (s.match(/new_with_signer|invoke_signed/g) ?? []).length;
  for (const m of s.matchAll(/let seeds: &\[&\[u8\]\] = &\[(\w+)/g)) signerSeeds.push(`${f}:${m[1]}`);
}
const onlyCall = signerSeeds.length > 0 && signerSeeds.every((x) => x.endsWith(":CALL_SEED"));
add("code.signers", "fixed", "Every signed CPI uses the call's own seeds; nothing signs for the Config PDA, so no instruction can move the vault", `${onlyCall} (${signedCpis} signed CPIs; seeds ${[...new Set(signerSeeds)].join(", ")})`, "programs/precall/src scan");
const ixNames = (idl as Any).instructions.map((i: Any) => i.name);
add("code.instructions", "fixed", "Program instructions (no withdraw from the vault among them)", ixNames.join(", "), "packages/sdk/idl/precall.json");

// ---------- loss split under the live config ----------
const bond = 20_000_000n, unlock = 1_000_000n;
const splits = [1, 2, 3, 10, 20].map((n) => {
  const s = lossSplit(bond, unlock, n, penaltyBps, payoutCapBps);
  return `n=${n}: ${usdc(s.sharePerUnlocker)} each, ${usdc(s.insurance)} to vault`;
});
add("payout.split", "fixed", "Wrong 20 USDC pick with 1 USDC unlocks: extra per unlocker and to the vault", splits.join("; "), "packages/sdk lossSplit (mirrors math.rs loss_split; test loss_split_live_config_n_1_2_3_10_20)");

// ---------- the Lazio loss ----------
const v = await verifyCall(conn, LAZIO.call);
add("lazio.commitment", "fixed", "Lazio v Atalanta: reveal hashes to the commitment published before kickoff", `${v.status} (publish ${v.publish?.signature.slice(0, 8)}…, reveal ${v.reveal?.signature.slice(0, 8)}…)`, "scripts/verify-call.ts");
const settleSig = LAZIO.steps.find(([w]) => /Settled/.test(w))![1];
const toVault = await tokenDelta(settleSig, VAULT);
const settleTx = await getTx(settleSig);
const keys = settleTx.transaction.message.staticAccountKeys.map((k) => k.toBase58());
const callVaultIdx = settleTx.meta!.preTokenBalances!.find((b) => b.mint === USDC_MINT.toBase58() && keys[b.accountIndex] !== VAULT)!.accountIndex;
const leftForUnlockers = BigInt(settleTx.meta!.postTokenBalances!.find((b) => b.accountIndex === callVaultIdx)!.uiTokenAmount.amount);
add("lazio.settle", "fixed", "Lazio settle: forfeited to the vault / left in the call vault for unlockers (USDC)", `${usdc(toVault)} / ${usdc(leftForUnlockers)}`, tx(settleSig));
const UNLOCK = [Buffer.from([101, 155, 40, 21, 158, 189, 56, 203]), Buffer.from([64, 51, 66, 35, 168, 0, 42, 250])];
const history = (await conn.getSignaturesForAddress(new PublicKey(LAZIO.call), { limit: 1000 })).filter((s) => !s.err);
let unlocks = 0;
for (const s of history) {
  const t = await getTx(s.signature);
  const k = t.transaction.message.staticAccountKeys.map((x) => x.toBase58());
  for (const ix of t.transaction.message.compiledInstructions) if (k[ix.programIdIndex] === PRECALL_PROGRAM_ID.toBase58() && UNLOCK.some((d) => Buffer.from(ix.data).subarray(0, 8).equals(d))) unlocks++;
}
add("lazio.unlockers", "fixed", "Lazio: wallets that unlocked", unlocks, `unlock instructions in ${acct(LAZIO.call)} history`);

// ---------- the Lazio incident (trading left open after kickoff) ----------
const times: string[] = [];
for (const [, sig] of LAZIO_INCIDENT.swaps) {
  const t = await getTx(sig);
  const signer = t.transaction.message.staticAccountKeys[0]!.toBase58();
  times.push(`${new Date((t.blockTime ?? 0) * 1000).toISOString().slice(11, 19)} by ${signer.slice(0, 4)}…${signer.slice(-4)}`);
}
const closeT = await getTx(LAZIO_INCIDENT.withdraws[0]!);
add("lazio.incident", "fixed", "Lazio: swaps after the 14:15 UTC close was due, and when trading actually closed", `${times.join(", ")}; closed ${new Date((closeT.blockTime ?? 0) * 1000).toISOString().slice(11, 16)} UTC`, LAZIO_INCIDENT.swaps.map(([, s]) => tx(s)).join(" "));

// ---------- tests (static count of test declarations) ----------
const count = (dir: string, re: RegExp, ext: string) =>
  fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(ext)).reduce((a, f) => a + (fs.readFileSync(path.join(ROOT, dir, f), "utf8").match(re) ?? []).length, 0);
add("tests.program", "fixed", "Program tests: unit / LiteSVM integration", `${count("programs/precall/src", /#\[test\]/g, ".rs")} / ${count("programs/precall/tests", /#\[test\]/g, ".rs")}`, "#[test] in programs/precall (run in CI)");
add("tests.ts", "fixed", "TypeScript tests: SDK / worker / web", `${count("packages/sdk/test", /^\s*test\(/gm, ".ts")} / ${count("apps/worker/test", /^\s*test\(/gm, ".ts")} / ${count("apps/web/test", /^\s*test\(/gm, ".ts")}`, "test( in */test (run in CI)");

// ---------- council (committed evidence) ----------
const gen = path.join(ROOT, "apps/web/lib/passed.generated.json");
execFileSync("node", [path.join(ROOT, "apps/web/scripts/gen-passed.mjs")], { stdio: "ignore" });
const c = JSON.parse(fs.readFileSync(gen, "utf8")).counts;
add("council.counts", "live", "Matches studied / published / passed on (kicked off and listed)", `${c.studied} / ${c.published} / ${c.passedOn} (${c.passedKickedOff})`, "evidence/council (scripts/export-evidence.mjs)");

// ---------- traction (same code as the Traction page) ----------
const tj = JSON.parse(execFileSync("npx", ["tsx", path.join(ROOT, "scripts/traction-report.ts"), "--json"], { cwd: ROOT, env: process.env, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] }).toString());
const a = tj.all;
add("traction.wallets", "live", "Wallets that unlocked or traded: confirmed outside / outside and not linked to us / ours", `${a.outside.active.length} / ${tj.notLinked.length} / ${a.own.active.length}`, "pnpm traction:report");
add("traction.pmamm", "live", "pm-AMM trading by wallets that aren't ours: volume / fees (test USDC)", `${(a.outside.volumeUsdc + a.unknown.volumeUsdc).toFixed(2)} / ${(a.outside.feesUsdc + a.unknown.feesUsdc).toFixed(2)}`, "pnpm traction:report");

// ---------- write or check ----------
const at = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
const claimsPath = path.join(ROOT, "docs/CLAIMS.md");
const row = (x: Claim) => `| \`${x.id}\` | ${x.kind} | ${x.claim} | ${x.value} | ${x.source} |`;
if (WRITE) {
  fs.mkdirSync(path.dirname(claimsPath), { recursive: true });
  fs.writeFileSync(
    claimsPath,
    `# Claims\n\nGenerated by \`scripts/verify-claims.ts --write\` at ${at} from Solana devnet and this repository. Do not edit by hand.\nCheck it yourself: \`npx tsx scripts/verify-claims.ts\` (fixed claims must match exactly; live ones are expected to move).\n\n| id | kind | claim | value | source |\n|---|---|---|---|---|\n${claims.map(row).join("\n")}\n`,
  );
  const addr: [string, string, string][] = [
    ["Precall program", PRECALL_PROGRAM_ID.toBase58(), "Anchor program (upgradeable)"],
    ["ProgramData", programData, "holds the program bytes and upgrade authority"],
    ["Upgrade authority", authority ?? "none", "our key; can replace the program"],
    ["Config PDA", configPda().toBase58(), "program settings; owns the forfeited-stake vault"],
    ["Forfeited-stake vault", vaultAddr, "token account; no instruction can withdraw from it"],
    ["pm-AMM program", PM_AMM_PROGRAM_ID.toBase58(), "outcome markets (sparkfun-labs/pm-amm)"],
    ["Test USDC mint", USDC_MINT.toBase58(), "pm-AMM devnet mUSDC"],
    ...DESKS.map((d) => [`Analyst ${d.name} (desk authority)`, d.authority.toBase58(), "publishes and reveals picks"] as [string, string, string]),
    ["Practice desk authority", PRACTICE_DESK.authority.toBase58(), "practice rounds only"],
    ["Resolver", RESOLVER.toBase58(), "records results from 2-of-3 sources"],
    ["Treasury", TREASURY.toBase58(), "seeds market liquidity"],
    ["Site faucet", WEB_FAUCET.toBase58(), "test SOL and test USDC for new wallets"],
    ["Worker heartbeat", HEARTBEAT_KEY.toBase58(), "public liveness memo"],
  ];
  const checked: string[] = [];
  for (const [name, address, what] of addr) {
    const i = await retry(() => conn.getAccountInfo(new PublicKey(address)));
    checked.push(`| ${name} | [\`${address}\`](${acct(address)}) | ${what} | ${i ? `exists, owner ${i.owner.toBase58().slice(0, 8)}…` : "not found"} |`);
  }
  fs.writeFileSync(path.join(ROOT, "docs/ADDRESSES.md"), `# Addresses (Solana devnet)\n\nGenerated by \`scripts/verify-claims.ts --write\` at ${at}; each address was read from chain at that time.\n\n| role | address | what it does | on chain |\n|---|---|---|---|\n${checked.join("\n")}\n`);
  console.log(`wrote docs/CLAIMS.md (${claims.length} claims) and docs/ADDRESSES.md`);
  process.exit(0);
}
if (!fs.existsSync(claimsPath)) throw new Error("docs/CLAIMS.md missing: run with --write");
const stored = new Map(
  fs.readFileSync(claimsPath, "utf8").split("\n").filter((l) => l.startsWith("| `")).map((l) => {
    const cells = l.split(" | ");
    return [cells[0]!.replace(/^\| `|`$/g, ""), cells[3]!] as [string, string];
  }),
);
let bad = 0;
for (const x of claims) {
  const old = stored.get(x.id);
  if (old === x.value) console.log(`ok     ${x.id}: ${x.value}`);
  else if (x.kind === "live") console.log(`moved  ${x.id}: ${old ?? "(new)"} -> ${x.value}`);
  else {
    bad++;
    console.log(`FAIL   ${x.id}: docs say ${old ?? "(missing)"}, chain/repo say ${x.value}`);
  }
}
console.log(bad ? `${bad} fixed claim(s) do not match` : `all ${claims.filter((x) => x.kind === "fixed").length} fixed claims match`);
process.exit(bad ? 1 : 0);
