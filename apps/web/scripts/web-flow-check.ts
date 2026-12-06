// Simulates (never sends) the browser's unlock and tail transactions, built by lib/tx.ts, against
// a live call on devnet, with a project wallet standing in for a tester. Proves accounts, seeds and
// program checks line up without adding an unlock or moving the market.
//   RPC_URL=... npx tsx scripts/web-flow-check.ts <call> [walletKeyName=relayer]
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "@precall/sdk/idl/precall.json" with { type: "json" };
import { DESKS, PM_AMM_PROGRAM_ID, USDC_MINT, deskPda } from "../lib/config";
import { tailIxs, unlockIxs } from "../lib/tx";

const [callArg, keyName = "relayer"] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, "../../..");
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(root, "keys", `${keyName}.json`), "utf8"))));
const connection = new Connection(process.env.RPC_URL!, "confirmed");
const call = new PublicKey(callArg!);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const p: any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), {}));
const a = await p.account.call.fetch(call);
const d = DESKS.find((x) => deskPda(x.authority).equals(a.desk));
if (!d) throw new Error("call is not from a live desk");
const g: any = await PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, USDC_MINT).accounts.groupMarket.fetch(a.marketGroup);
const legs: PublicKey[] = g.legs.slice(0, g.legCount);

async function sim(label: string, ixs: TransactionInstruction[]) {
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  tx.sign([kp]);
  const r = await connection.simulateTransaction(tx, { sigVerify: true, commitment: "confirmed" });
  const tail = (r.value.logs ?? []).filter((l) => /error|failed|Error/.test(l)).slice(-2);
  console.log(`${label}: ${r.value.err ? "FAIL " + JSON.stringify(r.value.err) : "ok"} | ${r.value.unitsConsumed} CU${tail.length ? " | " + tail.join(" | ") : ""}`);
  return !r.value.err;
}
console.log(`call ${call.toBase58().slice(0, 8)} desk ${d.name} lock ${new Date(Number(a.lockTs) * 1000).toISOString()} wallet ${keyName}`);
const ok1 = await sim("unlock (1 USDC)", await unlockIxs(connection, kp.publicKey, call, a.desk));
let ok2 = true;
for (const [i, leg] of legs.entries()) ok2 = (await sim(`tail leg ${i} (5 USDC)`, await tailIxs(connection, kp.publicKey, leg, 5_000_000))) && ok2;
process.exit(ok1 && ok2 ? 0 : 1);
