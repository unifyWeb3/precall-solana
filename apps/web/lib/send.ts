// One path for every wallet transaction, following Phantom's guidance for avoiding simulation
// warnings (docs.phantom.com/developer-powertools/blocklist): fresh blockhash; simulate with
// sigVerify off before the wallet prompt (a failing tx is never shown to the user); one signer;
// sign with signTransaction and submit through our own devnet RPC with preflight on. Wallets that
// can't sign separately fall back to the adapter's sendTransaction.
import { Transaction, type Connection, type PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { simReason } from "./sim";

export async function signSimulateSend(opts: {
  connection: Connection;
  payer: PublicKey;
  ixs: TransactionInstruction[];
  what: string;
  signTransaction?: (<T extends Transaction>(tx: T) => Promise<T>) | undefined;
  sendTransaction: (tx: Transaction, connection: Connection) => Promise<string>;
}): Promise<string> {
  const { connection, payer, ixs, what } = opts;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
  const sim = await connection.simulateTransaction(tx); // legacy tx: simulated without signatures
  if (sim.value.err) throw new Error(`${what} would fail (checked before asking your wallet): ${simReason(sim.value.err, sim.value.logs)}`);
  let sig: string;
  if (opts.signTransaction) {
    const signed = await opts.signTransaction(tx);
    sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
  } else sig = await opts.sendTransaction(tx, connection);
  await confirmByPolling(connection, sig, lastValidBlockHeight, what);
  return sig;
}

/** Confirmation without websockets (the site's /api/rpc proxy is HTTP only): poll the signature status
 *  until confirmed, failed, or the blockhash has expired with the transaction still unseen. */
export async function confirmByPolling(connection: Connection, sig: string, lastValidBlockHeight: number, what: string): Promise<void> {
  for (let i = 0; ; i++) {
    const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: false })).value[0];
    if (st?.err) throw new Error(`${what} failed on chain: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    if (i % 5 === 4 && (await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
      const last = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
      if (last?.err) throw new Error(`${what} failed on chain: ${JSON.stringify(last.err)}`);
      if (last) return;
      throw new Error(`${what} was not confirmed in time and has expired; nothing was charged. Try again.`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
