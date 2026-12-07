// Public, non-secret configuration (devnet). Everything here may reach the browser.
import { PublicKey } from "@solana/web3.js";

export const CLUSTER = "devnet";
export const PRECALL_PROGRAM_ID = new PublicKey("AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS");
export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** pm-AMM devnet mock USDC (mUSDC), 6 decimals. */
export const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const U = 1_000_000;

/** The two live desks. Test and rehearsal desks are never listed. */
export const DESKS = [
  { id: "sharp", name: "Sharp", authority: new PublicKey("76jZP4WfZPF6Y1Wt1o1Azr84b2q3Gf1qmEZATkTnofgE"), policy: "Strict: at least 6 pts edge over the market line and 40%+ confidence." },
  { id: "volume", name: "Volume", authority: new PublicKey("5jten1eo4C5dULzyn8p4jNaaaZNPx9YsSScUhULRQYmq"), policy: "Looser: at least 3 pts edge and 35%+ confidence; same evidence, timing and liquidity gates." },
] as const;
/** The practice analyst (desk-test-a): publishes only "Practice (not a real match)" picks on test markets. Never counted as real. */
export const PRACTICE_DESK = { id: "practice", name: "Practice", authority: new PublicKey("8fDz5cpfEwVdeiJ7TPfhD6gKHhkRSvDbxJR8UWbB8hkH"), policy: "Practice picks on test markets only." } as const;
/** Every desk whose picks can be shown; real records and scores use DESKS only. */
export const ALL_DESKS = [...DESKS, PRACTICE_DESK] as const;
/** pm-AMM market authority for our groups (the resolver key). */
export const RESOLVER = new PublicKey("4QkKeqYQi2Ct728CSb67XdJMTYE1WFYDPYwvFNgiWvZW");

export { OUTCOMES, explorerTx, explorerAccount } from "./plain";

export const pda = (seeds: (Uint8Array | Buffer)[], program = PRECALL_PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, program)[0];
const enc = (s: string) => new TextEncoder().encode(s);
export const deskPda = (authority: PublicKey) => pda([enc("desk"), authority.toBytes()]);
export const configPda = () => pda([enc("config")]);
export const vaultPda = (call: PublicKey) => pda([enc("vault"), call.toBytes()]);
export const unlockPda = (call: PublicKey, beneficiary: PublicKey) => pda([enc("unlock"), call.toBytes(), beneficiary.toBytes()]);
export const viewPda = (call: PublicKey) => pda([enc("view"), call.toBytes()]);
export const recordPda = (call: PublicKey) => pda([enc("record"), call.toBytes()]);

/** The message a wallet signs to read a pick. Fresh: the server accepts it for 5 minutes. */
export const pickMessage = (call: string, wallet: string, issuedAt: string) => `Precall: show me the pick I unlocked\ncall: ${call}\nwallet: ${wallet}\nissued: ${issuedAt}\nThis signature costs nothing and moves no funds.`;

/** Project ("house") wallets: excluded from traction counts of external users. Public addresses only. */
export const HOUSE_WALLETS = new Set([
  "D5bXZ2aYqDHL4VTntMcpJx9d9FdpSGM3h1mZfESqE6a5", // admin
  "EkqVGvggC8cfuB51FJ3RAFrX4EM4uT1gJ3kWN59hRMvg", // demo-user-2
  "6NYE6iR9RZbzioL4AhRUjJdVbHA3ddz8jpbJ7CawzvKp", // demo-user (unlocks every call for the refund path)
  "7umK2s3hmD2LxFveKzE6acUtgGgfhyij9brRLg3muWzX", // deploy-buffer
  "76jZP4WfZPF6Y1Wt1o1Azr84b2q3Gf1qmEZATkTnofgE", // desk-sharp
  "5jten1eo4C5dULzyn8p4jNaaaZNPx9YsSScUhULRQYmq", // desk-volume
  "8fDz5cpfEwVdeiJ7TPfhD6gKHhkRSvDbxJR8UWbB8hkH", // desk-test-a
  "A48BmJSpyacVKbW2KoRKHidSyhRvBm89v54HqGSRGxUC", // desk-test-b
  "HJr8avLtgVaf9unEDUgGbqTfGbmZGtZrhPjfRQSQwa4N", // relayer
  "BkaejkGmXahTfhEVkUuiqEkNBgZwtrgRqAZVsFPAjgs6", // heartbeat (worker's public heartbeat memo only)
  "4QkKeqYQi2Ct728CSb67XdJMTYE1WFYDPYwvFNgiWvZW", // resolver
  "9p3pD33FaUZ4tPEeaZ5TjS2wFJQbx8EXmA67wYKKYpkN", // treasury
  "AM3HyswRdhBUi2tZzBdEkqK3NL41HNSDFG9Sa3BMFJmC", // upgrade-authority
  "F5iefEZfmC3ppBTPFDokzBDSSnqr2ukR3YWCwdCXV17b", // web-faucet
  "BZVfVfXnwF9US4Jq7Vz7mv3v63RdZfwA5udEWu9YKR3g", // web-smoke-a (faucet test)
  "6wH3fVGQFGp71SeD2thPX7ZJwpfi6YT23nCNrWGPYZUu", // web-smoke-b
  "9M5Ns46uqXxRRoqa6RTSXs4jJt9UKsw2aanRjax9fdiK", // web-smoke-c
  "AxAzJqD3rc261a51pWEy1muxwGCgMWvdjrGSdjEVcNP2", // web-smoke-d
  "HvETxb28ZudADuiTJSGAsqqRQASUu92GR987gqnuG2sp", // fresh-run-1 (scripts/debug/fresh-wallet-run.ts, 2026-12-06)
  "4eNDtvBHo5pxdsYHbxcfMEPCEESVtXrEFdiznpGT6ou9", // fresh-run-2 (SOL cost per run, 2026-12-07)
  "BBzFBZo5T3n2JpB7V8YvUPf9XMnDQo84gBkjg3sGPR6F", // fresh-run-3 (0.004 SOL drip check, practice round 1, 2026-12-07)
  "BQPsQtxR3gjfpTf6Gm7aXW6jiSCughBmXdCt7RiCGMEE", // round-tester: our claim-check wallet in every practice round
]);
/** Signs only the worker's public heartbeat memo (every 10 min). Before 2026-12-06 21:10Z the relayer signed it. */
export const HEARTBEAT_KEY = new PublicKey("BkaejkGmXahTfhEVkUuiqEkNBgZwtrgRqAZVsFPAjgs6");
export const TREASURY = new PublicKey("9p3pD33FaUZ4tPEeaZ5TjS2wFJQbx8EXmA67wYKKYpkN");
export const WEB_FAUCET = new PublicKey("F5iefEZfmC3ppBTPFDokzBDSSnqr2ukR3YWCwdCXV17b");

/** Operational notes shown on a call's page, kept on the record (never removed to look better). */
export const CALL_NOTES: Record<string, string> = {
  // Lazio v Atalanta: the laptop worker was offline 08:39-18:22Z, so the post-kickoff liquidity
  // withdraw (due 14:15Z) ran at 18:24Z. research/OPS_LOG.md, 2026-12-06.
  VEd53YFWRnuGtTpmazMQVhxFiaXkL1kez4xPz8fwGUY:
    "Our liquidity stayed in the market after kickoff (worker offline), so trading continued during the match. Trading was due to close at 14:15 UTC and closed at 18:24 UTC; one outside wallet bought all three outcomes (2 test USDC each) around minute 26.",
};
