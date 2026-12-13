// Signed admin tick trigger for the worker loop (Phase 2 distillation: their async worker
// trigger + HMAC admin challenge, rebuilt ed25519 + single-use nonce).
//   POST /trigger  { wallet, message, signature }  + optional x-worker-secret header
//   GET  /healthz  { ok, tickInFlight, lastTickAt, noncesRemembered }
// The message binds domain, wallet, nonce and an expiry window:
//   precall-admin-tick
//   wallet:<base58>
//   nonce:<32..64 hex chars>
//   issuedAt:<unix seconds>
//   expiresAt:<unix seconds>   (issuedAt + <=600s)
// A nonce is consumed before the tick starts, so a captured request cannot replay.
// Disabled entirely (503) unless ADMIN_WALLETS is set — no allowlist, no trigger surface.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import bs58 from "bs58";
import sodium from "libsodium-wrappers";

export interface AdminTriggerOpts {
  port: number;
  /** Bind address. Default loopback; containers set 0.0.0.0 inside and publish loopback-only. */
  host?: string;
  /** Comma-separated admin wallet pubkeys (base58). Empty = endpoint disabled. */
  adminWallets: string[];
  /** If set, requests must also carry header x-worker-secret equal to this. */
  secret?: string;
  /** Starts one tick if none is running; resolves true if it started one. */
  runTickNow: () => Promise<boolean>;
  log?: (level: "INFO" | "WARN" | "ERROR", msg: string) => void;
  now?: () => number; // unix seconds (tests)
}

export interface AdminTrigger {
  close: () => Promise<void>;
  port: number;
  /** Test/observability handle. */
  state: () => { tickInFlight: boolean; lastTickAt: number | null; noncesRemembered: number };
}

const MAX_WINDOW_SECS = 600;
const CLOCK_SKEW_SECS = 60;

function parseMessage(message: string): { wallet: string; nonce: string; issuedAt: number; expiresAt: number } | null {
  const lines = message.split("\n");
  if (lines.length !== 5 || lines[0] !== "precall-admin-tick") return null;
  const field = (i: number, name: string) => (lines[i]?.startsWith(`${name}:`) ? lines[i]!.slice(name.length + 1) : null);
  const wallet = field(1, "wallet");
  const nonce = field(2, "nonce");
  const issuedAt = Number(field(3, "issuedAt"));
  const expiresAt = Number(field(4, "expiresAt"));
  if (!wallet || !/^[0-9a-f]{32,64}$/.test(nonce ?? "")) return null;
  if (!Number.isInteger(issuedAt) || !Number.isInteger(expiresAt)) return null;
  return { wallet, nonce: nonce!, issuedAt, expiresAt };
}

async function readBody(req: IncomingMessage, maxBytes = 8192): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function secretOk(req: IncomingMessage, secret?: string): boolean {
  if (!secret) return true;
  const got = req.headers["x-worker-secret"];
  if (typeof got !== "string") return false;
  const a = Buffer.from(got);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startAdminTrigger(opts: AdminTriggerOpts): Promise<AdminTrigger> {
  await sodium.ready;
  const use = opts.log ?? (() => {});
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const usedNonces = new Map<string, number>(); // nonce -> expiresAt
  let tickInFlight = false;
  let lastTickAt: number | null = null;

  const prune = () => {
    const t = now();
    for (const [nonce, exp] of usedNonces) if (exp < t) usedNonces.delete(nonce);
  };

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/healthz") {
        prune();
        return send(res, 200, { ok: true, tickInFlight, lastTickAt, noncesRemembered: usedNonces.size });
      }
      if (req.method !== "POST" || req.url !== "/trigger") return send(res, 404, { error: "not found" });
      if (opts.adminWallets.length === 0) return send(res, 503, { error: "admin trigger disabled: ADMIN_WALLETS unset" });
      if (!secretOk(req, opts.secret)) return send(res, 401, { error: "bad secret" });

      let body: { wallet?: unknown; message?: unknown; signature?: unknown };
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return send(res, 400, { error: "invalid json body" });
      }
      const { wallet, message, signature } = body;
      if (typeof wallet !== "string" || typeof message !== "string" || typeof signature !== "string") return send(res, 400, { error: "wallet, message, signature required" });
      if (!opts.adminWallets.includes(wallet)) return send(res, 403, { error: "wallet not an admin" });

      const parsed = parseMessage(message);
      if (!parsed || parsed.wallet !== wallet) return send(res, 400, { error: "malformed signed message" });
      const t = now();
      if (parsed.expiresAt <= t || parsed.issuedAt > t + CLOCK_SKEW_SECS || parsed.expiresAt - parsed.issuedAt > MAX_WINDOW_SECS) return send(res, 401, { error: "message expired or window too wide" });

      let sigBytes: Uint8Array;
      let pubBytes: Uint8Array;
      try {
        sigBytes = bs58.decode(signature);
        pubBytes = bs58.decode(wallet);
      } catch {
        return send(res, 400, { error: "bad base58 encoding" });
      }
      const valid = sigBytes.length === 64 && pubBytes.length === 32 && sodium.crypto_sign_verify_detached(sigBytes, new TextEncoder().encode(message), pubBytes);
      if (!valid) return send(res, 401, { error: "bad signature" });

      prune();
      if (usedNonces.has(parsed.nonce)) return send(res, 401, { error: "nonce already used" });
      usedNonces.set(parsed.nonce, parsed.expiresAt); // consume before starting anything

      if (tickInFlight) return send(res, 202, { started: false, reason: "tick already running" });
      tickInFlight = true;
      lastTickAt = t;
      void opts
        .runTickNow()
        .then((started) => use("INFO", `admin trigger: tick started=${started}`))
        .catch((e) => use("ERROR", `admin trigger tick failed: ${(e as Error).message}`))
        .finally(() => { tickInFlight = false; });
      return send(res, 202, { started: true });
    } catch (e) {
      use("ERROR", `admin trigger error: ${(e as Error).message}`);
      return send(res, 500, { error: "internal error" });
    }
  });

  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, host, resolve);
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  use("INFO", `admin trigger listening on ${host}:${port} (allowlist ${opts.adminWallets.length} wallet(s))`);
  return {
    port,
    state: () => ({ tickInFlight, lastTickAt, noncesRemembered: usedNonces.size }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
