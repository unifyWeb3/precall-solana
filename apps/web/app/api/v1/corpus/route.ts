// GET /api/v1/corpus: paid agent corpus over Solana x402 (V2, exact scheme, devnet).
// Price is pinned server-side (0.01 mock USDC). The payload is built and verified BEFORE
// settlement, so a corpus read failure can never eat a payment (we settle last, return what
// we built). Only revealed or settled calls are included — an unrevealed pick is never sold.
// Spike-verified end-to-end against https://x402.org/facilitator on 2026-12-13
// (tx 3pVsPaEk2NEHfm9y7yiLLpvTcXp7akge36Kxo1wxYwU7ezWNG5GjWAFJ7qPq8uV7Tndc2yjGMoVNnSxexmuh7cxq).
import { PublicKey } from "@solana/web3.js";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { listCalls } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

export const X402_NETWORK = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const X402_ASSET = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"; // pm-AMM devnet mock USDC, 6 decimals
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"; // classic SPL Token
export const X402_AMOUNT = "10000"; // 0.01 USDC in base units
const NETWORK = X402_NETWORK;
const ASSET = X402_ASSET;
const AMOUNT = X402_AMOUNT;
const MAX_TIMEOUT_SECS = 300;

const facilitatorUrl = () => process.env.X402_FACILITATOR_URL ?? "https://x402.org/facilitator";
const facilitator = () => new HTTPFacilitatorClient({ url: facilitatorUrl() });

export function sellerPayTo(): string | null {
  const raw = process.env.X402_PAY_TO?.trim();
  if (!raw) return null;
  try {
    return new PublicKey(raw).toBase58();
  } catch {
    return null;
  }
}

let supportedCache: { at: number; extra: Record<string, unknown> } | null = null;
/** Facilitator enrichment (fee payer, tx versions) for our network+scheme; cached 5 min per instance. */
async function supportedExtra(): Promise<Record<string, unknown>> {
  if (supportedCache && Date.now() - supportedCache.at < 300_000) return supportedCache.extra;
  const supported = await facilitator().getSupported();
  const kind = supported.kinds.find((k) => k.network === NETWORK && k.scheme === "exact");
  if (!kind) throw new Error(`facilitator ${facilitatorUrl()} does not support exact on ${NETWORK}`);
  supportedCache = { at: Date.now(), extra: (kind.extra ?? {}) as Record<string, unknown> };
  return supportedCache.extra;
}

async function requirements(payTo: string): Promise<PaymentRequirements> {
  const extra = await supportedExtra();
  return {
    scheme: "exact",
    network: NETWORK,
    asset: ASSET,
    amount: AMOUNT,
    payTo,
    maxTimeoutSeconds: MAX_TIMEOUT_SECS,
    extra: { tokenProgram: TOKEN_PROGRAM, ...extra },
  } as PaymentRequirements;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

async function buildCorpus() {
  const calls = await listCalls({ all: true });
  return calls
    .filter((c) => c.revealedOutcome !== null || c.result !== "none")
    .sort((a, b) => b.lockTs - a.lockTs)
    .slice(0, 50)
    .map((c) => ({
      call: c.call,
      label: c.label,
      desk: c.deskName,
      kickoffTs: c.lockTs,
      revealedOutcome: c.revealedOutcome,
      resolvedOutcome: c.resolvedOutcome,
      result: c.result,
      confidenceBps: c.confidenceBps,
      line: c.line,
      bondRaw: c.bond,
      unlockPriceRaw: c.unlockPrice,
      unlockCount: c.unlockCount,
    }));
}

function parsePayload(header: string): PaymentPayload | null {
  try {
    const parsed = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as PaymentPayload;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const payTo = sellerPayTo();
  if (!payTo) return json({ error: "paid corpus is not configured (set X402_PAY_TO)" }, 503);

  const signature = req.headers.get("payment-signature");
  let payload: PaymentPayload | null = null;
  if (signature) {
    // Refuse malformed or mis-pinned payments before any facilitator network call.
    payload = parsePayload(signature);
    if (!payload) return json({ error: "invalid payment payload" }, 400);
    const accepted = payload.accepted as PaymentRequirements | undefined;
    const tx = (payload.payload as { transaction?: unknown } | undefined)?.transaction;
    if (typeof tx !== "string" || !tx) return json({ error: "invalid payment payload" }, 400);
    // Pin everything server-side: the client's echoed requirements are never trusted.
    if (!accepted || accepted.scheme !== "exact" || accepted.network !== NETWORK || accepted.asset !== ASSET || accepted.amount !== AMOUNT || accepted.payTo !== payTo) {
      return json({ error: "payment requirements mismatch" }, 402);
    }
  }

  let reqs: PaymentRequirements;
  try {
    reqs = await requirements(payTo);
  } catch (e) {
    console.error("corpus: facilitator supported probe failed", (e as Error).message);
    return json({ error: "payment facilitator unavailable; retry shortly" }, 503, { "retry-after": "15" });
  }

  if (!payload) {
    const url = new URL(req.url);
    const challenge = {
      x402Version: 2,
      resource: { url: `${url.origin}/api/v1/corpus`, description: "Precall revealed/settled call corpus (evidence-grade record for agents)", mimeType: "application/json" },
      accepts: [reqs],
    };
    return json({ error: "Payment required" }, 402, { "PAYMENT-REQUIRED": b64(JSON.stringify(challenge)) });
  }

  let corpus: Awaited<ReturnType<typeof buildCorpus>>;
  try {
    const verdict = await facilitator().verify(payload, reqs);
    if (!verdict.isValid) return json({ error: "payment verification failed", reason: verdict.invalidReason ?? null }, 402);
    corpus = await buildCorpus();
  } catch (e) {
    console.error("corpus: verify/corpus build failed before settlement", (e as Error).message);
    return json({ error: "could not verify payment or read corpus; no payment taken" }, 502);
  }

  let settled;
  try {
    settled = await facilitator().settle(payload, reqs);
  } catch (e) {
    // A settle timeout is indeterminate (the facilitator may still land it); say so, take no second payment.
    console.error("corpus: settle call failed (outcome may be indeterminate)", (e as Error).message);
    return json({ error: "settlement outcome unknown; do not retry with a new payment yet" }, 502);
  }
  if (!settled.success) return json({ error: "payment settlement failed", reason: settled.errorReason ?? null }, 402);

  return json(
    { network: "solana-devnet", price: { asset: ASSET, amount: AMOUNT }, transaction: settled.transaction, calls: corpus },
    200,
    { "PAYMENT-RESPONSE": b64(JSON.stringify(settled)) },
  );
}
