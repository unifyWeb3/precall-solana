// Dependency-free constants and helpers for client components that must stay light (no web3.js).
// lib/config.ts re-exports these, so server code and wallet components keep importing from there.
export const OUTCOMES = ["Home", "Draw", "Away"] as const;
export const explorerTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const explorerAccount = (a: string) => `https://solscan.io/account/${a}?cluster=devnet`;
