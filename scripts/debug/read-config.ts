// Read the live Config account and the insurance vault's token owner (read-only).
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "../../packages/sdk/idl/precall.json" with { type: "json" };
import { configPda } from "../../packages/sdk/src/pda.ts";
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const p: any = new Program(idl as never, new AnchorProvider(conn, new Wallet(Keypair.generate()), {}));
const c = await p.account.config.fetch(configPda());
const out: Record<string, string> = {};
for (const [k, v] of Object.entries(c)) out[k] = v && typeof v === "object" && "toBase58" in (v as object) ? (v as PublicKey).toBase58() : String(v);
console.log(JSON.stringify(out, null, 1));
const vault = await conn.getParsedAccountInfo(new PublicKey(out.insuranceVault!));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const info = (vault.value?.data as any)?.parsed?.info;
console.log(`insurance vault ${out.insuranceVault}: token owner ${info?.owner}, balance ${info?.tokenAmount?.uiAmountString}`);
process.exit(0);
