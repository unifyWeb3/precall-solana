import { PublicKey } from "@solana/web3.js";

// Precall program id (devnet). Must match declare_id! in programs/precall/src/lib.rs and Anchor.toml.
export const PRECALL_PROGRAM_ID = new PublicKey("AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS");

const enc = (s: string) => new TextEncoder().encode(s);

export function configPda(programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("config")], programId)[0];
}
export function deskPda(authority: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("desk"), authority.toBytes()], programId)[0];
}
export function callPda(desk: PublicKey, marketGroup: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("call"), desk.toBytes(), marketGroup.toBytes()], programId)[0];
}
export function vaultPda(call: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("vault"), call.toBytes()], programId)[0];
}
export function unlockPda(call: PublicKey, beneficiary: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("unlock"), call.toBytes(), beneficiary.toBytes()], programId)[0];
}
/** Encrypted reveal-secret backup for a call (program account RevealBackup). */
export function backupPda(call: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("backup"), call.toBytes()], programId)[0];
}
/** Web view copy of the reveal secret (same RevealBackup layout, sealed under WEB_VIEW_KEY). */
export function viewPda(call: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("view"), call.toBytes()], programId)[0];
}
/** Permanent public record of a call (pm-AMM line at publish; outcome after settle). */
export function recordPda(call: PublicKey, programId = PRECALL_PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc("record"), call.toBytes()], programId)[0];
}
