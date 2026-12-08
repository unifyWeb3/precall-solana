import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@precall/sdk"],
  // Server-only secrets (WEB_VIEW_KEY, WEB_FAUCET_SECRET, WEB_RPC_URL) are read in route handlers and
  // server modules only; scripts/check-client-secrets.mjs fails the build if one reaches the client.
  poweredByHeader: false,
  // @anchor-lang/core's browser build still references fs (NodeWallet); never called in the browser.
  turbopack: { resolveAlias: { fs: { browser: "./lib/empty.cjs" } } },
  // Security headers on every route. Scripts only from this site (Next.js needs inline bootstrap
  // scripts); the only third-party origins are Solflare's connect iframe and provider (its SDK).
  async headers() {
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://connect.solflare.com wss://connect.solflare.com https://solflare.com",
      "frame-src https://connect.solflare.com https://solflare.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
    ];
  },
  // Old page names keep working (links already shared).
  async redirects() {
    return [
      { source: "/desks", destination: "/analysts", permanent: false },
      { source: "/how-it-works", destination: "/about", permanent: false },
    ];
  },
};
export default config;
