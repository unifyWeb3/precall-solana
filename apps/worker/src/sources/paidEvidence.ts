// Budgeted paid evidence procurement over x402 (default OFF; spends real USDC when enabled).
// Distilled pattern from Mrgtee/precall's payer side — support probe, layered caps, allowlist,
// fallback-only-on-unsupported — rebuilt for our worker:
//   probe (2026-12-13, unpaid 402 challenges): Parallel = Base mainnet only; AISA = Circle
//   Gateway/EVM only; StableEnrich Firecrawl = Base AND Solana mainnet ($0.0252/search).
//   Solana mainnet settlement needs a mainnet-capable facilitator (x402.org is devnet-only;
//   PayAI lists solana mainnet exact). So the live provider here is Firecrawl via StableEnrich
//   over Solana mainnet, facilitator from env, buyer key from env. Nothing is spent unless
//   EVIDENCE_PAID_SEARCH is set explicitly AND a buyer key is configured.
// Money rules (their flaws, fixed): amounts are bigint base units end-to-end (never JS Number);
// the daily cap is reserved synchronously before any async payment (no TOCTOU race);
// every attempt — success, blocked, or failed — is appended to a JSONL ledger;
// a blocked/insufficient outcome is never retried around (no fallback bypass).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { EvidencePacket, EvidenceTag } from "../council/evidence.ts";

export type ProcurementStatus = "disabled" | "unsupported" | "blocked" | "insufficient_balance" | "success" | "failed";

export interface PaidSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface PaidEvidenceProvider {
  id: string;
  /** Hard per-search ceiling in base units, enforced client-side before paying. */
  maxAmountRaw: bigint;
  fetch(query: string): Promise<{ items: PaidSearchResult[]; transaction?: string }>;
}

export interface LedgerEntry {
  at: string;
  provider: string;
  status: ProcurementStatus;
  amountRaw?: string;
  transaction?: string;
  error?: string;
  querySha256?: string;
}

/** Append-only JSONL spend ledger with an atomic-in-process daily reservation. */
export class SpendLedger {
  private spentTodayRaw = 0n;
  private reservedRaw = 0n;
  private loadedDay = "";

