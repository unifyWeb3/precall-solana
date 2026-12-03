// Idempotent devnet init: program Config (signed by the upgrade authority) and the two desks.
// Logs every transaction to research/OPS_LOG.md.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import idl from "../packages/sdk/idl/precall.json" with { type: "json" };
import { loadKey, type KeyName } from "./keys.ts";
import { conn } from "./rpc.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("init.ts is devnet-only until GO MAINNET");
const OPS_LOG = path.resolve(import.meta.dirname, "..", "research", "OPS_LOG.md");
const PM_AMM = new PublicKey(process.env.PM_AMM_PROGRAM_ID ?? "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const BPF_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

// Program config. One-line reasons; README mirrors these.
const CONFIG = {
  settlementDelaySecs: 600, // 10 min between seeing the pm-AMM resolution and moving money: time to catch a bad resolution
  revealWindowSecs: 24 * 3600, // reveal deadline = kickoff + 24 h for new calls (worker reveals at kickoff + 15-20 min, after the liquidity withdraw); 24 h leaves a day to restore a lost secret from backup
  minPostLockTradingSecs: 7200, // markets end at kickoff + 2h30; >= 2 h refuses a market ending near kickoff, where pm-AMM depth L0*sqrt(T-t) is thinnest
  minBond: 1_000_000, // 1 mUSDC (6 decimals): smallest bond worth a call
  penaltyBps: 5_000, // a losing desk forfeits at least half its bond (program floor)
  payoutCapBps: 10_000, // an unlocker's bond share is at most 1x what they paid
};
const DESKS: [KeyName, string][] = [
  ["desk-sharp", "Sharp"],
  ["desk-volume", "Volume"],
];

const explorer = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
function log(what: string, why: string, sig: string) {
  const row = `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | ${why} | ${explorer(sig)} |\n`;
  fs.appendFileSync(OPS_LOG, row);
  console.log(row.trim());
}

// Untyped Program: the IDL JSON is loaded at runtime; account/method names come from it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function program(signer: KeyName): any {
  const provider = new AnchorProvider(conn(), new Wallet(loadKey(signer)), { commitment: "confirmed" });
  return new Program(idl as never, provider);
}
const nameBytes = (s: string) => {
  const b = new Uint8Array(32);
  b.set(new TextEncoder().encode(s).slice(0, 32));
  return Array.from(b);
};

const programId = new PublicKey(idl.address);
const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);
const [insurance] = PublicKey.findProgramAddressSync([Buffer.from("insurance")], programId);
const [programData] = PublicKey.findProgramAddressSync([programId.toBuffer()], BPF_UPGRADEABLE);

async function main() {
  const c = conn();
  if (!(await c.getAccountInfo(programId))?.executable) throw new Error(`program ${programId.toBase58()} is not deployed`);

  if (!(await c.getAccountInfo(configPda))) {
    const p = program("upgrade-authority");
    const sig = await p.methods
      .initConfig({
        admin: loadKey("admin").publicKey,
        resolver: loadKey("resolver").publicKey,
        relayer: loadKey("relayer").publicKey,
        pmAmmProgram: PM_AMM,
        settlementDelaySecs: new BN(CONFIG.settlementDelaySecs),
        revealWindowSecs: new BN(CONFIG.revealWindowSecs),
        minPostLockTradingSecs: new BN(CONFIG.minPostLockTradingSecs),
        minBond: new BN(CONFIG.minBond),
        penaltyBps: CONFIG.penaltyBps,
        payoutCapBps: CONFIG.payoutCapBps,
      })
      .accountsPartial({
        upgradeAuthority: loadKey("upgrade-authority").publicKey,
        config: configPda,
        insuranceVault: insurance,
        usdcMint: MINT,
        program: programId,
        programData,
      })
      .rpc();
    log(`init_config: config ${configPda.toBase58()}, insurance vault ${insurance.toBase58()}`, "program config + insurance vault", sig);
  } else {
    console.log(`config exists: ${configPda.toBase58()}`);
    // Keep the live config in step with CONFIG above (admin-signed update_config).
    const live = await (program("admin").account as any).config.fetch(configPda);
    const want = {
      settlementDelaySecs: CONFIG.settlementDelaySecs,
      revealWindowSecs: CONFIG.revealWindowSecs,
      minPostLockTradingSecs: CONFIG.minPostLockTradingSecs,
      minBond: CONFIG.minBond,
      penaltyBps: CONFIG.penaltyBps,
      payoutCapBps: CONFIG.payoutCapBps,
    };
    const diff = Object.entries(want).filter(([k, v]) => Number(live[k]) !== v);
    if (diff.length) {
      const sig = await program("admin")
        .methods.updateConfig({
          admin: live.admin,
          resolver: live.resolver,
          relayer: live.relayer,
          pmAmmProgram: live.pmAmmProgram,
          settlementDelaySecs: new BN(want.settlementDelaySecs),
          revealWindowSecs: new BN(want.revealWindowSecs),
          minPostLockTradingSecs: new BN(want.minPostLockTradingSecs),
          minBond: new BN(want.minBond),
          penaltyBps: want.penaltyBps,
          payoutCapBps: want.payoutCapBps,
        })
        .accountsPartial({ admin: loadKey("admin").publicKey, config: configPda })
        .rpc();
      log(`update_config: ${diff.map(([k, v]) => `${k} ${Number(live[k])} -> ${v}`).join(", ")}`, "config sync from scripts/init.ts", sig);
    }
  }

  for (const [key, name] of DESKS) {
    const authority = loadKey(key).publicKey;
    const [desk] = PublicKey.findProgramAddressSync([Buffer.from("desk"), authority.toBuffer()], programId);
    if (await c.getAccountInfo(desk)) {
      console.log(`desk exists: ${name} ${desk.toBase58()}`);
      continue;
    }
    const sig = await program(key).methods.initDesk(nameBytes(name)).accountsPartial({ authority, config: configPda, desk }).rpc();
    log(`init_desk ${name}: desk ${desk.toBase58()} (authority ${authority.toBase58()})`, "desk account", sig);
  }

  const cfg = await (program("admin").account as any).config.fetch(configPda);
  console.log(
    JSON.stringify(
      {
        config: configPda.toBase58(),
        resolver: cfg.resolver.toBase58(),
        insuranceVault: cfg.insuranceVault.toBase58(),
        usdcMint: cfg.usdcMint.toBase58(),
        penaltyBps: cfg.penaltyBps,
        payoutCapBps: cfg.payoutCapBps,
        minPostLockTradingSecs: cfg.minPostLockTradingSecs.toString(),
        revealWindowSecs: cfg.revealWindowSecs.toString(),
      },
      null,
      2,
    ),
  );
}

await main();
process.exit(0); // the RPC websocket would otherwise keep node alive
