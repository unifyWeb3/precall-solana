// Load precall-solana/.env by absolute path (pnpm --filter and systemd run with other cwds).
// Import this first: ESM evaluates imports in order, and scripts/rpc.ts reads RPC_URLS at import.
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: process.env.PRECALL_ENV_FILE ?? path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
