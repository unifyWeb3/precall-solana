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
/** pm-AMM market authority for our groups (the resolver key). */
export const RESOLVER = new PublicKey("4QkKeqYQi2Ct728CSb67XdJMTYE1WFYDPYwvFNgiWvZW");

export const OUTCOMES = ["Home", "Draw", "Away"] as const;
export const explorerTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const explorerAccount = (a: string) => `https://solscan.io/account/${a}?cluster=devnet`;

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
