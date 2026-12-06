// Offline check: the worst-case resolver result memo fits one tx, and the web parser (apps/web/lib/server/chain.ts getResultMemo) reads it back.
import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { resultMemo } from "../../apps/worker/src/results/sources.ts";
const g = "ASArnXKKQgSKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".slice(0, 44);
const memo = resultMemo(g, 255, ["espn", "livescore", "football-data"], ["espn", "livescore", "football-data"].map((s) => ({ source: s as never, state: "abandoned" as const, home: 10, away: 10, sha256: "e".repeat(64) })));
const kp = Keypair.generate();
const tx = new Transaction({ feePayer: kp.publicKey, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 }).add(new TransactionInstruction({ programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(memo) }));
tx.sign(kp);
console.log("memo bytes", Buffer.byteLength(memo), "tx bytes", tx.serialize().length, "(limit 1232)");
// parse exactly like apps/web/lib/server/chain.ts getResultMemo, on the RPC's "[len] text" form
const s = `[${memo.length}] ${resultMemo(g, 0, ["espn", "football-data"], [{ source: "espn", state: "final", home: 2, away: 1, sha256: "a".repeat(64) }, { source: "livescore", state: "final", home: 2, away: 2, sha256: "b".repeat(64) }, { source: "football-data", state: "final", home: 2, away: 1, sha256: "c".repeat(64) }])}`;
const text = s.slice(s.indexOf("precall-result"));
console.log(s.includes(`precall-result v1 group=${g} `), /leg=(\d+)/.exec(text)?.[1], /agreed=([\w+-]+)/.exec(text)?.[1], [...text.matchAll(/(espn|livescore|football-data)=(\w+)(?::(\d+-\d+))?:([0-9a-f]{64})/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
process.exit(0);
