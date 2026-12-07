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
  const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw new Error(`${what} failed on chain: ${JSON.stringify(res.value.err)}`);
  return sig;
}
