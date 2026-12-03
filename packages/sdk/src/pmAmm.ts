// Read-only decoder for PREDICT pm-AMM GroupMarket accounts. Mirrors
// programs/precall/src/pm_amm_layout.rs exactly; keep the two in sync.
// Layout source: sparkfun-labs/pm-amm @ d5b407b, anchor/programs/pm_amm/src/state.rs (GroupMarket).
import { PublicKey } from "@solana/web3.js";

export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const GROUP_DISCRIMINATOR = Uint8Array.from([64, 120, 105, 242, 92, 182, 3, 113]);
export const GROUP_LEN = 1188;
export const NO_WINNING_LEG = 255;

const OFF = { authority: 8, endTs: 56, legCount: 64, legs: 65, resolved: 1089, winningLeg: 1090 } as const;

export class PmAmmLayoutChanged extends Error {
  constructor(reason: string) {
    super(`pm-AMM GroupMarket layout changed: ${reason}`);
  }
}

export interface GroupView {
  authority: PublicKey;
  endTs: number;
  legCount: number;
  legs: PublicKey[];
  resolved: boolean;
  winningLeg: number;
  /** "open" | leg index | "cancelled" */
  outcome: "open" | "cancelled" | number;
}

export function decodeGroup(data: Uint8Array): GroupView {
  if (data.length !== GROUP_LEN) throw new PmAmmLayoutChanged(`size ${data.length} != ${GROUP_LEN}`);
  for (let i = 0; i < 8; i++) {
    if (data[i] !== GROUP_DISCRIMINATOR[i]) throw new PmAmmLayoutChanged("discriminator mismatch");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const resolvedByte = data[OFF.resolved]!;
  if (resolvedByte > 1) throw new PmAmmLayoutChanged(`resolved byte ${resolvedByte}`);
  const legCount = data[OFF.legCount]!;
  const legs: PublicKey[] = [];
  for (let i = 0; i < Math.min(legCount, 32); i++) {
    legs.push(new PublicKey(data.subarray(OFF.legs + 32 * i, OFF.legs + 32 * (i + 1))));
  }
  const resolved = resolvedByte === 1;
  const winningLeg = data[OFF.winningLeg]!;
  return {
    authority: new PublicKey(data.subarray(OFF.authority, OFF.authority + 32)),
    endTs: Number(view.getBigInt64(OFF.endTs, true)),
    legCount,
    legs,
    resolved,
    winningLeg,
    outcome: !resolved ? "open" : winningLeg === NO_WINNING_LEG ? "cancelled" : winningLeg,
  };
}