  constructor(
    readonly file: string,
    readonly dailyCapRaw: bigint,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private dayKey(d = this.now()): string {
    return d.toISOString().slice(0, 10);
  }

  private load(): void {
    const day = this.dayKey();
    if (this.loadedDay === day) return;
    this.loadedDay = day;
    this.spentTodayRaw = 0n;
    this.reservedRaw = 0n;
    try {
      for (const line of fs.readFileSync(this.file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const e = JSON.parse(line) as LedgerEntry;
        if (e.status === "success" && e.amountRaw && e.at.startsWith(day)) this.spentTodayRaw += BigInt(e.amountRaw);
      }
    } catch {
      /* no ledger yet */
    }
  }

  /** Synchronously reserve `amountRaw` against today's cap. Returns false when it would exceed. */
  tryReserve(amountRaw: bigint): boolean {
    this.load();
    if (amountRaw > this.dailyCapRaw) return false;
    if (this.spentTodayRaw + this.reservedRaw + amountRaw > this.dailyCapRaw) return false;
    this.reservedRaw += amountRaw;
    return true;
  }

  release(amountRaw: bigint): void {
    this.reservedRaw = this.reservedRaw >= amountRaw ? this.reservedRaw - amountRaw : 0n;
  }

  record(entry: LedgerEntry): void {
    this.load();
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, JSON.stringify(entry) + "\n");
    if (entry.status === "success" && entry.amountRaw) {
      this.spentTodayRaw += BigInt(entry.amountRaw);
      this.release(BigInt(entry.amountRaw));
    }
  }

  spentToday(): bigint {
    this.load();
    return this.spentTodayRaw + this.reservedRaw;
  }
}

/** Conservative tags for bought search snippets: news by default, injury only on explicit injury language. */
export function tagsForPaidText(text: string): EvidenceTag[] {
  const tags: EvidenceTag[] = ["tactical_news"];
  if (/\b(injur\w*|suspended|suspension|doubtful|ruled out|missing)|fitness test/i.test(text)) tags.push("injury_lineup");
  if (/\b(venue|stadium|kick-?off|referee|pitch|weather)/i.test(text)) tags.push("fixture_context");
  return tags;
}

/** Tolerant mapping of provider search responses; throws on an unrecognized shape (honest failure). */
export function parsePaidResults(json: unknown): PaidSearchResult[] {
  const body = json as Record<string, unknown> | null;
  const list = (Array.isArray(json) ? json : body?.results ?? body?.data ?? body?.items) as unknown[] | undefined;
  if (!Array.isArray(list)) throw new Error("unrecognized paid-search response shape");
  const out: PaidSearchResult[] = [];
  for (const raw of list) {
    const r = raw as Record<string, unknown>;
    const title = String(r.title ?? r.headline ?? "");
    const url = String(r.url ?? r.link ?? "");
    const snippet = String(r.snippet ?? r.description ?? r.content ?? r.markdown ?? "");
    if (title && url) out.push({ title, url, snippet });
  }
  if (!out.length) throw new Error("paid-search response contained no usable results");
  return out;
}

export interface AugmentResult {
  status: ProcurementStatus;
  added: number;
  transaction?: string;
  error?: string;
}

/**
 * Buy search evidence for one fixture and append it to the packet (tagged, source-backed).
 * No-op with status "disabled" when no provider is configured. Never throws.
 */
export async function augmentPacket(
  packet: EvidencePacket,
  query: string,
  opts: { provider: PaidEvidenceProvider | null; ledger?: SpendLedger },
): Promise<AugmentResult> {
  const { provider, ledger } = opts;
  if (!provider) return { status: "disabled", added: 0 };
  const querySha256 = crypto.createHash("sha256").update(query).digest("hex").slice(0, 16);
  const base = { at: new Date().toISOString(), provider: provider.id, querySha256 };

  if (ledger && !ledger.tryReserve(provider.maxAmountRaw)) {
    ledger.record({ ...base, status: "blocked", amountRaw: provider.maxAmountRaw.toString(), error: "daily evidence budget reached" });
    return { status: "blocked", added: 0 };
  }
  try {
    const { items, transaction } = await provider.fetch(query);
    let added = 0;
    for (const [i, r] of items.entries()) {
      const text = `${r.title}: ${r.snippet} (${r.url})`.slice(0, 400);
      packet.items.push({ id: `paid.${provider.id}.${i + 1}`, provider: "paidSearch", kind: "leagueNews", tags: tagsForPaidText(`${r.title} ${r.snippet}`), text });
      added++;
    }
    if (added) {
      packet.present.add("leagueNews");
      packet.providers.add("paidSearch");
    }
    ledger?.record({ ...base, status: "success", amountRaw: provider.maxAmountRaw.toString(), ...(transaction ? { transaction } : {}) });
    return { status: "success", added, ...(transaction ? { transaction } : {}) };
  } catch (e) {
    ledger?.release(provider.maxAmountRaw);
    const msg = (e as Error).message;
    const status: ProcurementStatus = /insufficient|balance/i.test(msg) ? "insufficient_balance" : /unsupported|no payment requirements|network/i.test(msg) ? "unsupported" : "failed";
    ledger?.record({ ...base, status, amountRaw: provider.maxAmountRaw.toString(), error: msg.slice(0, 200) });
    return { status, added: 0, error: msg.slice(0, 200) };
  }
}

export interface FirecrawlOpts {
  /** Solana buyer secret key bytes (64-byte ed25519 secret key). */
  secretKey: Uint8Array;
  endpoint?: string;
  /** RPC the client builds the payment tx against; defaults to the scheme's per-network RPC. */
  rpcUrl?: string;
  network?: `${string}:${string}`;
  asset?: string;
  maxAmountRaw?: bigint;
  /** Test seam: replace the whole paid fetch. */
  fetchImpl?: (url: string, body: unknown) => Promise<{ items: PaidSearchResult[]; transaction?: string }>;
}

/** StableEnrich Firecrawl search over Solana x402. Price pinned from the 2026-12-13 probe ($0.0252). */
export function firecrawlSolanaProvider(opts: FirecrawlOpts): PaidEvidenceProvider {
  const endpoint = opts.endpoint ?? "https://stableenrich.dev/api/firecrawl/search";
  const network: `${string}:${string}` = opts.network ?? "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
  const asset = opts.asset ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // Circle USDC mainnet, 6 decimals
  const maxAmountRaw = opts.maxAmountRaw ?? 25_200n;
  return {
    id: "stableenrich-firecrawl",
    maxAmountRaw,
    async fetch(query: string) {
      if (opts.fetchImpl) return opts.fetchImpl(endpoint, { query, limit: 5 });
      const { createKeyPairSignerFromBytes } = await import("@solana/kit");
      const { x402Client, wrapFetchWithPayment } = await import("@x402/fetch");
      const { ExactSvmScheme } = await import("@x402/svm/exact/client");
      const signer = await createKeyPairSignerFromBytes(opts.secretKey);
      const client = new x402Client();
      client.setSpendControls({ allowedAssets: [{ network, asset, maxAmountPerPayment: maxAmountRaw.toString() }] });
      client.registerPolicy((_v, requirements) =>
        requirements.filter((r) => r.network === network && r.asset === asset && BigInt(r.amount) <= maxAmountRaw),
      );
      // The seller's facilitator settles; the buyer client only signs. No facilitator choice here.
      client.register("solana:*", new ExactSvmScheme(signer, opts.rpcUrl ? { rpcUrl: opts.rpcUrl } : undefined));
      const fetchWithPayment = wrapFetchWithPayment(fetch, client);
      const res = await fetchWithPayment(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, limit: 5 }) });
      if (!res.ok) throw new Error(`paid search HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
      const items = parsePaidResults(await res.json());
      const pr = res.headers.get("PAYMENT-RESPONSE");
      let transaction: string | undefined;
      if (pr) {
        try {
          transaction = (JSON.parse(Buffer.from(pr, "base64").toString("utf8")) as { transaction?: string }).transaction;
        } catch { /* header shape varies; ledger still records the spend */ }
      }
      return { items, ...(transaction ? { transaction } : {}) };
    },
  };
}

let envLedger: SpendLedger | null = null;

/**
 * Env-gated wiring used by publishFixture. Enabled only when EVIDENCE_PAID_SEARCH is set AND a
 * buyer key is configured (EVIDENCE_BUYER_SECRET base58, or EVIDENCE_BUYER_KEY_FILE JSON bytes).
 * Returns "disabled" untouched otherwise — the default, no-spend path.
 */
export async function augmentPacketFromEnv(packet: EvidencePacket, query: string): Promise<AugmentResult> {
  if (!process.env.EVIDENCE_PAID_SEARCH) return { status: "disabled", added: 0 };
  let secretKey: Uint8Array | undefined;
  if (process.env.EVIDENCE_BUYER_SECRET) {
    const { base58 } = await import("@scure/base");
    secretKey = base58.decode(process.env.EVIDENCE_BUYER_SECRET);
  } else if (process.env.EVIDENCE_BUYER_KEY_FILE) {
    secretKey = Uint8Array.from(JSON.parse(fs.readFileSync(process.env.EVIDENCE_BUYER_KEY_FILE, "utf8")) as number[]);
  }
  if (!secretKey) {
    console.error("paid evidence: EVIDENCE_PAID_SEARCH set but no buyer key configured; skipping (no spend)");
    return { status: "failed", added: 0, error: "no buyer key configured" };
  }
  const root = path.resolve(import.meta.dirname, "../../..");
  envLedger ??= new SpendLedger(path.join(root, "run/evidence-spend.jsonl"), BigInt(process.env.EVIDENCE_DAILY_BUDGET_RAW ?? "252000"));
  const provider = firecrawlSolanaProvider({
    secretKey,
    rpcUrl: process.env.EVIDENCE_RPC_URL || undefined,
  });
  return augmentPacket(packet, query, { provider, ledger: envLedger });
}
