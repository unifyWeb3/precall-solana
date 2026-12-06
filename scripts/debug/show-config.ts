// Prints the on-chain Precall config (no secrets).
import "dotenv/config";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair } from "@solana/web3.js";
import idl from "../../packages/sdk/idl/precall.json" with { type: "json" };
import { configPda } from "../../packages/sdk/src/pda.ts";
import { conn } from "../rpc.ts";
const p: any = new Program(idl as never, new AnchorProvider(conn(), new Wallet(Keypair.generate()), {}));
const cfg = await p.account.config.fetch(configPda());
console.log(JSON.stringify(cfg, (k, v) => (v?.toBase58 ? v.toBase58() : typeof v === "bigint" ? v.toString() : v?.constructor?.name === "BN" ? v.toString() : v), 1));
process.exit(0);
