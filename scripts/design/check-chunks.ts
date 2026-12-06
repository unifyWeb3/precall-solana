// Every JS file a page downloads (initial + prefetch, after idle), flagging wallet / web3.js code.
// Read-only pages must not download any. Usage: CHROME_PATH=... npx tsx scripts/design/check-chunks.ts [site] [paths...]
import { chromium } from "playwright-core";
const [site = "https://precall-solana.vercel.app", ...paths] = process.argv.slice(2);
const pages = paths.length ? paths : ["/", "/about", "/status", "/traction", "/analysts"];
const MARK = /wallet-adapter|WalletNotReadyError|Get test funds|toBase58|sendTransaction/;
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
let bad = 0;
for (const path of pages) {
  const ctx = await b.newContext({ viewport: { width: 375, height: 800 } });
  const p = await ctx.newPage();
  const js: { url: string; size: number; wallet: boolean }[] = [];
  p.on("response", async (r) => {
    if (!r.url().endsWith(".js")) return;
    const t = await r.text().catch(() => "");
    js.push({ url: r.url().split("/").pop()!, size: t.length, wallet: MARK.test(t) });
  });
  await p.goto(site + path, { waitUntil: "networkidle" });
  await p.mouse.wheel(0, 4000); // bring lower links into view (viewport prefetch)
  await p.waitForTimeout(5000);
  const w = js.filter((x) => x.wallet);
  bad += w.length;
  console.log(`${path.padEnd(10)} ${js.length} js, ${Math.round(js.reduce((a, x) => a + x.size, 0) / 1024)} KB; wallet/web3: ${w.length ? w.map((x) => x.url).join(" ") : "none"}`);
  await ctx.close();
}
await b.close();
process.exit(bad ? 1 : 0);
