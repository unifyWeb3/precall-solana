// The site's public origin. Set NEXT_PUBLIC_SITE_URL when a custom domain is attached
// (scripts/attach-domain.sh); until then it is the Vercel production URL. API responses don't use
// this: they build links from the request's own origin.
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://precall-solana.vercel.app").replace(/\/$/, "");
