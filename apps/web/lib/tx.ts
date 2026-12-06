// Instruction builders for the wallet actions on a call page: unlock, tail (pm-AMM swap) and the
// unlocker claim. Shared by components/CallActions.tsx (browser) and
// scripts/debug/web-flow-check.ts (simulated against devnet), so the check exercises this code.
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { ComputeBudgetProgram, Keypair, PublicKey, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "@precall/sdk/idl/precall.json" with { type: "json" };
import { PM_AMM_PROGRAM_ID, RESOLVER, USDC_MINT, configPda, unlockPda, vaultPda } from "./config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
/** Instructions need no signer to be built: a throwaway wallet is enough. */
const program = (connection: Connection): Any => new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));

/** Unlock a call for `wallet` (payer = beneficiary), paying the unlock price from its USDC ATA. */
export async function unlockIxs(connection: Connection, wallet: PublicKey, call: PublicKey, desk: PublicKey): Promise<TransactionInstruction[]> {
  const ix = await program(connection)
    .methods.unlock()
    .accountsPartial({ payer: wallet, beneficiary: wallet, config: configPda(), desk, call, unlock: unlockPda(call, wallet), vault: vaultPda(call), usdcMint: USDC_MINT, payerToken: getAssociatedTokenAddressSync(USDC_MINT, wallet) })
    .instruction();
  return [ix];
}

/** Buy the called outcome's YES on its pm-AMM leg with `amountRaw` USDC (6 decimals). */
export async function tailIxs(connection: Connection, wallet: PublicKey, leg: PublicKey, amountRaw: number): Promise<TransactionInstruction[]> {
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, USDC_MINT);
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    ...[pm.yesMint(leg), pm.noMint(leg)].map((m) => createAssociatedTokenAccountIdempotentInstruction(wallet, getAssociatedTokenAddressSync(m, wallet), wallet, m)),
    await pm.ix.swap({ signer: wallet, market: leg, direction: "usdcToYes", amountIn: amountRaw, minOutput: 0, creatorAuthority: RESOLVER }),
  ];
}

/** The unlocker's claim after settle (Loss / NoReveal / Void pay; Win only closes the Unlock). */
export async function claimUnlockerIxs(connection: Connection, wallet: PublicKey, call: PublicKey): Promise<TransactionInstruction[]> {
  const ix = await program(connection)
    .methods.claimUnlocker()
    .accountsPartial({ config: configPda(), call, unlock: unlockPda(call, wallet), rentReceiver: wallet, vault: vaultPda(call), usdcMint: USDC_MINT, destination: getAssociatedTokenAddressSync(USDC_MINT, wallet) })
    .instruction();
  return [ix];
}
