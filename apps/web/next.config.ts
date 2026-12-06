import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@precall/sdk"],
  // Server-only secrets (WEB_VIEW_KEY, WEB_FAUCET_SECRET, RPC_URL) are read in route handlers and
  // server modules only; scripts/check-client-secrets.mjs fails the build if one reaches the client.
  poweredByHeader: false,
  // @anchor-lang/core's browser build still references fs (NodeWallet); never called in the browser.
  turbopack: { resolveAlias: { fs: { browser: "./lib/empty.cjs" } } },
  // Old page names keep working (links already shared).
  async redirects() {
    return [
      { source: "/desks", destination: "/analysts", permanent: false },
      { source: "/how-it-works", destination: "/about", permanent: false },
    ];
  },
};
export default config;
