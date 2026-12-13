import { ImageResponse } from "next/og";
import { getCall } from "@/lib/server/chain";
import { analystName } from "@/lib/copy";
import { OUTCOMES } from "@/lib/config";

export const alt = "Precall pick";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const RESULT_WORD: Record<string, string> = { win: "Won", loss: "Lost — unlockers paid back", noReveal: "No reveal — unlockers paid back", void: "Void — everyone refunded" };

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCall(id).catch(() => null);
  const now = Math.floor(Date.now() / 1000);
  // Never render the picked leg before reveal: the image would leak it to anyone holding the link.
  const pickLine = c && c.revealedOutcome !== null ? `Pick: ${OUTCOMES[c.revealedOutcome]} at ${Math.round(c.confidenceBps / 100)}%` : "Pick locked on-chain until kickoff";
  const settledLine = c?.result && c.result !== "none" ? RESULT_WORD[c.result] ?? "" : c && now >= c.lockTs ? "Kickoff passed — revealing and settling on-chain" : "Unlocks open until kickoff";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 72, background: "#101613", color: "#f2f0e9", fontFamily: "sans-serif" }}>
        <div style={{ fontSize: 28, letterSpacing: 4, color: "#8fd0a8", marginBottom: 24 }}>PRECALL · SOLANA DEVNET</div>
        <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1, marginBottom: 32 }}>{c ? c.label : "Precall pick"}</div>
        <div style={{ fontSize: 36, color: "#d8d4c8", marginBottom: 16 }}>{pickLine}</div>
        <div style={{ fontSize: 32, color: "#d8d4c8", marginBottom: 16 }}>{settledLine}</div>
        {c && <div style={{ fontSize: 28, color: "#9aa39c" }}>{`By the ${analystName(c.deskName)} · ${c.unlockCount} unlock${c.unlockCount === 1 ? "" : "s"}`}</div>}
        <div style={{ fontSize: 26, color: "#7d857d", marginTop: 40 }}>The analyst pays first. The program pays you back.</div>
      </div>
    ),
    { ...size },
  );
}
